// A diagnostic for the known-seed path only. The two public development
// sites are existing positive controls, not an independent accuracy sample.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import assert from "node:assert/strict";
import https from "node:https";
import { configureStore, upsertSite } from "../server/lib/store.mjs";
import { configureLlmStore, getEffectiveLlmConfig } from "../server/lib/llmConfigStore.mjs";
import { runAssistDiscover } from "../server/lib/assistDiscover.mjs";
import { crawlNetworkPaused } from "../server/lib/crawlLookup.mjs";

async function check() {
  if (crawlNetworkPaused()) throw Error("Crawling is paused");
  const hosts = ["www.typescriptlang.org", "go.dev"];
  const original = https.get;
  const dataDir = mkdtempSync(join(tmpdir(), "dongbean-job-check-"));
  try {
    configureStore({ dataDir });
    configureLlmStore({ dataDir });
    for (const host of hosts) {
      assert.ok(upsertSite({ href: "https://" + host + "/", title: host, themeId: "dev" }).added);
    }
    const snapshot = () => readFileSync(join(dataDir, "browse-pool.json"));
    const before = snapshot();
    let refused = 0;
    const visits = new Map(hosts.map(host => [host, { host, rules: 0, home: 0, child: 0 }]));
    // Constrain a real request at the transport boundary. No engine or
    // external link is contacted. Never synthesize a successful response.
    https.get = (href, ...args) => {
      // The resolver itself addresses its fixed providers via an options object.
      if (typeof href === "object" && ["application/dns-message", "application/dns-json"].includes(href.headers?.Accept)) {
        return original(href, ...args);
      }
      const url = new URL(href);
      const row = visits.get(url.hostname);
      if (!row || url.origin !== "https://" + row.host) {
        refused++;
        throw Error("outside control sample");
      }
      row[url.pathname === "/robots.txt" ? "rules" : url.pathname === "/" ? "home" : "child"]++;
      return original(href, ...args);
    };
    const start = performance.now();
    const result = await runAssistDiscover({
      theme: "dev", target: { anchors: ["programming"], source: "manual", excludeHosts: ["bing.com", "baidu.com"] }
    });
    const elapsedMs = Math.round(performance.now() - start);
    assert.deepEqual(snapshot(), before);
    const directHosts = (result.sites || []).filter(site => site.directEntry).map(site => new URL(site.href).hostname);
    assert.ok(directHosts.every(host => hosts.includes(host)));
    console.log(JSON.stringify({
      pinnedDohOptIn: process.env.BROWSE_CRAWL_PINNED_DOH === "1", qualityMin: getEffectiveLlmConfig().qualityMin,
      ok: result.ok, error: result.error, partial: !!result.partial, elapsedMs,
      visits: [...visits.values()], refused, deepProbes: result.deepProbes, directHosts, poolUnchanged: true
    }));
  } finally {
    https.get = original;
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

if (process.argv.includes("--live")) await check();
else console.log("Pass --live to check two public programming sites with a temporary seed pool.");
