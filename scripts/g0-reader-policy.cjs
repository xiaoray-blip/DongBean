"use strict";
// Offline G0 safety tests allow only frozen roots and same-origin assets.
// A root probe may come from the host. Guest XHR and form posts are denied.
function resourceKind(href, roots) {
  if (typeof href !== "string" || href.length > 1200) return null;
  let url;
  try { url = new URL(href); } catch { return null; }
  if (url.href !== href || url.protocol !== "https:" || url.username || url.password ||
      url.port || /[?#%]/.test(href) || !roots.has(url.origin + "/")) return null;
  if (url.pathname === "/") return "root";
  if (!/^\/[a-z0-9_./@-]+\.(?:css|js|mjs|png|jpg|jpeg|gif|svg|webp|avif|ico|woff2?|ttf)$/i.test(url.pathname)) return null;
  return "asset";
}

function permitRequest(details, roots) {
  if (details.method !== "GET") return false;
  const kind = resourceKind(details.url, roots);
  if (kind === "root") return details.resourceType === "mainFrame" ||
    (details.resourceType === "xhr" && !details.webContentsId && !details.referrer);
  if (kind !== "asset" || !["image", "script", "stylesheet", "font"].includes(details.resourceType)) return false;
  try { return new URL(details.referrer).origin === new URL(details.url).origin; } catch { return false; }
}

// Exercise the reader's public DNS, HTTPS and robots checks independently
// of the UI. The offline suite supplies a synthetic guest and blocked hosts.
async function liveReader(guest, roots) {
  const { isPrivateOrLocalHost, isBlockedHost } = await import("../server/lib/cn-filter.mjs");
  const { crawlGet, crawlNetworkPaused } = await import("../server/lib/crawlLookup.mjs");
  const { checkRobotsForUrl } = await import("../server/lib/robots.mjs");
  const next = new Map();
  if (crawlNetworkPaused()) throw Error("Live probe paused");
  return async request => {
    const href = request.url;
    const kind = resourceKind(href, roots);
    if (request.method !== "GET" || !kind || isPrivateOrLocalHost(href) || isBlockedHost(href)) return Response.error();
    const url = new URL(href);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
    if (await guest.resolveProxy(href) !== "DIRECT") return Response.error();
    const policy = await checkRobotsForUrl(href, { required: true, signal });
    if (!policy.allowed) return Response.error();
    if (policy.crawlDelayMs) {
      const start = Math.max(Date.now(), next.get(url.origin) ?? Date.now() + policy.crawlDelayMs);
      next.set(url.origin, start + policy.crawlDelayMs);
      await require("node:timers/promises").setTimeout(Math.max(0, start - Date.now()), null, { signal });
    }
    return new Promise((resolve, reject) => {
      const req = crawlGet(url, { timeout: 9000, signal,
        headers: { "User-Agent": "DongniBrowsePool/1.0", Accept: kind === "root" ? "text/html" : "*/*" }
      }, res => {
        const { headers } = res;
        const contentType = headers["content-type"] ?? "";
        if (kind === "asset" && [404, 410].includes(res.statusCode)) {
          // Preserve a verifiable missing-resource status, never its body.
          res.destroy();
          resolve(new Response(null, { status: res.statusCode, headers: { "Cache-Control": "no-store" } }));
          return;
        }
        if (res.statusCode !== 200 || headers["content-disposition"] || headers["content-encoding"] ||
            !(kind === "root" ? /^text\/html\b/i : /^(?:text\/(?:css|javascript)|application\/javascript|image\/|font\/)/i).test(contentType)) {
          res.destroy();
          resolve(Response.error());
          return;
        }
        const chunks = [];
        let bytes = 0;
        res.on("data", chunk => {
          if ((bytes += chunk.length) > 4_000_000) return res.destroy(new Error("Size limit"));
          chunks.push(chunk);
        });
        res.once("error", reject);
        res.once("close", () => { if (!res.complete) resolve(Response.error()); });
        res.once("end", () => {
          if (!res.complete) return resolve(Response.error());
          const safe = new Headers({ "Content-Type": contentType, "Cache-Control": "no-store", "Referrer-Policy": "same-origin",
            "Content-Security-Policy": "default-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'" });
          for (const key of ["content-security-policy", "x-content-type-options", "x-frame-options",
            "cross-origin-opener-policy", "cross-origin-embedder-policy", "cross-origin-resource-policy",
            "permissions-policy", "referrer-policy"]) if (headers[key]) safe.append(key, headers[key]);
          resolve(new Response(Buffer.concat(chunks), { headers: safe }));
        });
      });
      req.once("error", reject);
    });
  };
}

module.exports = { permitRequest, liveReader };
