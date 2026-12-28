import { crawlNetworkPaused } from "./crawlLookup.mjs";
import { getCrawlStatus, runBrowseCrawl } from "./browseCrawler.mjs";
import { getAssistDiscoverStatus, runAssistDiscover } from "./assistDiscover.mjs";
import { getLlmRecommendStatus } from "./llmRecommend.mjs";
import { getManifest, isEmpty, listSites, upsertSites } from "./store.mjs";
import { isAdminDeployEnabled } from "./adminDeploy.mjs";
import { setTimeout as wait } from "node:timers/promises";

function readPage({query, reply}) {
  const cursor = Number(query.get("cursor") || 0);
  const limit = Number(query.get("limit") || 48);
  reply(200, listSites(cursor, limit, query.get("theme")?.trim() || ""));
}

function status({reply}) {
  reply(200, {
    pool: getManifest(),
    crawl: getCrawlStatus(),
    assistDiscover: getAssistDiscoverStatus(),
    llmRecommend: { configured: getLlmRecommendStatus().configured },
    adminDeploy: { enabled: isAdminDeployEnabled() }
  });
}

function renderReport({body, session, reply}) {
  const result = session.report(body);
  return reply(result.status, result.body);
}

function reportSites({body, reply}) {
  const sites = Array.isArray(body.sites) ? body.sites : [];
  const result = upsertSites(
    sites
      .filter((s) => s && typeof s.href === "string")
      .map((s) => ({
        id: typeof s.id === "string" ? s.id : undefined,
        title: typeof s.title === "string" ? s.title : undefined,
        href: s.href,
        blurb: typeof s.blurb === "string" ? s.blurb : undefined,
        linkLabel: typeof s.linkLabel === "string" ? s.linkLabel : undefined,
        performance: s.performance && typeof s.performance === "object" ? s.performance : undefined,
        source: "client-report"
      }))
  );
  reply(200, { ok: true, ...result, manifest: getManifest() });
}

function reportPerf({body, reply}) {
  const metrics = Array.isArray(body.metrics) ? body.metrics : [];
  const result = upsertSites(
    metrics
      .filter((m) => m && typeof m.href === "string")
      .map((m) => ({
        href: m.href,
        title: typeof m.title === "string" ? m.title : undefined,
        performance: {
          loadMs: Number(m.loadMs) || undefined,
          ok: m.ok !== false,
          lastLoadMs: Number(m.loadMs) || undefined
        },
        source: "client-perf"
      }))
  );
  reply(200, { ok: true, ...result, manifest: getManifest() });
}

// One throttle per server. Scheduled warmup and a manual request share it.
export function browseRoutes({crawlConcurrency, crawlMaxNew, realtimeConcurrency, realtimeMaxNew, realtimeCrawlEnabled}) {
  let realtimeKickAt = 0;

  async function maybeStartRealtimeCrawl(reason, signal) {
    if (crawlNetworkPaused()) return { ok: false, reason: "crawl_proxy_unverified" };
    if (!realtimeCrawlEnabled) return { ok: false, reason: "realtime_disabled" };
    if (isEmpty()) return { ok: false, reason: "no_seeds" };
    const crawl = getCrawlStatus();
    const now = Date.now();
    // 手动触发（用户刷到底主动等待）用更短的节流，自动触发仍 30s
    const throttleMs = reason === "manual" ? 6000 : 30_000;
    if (crawl.running) return { ok: true, pending: true };
    if (now - realtimeKickAt < throttleMs) return { ok: false, reason: "cooldown" };
    realtimeKickAt = now;
    const result = await runBrowseCrawl({
      signal,
      realtime: true,
      concurrency: realtimeConcurrency,
      maxNewHosts: realtimeMaxNew,
      seedRefreshLimit: 96,
      seedLimit: 800
    });
    return { ...result, ok: result.ok && !result.skipped };
  }

  async function assist({body, keyed, local, signal, reply}) {
    if (!realtimeCrawlEnabled) {
      reply(200, { ok: false, error: "realtime_disabled", reason: "realtime_disabled" });
      return;
    }
    if (body.theme !== undefined && !keyed) {
      reply(403, { ok: false, error: "api_key_required" });
      return;
    }
    if (body.target !== undefined && !local) {
      reply(403, { ok: false, error: "local_target_required" });
      return;
    }
    const result = await runAssistDiscover({
      target: body.target,
      signal,
      theme: body.theme,
      queries: body.queries,
      maxProbe: Number(body.maxProbe) || undefined,
      maxResults: Number(body.maxResults) || undefined
    });
    const status = result.ok ? 200 : result.error === "assist_discover_running" ? 409 :
      result.error === "cooldown" ? 429 : 400;
    reply(status, result);
  }

  async function crawl({body, signal, reply}) {
    // A manual request can join an existing crawl. Cancellation must not
    // interrupt the other caller or trigger an extra round after it leaves.
    const current = getCrawlStatus();
    if (current.running) {
      const started = current.startedAt;
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline && getCrawlStatus().running) await wait(400, undefined, {signal});
      const after = getCrawlStatus();
      if (after.running) return reply(202, {ok:true, pending:true, crawl:after});
      if (started === after.startedAt) {
        const {fetched, added, failed, evaluated, skippedLowQuality} = after;
        return reply(200, {ok:true, fetched, added, failed, evaluated, skippedLowQuality});
      }
    }
    const result = await runBrowseCrawl({
      signal,
      concurrency: Number(body.concurrency) || crawlConcurrency,
      maxNewHosts: Number(body.maxNewHosts) || crawlMaxNew,
      realtime: body.realtime === true
    });
    reply(result.ok ? 200 : 409, result);
  }

  async function realtime({signal, reply}) {
    const result = await maybeStartRealtimeCrawl("manual", signal);
    reply(result.pending ? 202 : 200, { ...result, crawl: getCrawlStatus(), pool: getManifest() });
  }

  const getPool = (name, run) => ({method:"GET", path:"/api/v1/browse/"+name, auth:"pool", run});
  const post = (path, run) => ({method:"POST", path:"/api/v1/browse/"+path, auth:"client", legacy:true, run});
  const routes = [
    {method:"GET", path:"/health", auth:"public", run:({reply}) => reply(200, {ok:true, sites:getManifest().totalSites})},
    getPool("manifest", ({reply}) => reply(200, getManifest())),
    getPool("sites", readPage),
    getPool("status", status),
    {method:"POST", path:"/api/v1/browse/render-report", auth:"render", maxBytes:2048, run:renderReport},
    {method:"POST", path:"/api/v1/browse/assist-discover", auth:"client", maxBytes:8192, run:assist},
    post("report", reportSites), post("perf", reportPerf),
    post("crawl", crawl), post("realtime-crawl", realtime)
  ];
  return {routes, warm:signal => maybeStartRealtimeCrawl("startup_warm", signal)};
}
