import { acceptsLocalTarget } from "./discoveryTarget.mjs";
import { withWebMemory } from "./webMemory.mjs";

const permissions = new Set(["public", "pool", "client", "admin", "routes", "render", "deploy"]);
const JSON_LIMIT = 8 * 1024 * 1024;

export function startupPolicy(env) {
  const apiKey = env.BROWSE_API_KEY?.trim() || "";
  const host = env.BROWSE_BIND_HOST?.trim() || "127.0.0.1";
  if (!apiKey && !["127.0.0.1", "::1", "localhost"].includes(host)) {
    throw Error("A non-loopback bind requires BROWSE_API_KEY.");
  }
  return {
    apiKey, host, daily: env.BROWSE_DAILY_CRAWL === "1",
    crawlOnStart: env.BROWSE_CRAWL_ON_START === "1",
    realtimeCrawlEnabled: env.BROWSE_REALTIME_CRAWL === "1",
    warm: env.BROWSE_REALTIME_WARM === "1"
  };
}

function cors(origin) {
  return {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Browse-Key",
    "Access-Control-Max-Age": "86400",
    "Access-Control-Allow-Origin": origin || "*"
  };
}

async function readBody(req, route) {
  const limit = route.maxBytes ?? JSON_LIMIT;
  const chunks = [];
  let size = 0;
  if (Number(req.headers["content-length"]) > limit) throw Error("too_large");
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Error("too_large");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  if (route.auth === "deploy") return raw;
  const text = new TextDecoder("utf-8", {fatal: true}).decode(raw);
  if (route.auth === "render") return JSON.parse(text);
  const body = !text.trim() && route.auth !== "routes" ? {} : JSON.parse(text);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Error("invalid_json");
  return body;
}

function indexRoutes(routes) {
  const table = new Map();
  for (const descriptor of routes) {
    const {method, path, auth, run} = descriptor;
    const key = method + " " + path;
    if (!permissions.has(auth) || !["GET", "POST"].includes(method) || typeof run !== "function" ||
        !path.startsWith("/") || table.has(key)) throw Error("Invalid or duplicate route " + key);
    table.set(key, descriptor);
  }
  return table;
}

// HTTP capabilities end here. Domain handlers receive validated input, a
// cancellation signal and a response writer, never the server key or socket.
export function createHttpHandler({ routes, apiKey, desktopBridge, embedded = desktopBridge, currentRenderSession, shutdown }) {
  const table = indexRoutes(routes);
  return async function handle(req, res) {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
    function reply(status, value) {
      if (res.destroyed || res.writableEnded || res.headersSent) return;
      const payload = JSON.stringify(value);
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": embedded ? "no-store" : "no-cache",
        ...cors(origin)
      });
      res.end(payload);
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors(origin));
      return res.end();
    }
    let url;
    try {
      url = new URL(req.url || "/", "http://" + (req.headers.host || "localhost"));
    } catch {
      return reply(400, {error:"bad_url"});
    }
    const route = table.get(req.method + " " + url.pathname);
    const header = req.headers.authorization || req.headers["x-browse-key"];
    const headerAuthorized = !!apiKey && typeof header === "string" && header.replace(/^Bearer\s+/i, "") === apiKey;
    if (!route) {
      const known = table.get("POST " + url.pathname);
      if (known?.auth === "routes") return headerAuthorized
        ? reply(400, {ok:false,error:"请求格式无效。"}) : reply(401, {ok:false,error:"unauthorized"});
      if (!apiKey && known?.auth === "admin") return reply(401, {ok:false,error:"admin_key_required"});
      return reply(404, {error:"not_found"});
    }
    const {auth} = route;
    const fail = (status, error) => reply(status, route.legacy ? {error} : {ok:false, error});
    const local = () => acceptsLocalTarget(req, apiKey);
    // An embedded server owns a private site pool even with model links off.
    // Health remains available to the parent while its child is starting.
    if (embedded && req.method === "GET" && url.pathname !== "/health" && !local())
      return fail(401, "unauthorized");
    const session = auth === "render" ? currentRenderSession?.() : null;
    const live = () => session && session === currentRenderSession() && local();
    if (auth === "render" && !live()) return fail(403, "render_session_required");
    if (auth === "deploy") {
      if (!route.enabled()) return fail(403, "deploy_disabled");
      if (!apiKey) return fail(403, "no_api_key_set");
    }
    if (auth === "admin" && !apiKey) return fail(401, "admin_key_required");
    if ((auth === "routes" || auth === "deploy") && !headerAuthorized) return fail(401, "unauthorized");
    if (auth === "routes" && req.method === "POST" &&
        !/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"] || ""))) {
      return fail(400,"请求格式无效。");
    }

    const controller = new AbortController();
    const signal = shutdown ? AbortSignal.any([controller.signal, shutdown]) : controller.signal;
    const abort = () => controller.abort();
    res.once("close", abort);
    try {
      let body = {};
      if (req.method === "POST") {
        try { body = await readBody(req, route); }
        catch (error) {
          if (error.message === "too_large") return fail(413,"too_large");
          return fail(400, auth === "routes" ? "模型配置格式无效。" : "invalid_json");
        }
      }
      if (signal.aborted || res.destroyed) return;
      if (auth === "render" && !live()) return fail(403, "render_session_required");
      // Legacy body keys authorize client/config endpoints only. Local
      // targets and personal memory always require the live desktop header.
      if ((auth === "client" || auth === "admin") && apiKey && !headerAuthorized && body.key !== apiKey)
        return fail(401, "unauthorized");
      const context = {body, signal, reply, session, query:url.searchParams,
        keyed:!!apiKey, local:local()};
      const run = () => route.run(context);
      if (route.engines && desktopBridge && context.local && !body.private && !body.privateMode) {
        return await withWebMemory(route.engines, run);
      }
      return await run();
    } catch (error) {
      if (signal.aborted) return;
      if (auth === "routes") return fail(error.status === 409 ? 409 : 400,
        error.routeError ? error.message : "模型配置格式无效。");
      return reply(500, {error:"internal_error"});
    } finally {
      res.off("close", abort);
    }
  };
}
