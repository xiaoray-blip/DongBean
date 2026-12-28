import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import https from "node:https";
import { Readable } from "node:stream";
import { setImmediate as nextTurn } from "node:timers/promises";
import { configureStore, upsertSite } from "../lib/store.mjs";
import { configureLlmStore } from "../lib/llmConfigStore.mjs";
import { clearRobotsCache } from "../lib/robots.mjs";
import { setCrawlProxyRequired } from "../lib/crawlLookup.mjs";
import { getAssistDiscoverStatus, runAssistDiscover } from "../lib/assistDiscover.mjs";

const article = "<title>WebGL 开源 编程 开发文档</title><main>" +
  "开源社区提供前端编程、开发框架、算法实践和开源代码文档。".repeat(18) + "</main>";

function fixture(t, index, respond) {
  const dataDir = mkdtempSync(join(tmpdir(), "dongbean-discovery-budget-"));
  const owner = new AbortController();
  t.after(() => {
    owner.abort();
    setCrawlProxyRequired(false);
    clearRobotsCache();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  configureStore({ dataDir });
  configureLlmStore({ dataDir });

  // Give each case an independent cooldown window and skip real engine pacing.
  let now = Date.now() + index * 600_000;
  t.mock.method(Date, "now", () => now);
  let expire;
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) => {
    if (ms !== 28_000) return timer(fn, ms, ...args);
    expire = () => fn(...args);
    return { unref() {} };
  });

  const stats = { pending: 0, stopped: 0, peak: 0 };
  let active = 0;
  t.mock.method(https, "get", (href, opts, receive) => {
    const url = new URL(href);
    const req = new EventEmitter();
    stats.peak = Math.max(stats.peak, ++active);
    const body = respond(url);
    if (body === null) {
      stats.pending++;
      opts.signal.addEventListener("abort", () => {
        active--;
        stats.stopped++;
        req.emit("error", opts.signal.reason);
      }, { once: true });
      return req;
    }
    const response = Readable.from([Buffer.from(body)]);
    const type = url.pathname === "/robots.txt" ? "text/plain" : "text/html";
    Object.assign(response, { statusCode: 200, headers: { "content-type": type } });
    response.once("end", () => active--);
    queueMicrotask(() => receive(response));
    return req;
  });
  return { owner, stats, get expire() { return expire; }, advance(ms) { now += ms; } };
}

const actions = ["deadline", "all slow", "last subscriber", "proxy", "slow engine"];
for (const [index, action] of actions.entries()) {
  test("discovery budget: " + action, { timeout: 5000 }, async t => {
    const request = {
      theme: "dev",
      target: { source: "like", anchors: ["webgl"], excludeHosts: [action.replace(" ", "-") + ".example"] }
    };
    const hosts = action === "all slow" ? ["slow.example"] : ["fast.example", "slow.example"];
    const slowEngine = action === "slow engine";
    const stalledHost = slowEngine ? "www.baidu.com" : "slow.example";
    const bingHosts = slowEngine ? ["fast.example"] : hosts;
    let retry = false;
    const delivered = [];
    const clock = fixture(t, index, ({ hostname, pathname }) => {
      if (pathname === "/robots.txt") {
        return hostname === "www.baidu.com" && !slowEngine ? "User-agent: *\nDisallow: /" : "User-agent: *\nAllow: /";
      }
      if (!retry && hostname === stalledHost) return null;
      if (hostname === "cn.bing.com") {
        clock.advance(2100);
        return bingHosts.map(host => '<h2><a href="https://' + host + '/">WebGL</a></h2>').join("");
      }
      if (hostname === "www.baidu.com") {
        clock.advance(2100);
        return '<a href="https://slow.example/">WebGL</a>';
      }
      delivered.push(hostname);
      return article;
    });
    const { owner, stats } = clock;

    const job = runAssistDiscover({ ...request, signal: owner.signal });
    // Drain the fast stream and its scoring callbacks before interrupting the slow one.
    await nextTurn();
    assert.equal(typeof clock.expire, "function");
    assert.equal(stats.pending, 1);
    assert.deepEqual(delivered, hosts.slice(0, -1));
    if (action === "proxy") setCrawlProxyRequired(true);
    else if (action === "last subscriber") owner.abort();
    else clock.expire();
    const result = await job;
    await nextTurn();
    assert.equal(stats.stopped, 1);
    assert.equal(getAssistDiscoverStatus().running, false);
    if (action === "deadline" || slowEngine) {
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.partial, true);
      assert.deepEqual(result.sites.map(s => s.href), ["https://fast.example/"]);
    } else {
      assert.equal(result.ok, false);
      assert.equal(result.error, action === "all slow" ? "timeout" : "cancelled");
      assert.equal(result.sites?.length ?? 0, 0);
    }

    // A normal retry must fetch the previously slow host, not reuse a partial/empty hit.
    setCrawlProxyRequired(false);
    retry = true;
    clock.advance(10_000);
    const next = await runAssistDiscover(request);
    assert.equal(next.ok, true);
    assert.ok(!next.cached && !next.partial);
    assert.deepEqual(next.sites.map(s => new URL(s.href).hostname).sort(), hosts);
  });
}

test("discovery budget: an optional playground timeout keeps a screened homepage", { timeout: 5000 }, async t => {
  let retry = false;
  const clock = fixture(t, actions.length, ({ hostname, pathname }) => {
    if (pathname === "/robots.txt") return "User-agent: *\nAllow: /";
    clock.advance(2100);
    if (hostname === "www.baidu.com") return "";
    if (hostname === "cn.bing.com") return '<h2><a href="https://studio.example/">WebGL</a></h2>';
    if (hostname === "studio.example" && pathname === "/playground") return retry ? article : null;
    return article + '<a href="/playground">WebGL Playground</a>';
  });
  const request = { theme: "dev", target: { source: "like", anchors: ["webgl"], excludeHosts: [] } };
  const job = runAssistDiscover({ ...request, signal: clock.owner.signal });
  await nextTurn();
  assert.equal(clock.stats.pending, 1, "the child probe must be in flight");
  clock.expire();
  const result = await job;
  assert.equal(clock.stats.stopped, 1);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.partial, true);
  assert.ok(!result.cached);
  assert.deepEqual(result.sites.map(s => s.href), ["https://studio.example/"]);
  assert.ok(!result.sites[0].directEntry);
  assert.equal(result.directEntries, 0);

  retry = true;
  clock.advance(10_000);
  const next = await runAssistDiscover(request);
  assert.ok(next.ok && !next.cached && !next.partial, JSON.stringify(next));
  assert.deepEqual(next.sites.map(s => s.href), ["https://studio.example/playground"]);
  assert.equal(next.sites[0].directEntry, true);
});

test("discovery budget: a full weak first batch leaves room for another search engine", { timeout: 5000 }, async t => {
  const weak = Array.from({ length: 8 }, (_, i) =>
    '<h2><a href="https://db' + i + '.example/">Postgres</a></h2>').join("");
  const sources = new Set();
  const probes = [];
  const clock = fixture(t, actions.length + 1, ({ hostname, pathname }) => {
    if (pathname === "/robots.txt") return "User-agent: *\nAllow: /";
    if (["cn.bing.com", "www.baidu.com", "seed1.example", "seed2.example"].includes(hostname)) {
      sources.add(hostname);
      clock.advance(2100);
      return hostname === "www.baidu.com" ? '<a href="https://graphics.example/">WebGL</a>' : weak;
    }
    probes.push(hostname);
    return hostname === "graphics.example" ? article : article.replace("WebGL", "Postgres");
  });
  for (const n of [1, 2]) {
    upsertSite({ href: "https://seed" + n + ".example/", title: "开发导航", themeId: "dev" });
  }
  const result = await runAssistDiscover({
    theme: "dev", target: { source: "favorite", anchors: ["webgl"], excludeHosts: [] }, signal: clock.owner.signal
  });
  assert.ok(result.ok, JSON.stringify(result));
  assert.ok(sources.has("cn.bing.com") && sources.has("www.baidu.com"), [...sources].join(", "));
  assert.ok(clock.stats.peak <= 2, "searches, seeds and probes share two slots");
  assert.ok(probes.length <= 6 && new Set(probes).size === probes.length);
  assert.ok(result.sites.some(s => s.href === "https://graphics.example/"), probes.join(", "));
});

for (const [index, source] of ["seed", "search"].entries()) {
  test("discovery budget: filter " + (index ? "cooling" : "known") + " hosts before the " + source + " hub limit", async t => {
    const fromSeed = source === "seed";
    const stale = Array.from({ length: fromSeed ? 10 : 6 }, (_, i) => "stale" + i + ".example");
    const fresh = Array.from({ length: 6 }, (_, i) => "fresh" + i + ".example");
    const links = hosts => hosts.map(host => '<h2><a href="https://' + host + '/">WebGL</a></h2>').join("");
    const probes = [];
    let prime = !fromSeed;
    const clock = fixture(t, actions.length + 2 + index, ({ hostname, pathname }) => {
      if (pathname === "/robots.txt") {
        if (hostname === "www.baidu.com" || (fromSeed && hostname === "cn.bing.com") || stale.includes(hostname)) {
          return "User-agent: *\nDisallow: /";
        }
        return "";
      }
      clock.advance(2100);
      if (hostname === "cn.bing.com") return links(prime ? stale : ["directory.example"]);
      if (hostname === "directory.example") return links([...stale, ...fresh]);
      probes.push(hostname);
      return article;
    });
    const target = { source: "like", anchors: ["webgl"], excludeHosts: [] };
    if (fromSeed) {
      upsertSite({ href: "https://directory.example/", title: "开发导航", themeId: "dev" });
      for (const host of stale) upsertSite({ href: "https://" + host + "/", title: "Music", themeId: "music" });
    } else {
      const prior = await runAssistDiscover({ theme: "dev", target: { ...target, source: "engage" } });
      assert.equal(prior.failed, stale.length);
      prime = false;
      clock.advance(10_000);
    }
    const result = await runAssistDiscover({ theme: "dev", target, signal: clock.owner.signal });
    assert.equal(result.hubs, 1);
    assert.equal(result.probed, 6);
    assert.equal(result.failed, 0);
    assert.equal(result.sites.length, fromSeed ? 6 : 5);
    assert.equal(new Set(probes).size, result.sites.length);
    assert.ok(probes.every(host => fresh.includes(host)));
    assert.ok(clock.stats.peak <= 2);
  });
}

// The same article scores 69 at 3800 ms and 70 at 3500 ms. The richer
// fixture stays above 70 even at 8501 ms so only the time limit decides.
const richTool = article.replace("<main>", "<main>" + "编程 开发 代码 框架 算法 前端 后端 文档 ".repeat(24));
const upgrades = [
  { name: "keep homepage over a 69-point child", times: [3800], end: "/" },
  { name: "try the second tool after a low score", times: [3800, 3500], end: "/demo", quality: 0.70 },
  { name: "keep homepage over an 8501ms high-scoring tool", times: [8501], rich: true, end: "/" },
  { name: "accept a qualified 8500ms tool", times: [8500], rich: true, end: "/playground" },
  { name: "try a second tool after a slow first choice", times: [8501, 8500], rich: true, end: "/demo" },
  { name: "preserve assistant-only navigation on a weak home", times: [3800], homeMs: 4800, end: "/playground", quality: 0.69 },
  { name: "avoid repeating an existing pool homepage", times: [3800], seed: true, end: null },
  { name: "public discovery does not probe child tools", times: [], public: true, end: "/" }
];
for (const [index, scenario] of upgrades.entries()) {
  test("discovery budget: " + scenario.name, async t => {
    const visits = [];
    const clock = fixture(t, actions.length + 4 + index, ({ hostname, pathname }) => {
      if (pathname === "/robots.txt") return hostname.endsWith(".example") ? "" : "User-agent: *\nDisallow: /";
      if (hostname === "index.example") return '<a href="https://choice.example/">WebGL</a>';
      visits.push(pathname);
      if (pathname === "/") {
        clock.advance(scenario.homeMs ?? 2100);
        return article + '<a href="/playground">WebGL playground</a>' +
          (scenario.times.length > 1 ? '<a href="/demo">WebGL demo</a>' : "");
      }
      clock.advance(scenario.times[visits.length - 2]);
      return scenario.rich ? richTool : article;
    });
    upsertSite({ href: scenario.seed ? "https://choice.example/" : "https://index.example/", title: "开发", themeId: "dev" });
    const target = scenario.public ? undefined : { source: "favorite", anchors: ["webgl"], excludeHosts: [] };
    const result = await runAssistDiscover({ theme: "dev", target, signal: clock.owner.signal });
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(visits, ["/", "/playground", "/demo"].slice(0, scenario.times.length + 1));
    assert.deepEqual(result.sites.map(s => s.href), scenario.end ? ["https://choice.example" + scenario.end] : []);
    if (!scenario.public) {
      assert.equal(result.deepProbes, scenario.times.length);
      assert.equal(result.directEntries, Number(!!scenario.end && scenario.end !== "/"));
    }
    const site = result.sites[0];
    if (site?.directEntry) assert.equal(site.loadMs, scenario.times.at(-1));
    if (scenario.quality) assert.equal(site.qualityScore, scenario.quality);
    if (site && !scenario.homeMs) assert.ok(site.qualityScore >= 0.70 && site.loadMs <= 8500, JSON.stringify(site));
  });
}

test("catalogue host hints stay in the normal HTTPS, exclusion, robots and probe budget", async t => {
  const hosts = Array.from({ length: 32 }, (_, i) => "paper" + i + ".example");
  const markup = hosts.map((host, i) => '<li><h4><a href="http://' + host + '/">WebGL ' + i +
    '</a></h4><p>http://' + host + '/<br>Open-source tutorials and creative coding articles.</p></li>').join("");
  const requests = [];
  const clock = fixture(t, actions.length + 4 + upgrades.length, url => {
    const { hostname, pathname } = url;
    requests.push(url.href);
    if (pathname === "/robots.txt") {
      return hostname === hosts[1] || !hostname.endsWith(".example")
        ? "User-agent: *\nDisallow: /" : "";
    }
    clock.advance(2100);
    return hostname === "archive.example" ? markup : article;
  });
  upsertSite({ href: "https://archive.example/", title: "开发导航", themeId: "dev" });
  const target = { source: "like", anchors: ["webgl"], excludeHosts: [hosts[0]] };
  const result = await runAssistDiscover({ theme: "dev", target, signal: clock.owner.signal });
  assert.equal(result.hubs, 1);
  assert.equal(result.probed, 6);
  assert.equal(result.failed, 1);
  assert.equal(result.sites.length, 5);
  assert.ok(requests.every(href => href.startsWith("https://") && new URL(href).hostname !== hosts[0]));
  assert.deepEqual(requests.filter(href => new URL(href).hostname === hosts[1]),
    ["https://" + hosts[1] + "/robots.txt"]);
  for (const { href } of result.sites) {
    const root = new URL(href);
    assert.ok(hosts.includes(root.hostname) && root.protocol === "https:");
    const check = requests.indexOf(root.origin + "/robots.txt");
    assert.ok(check >= 0 && check < requests.indexOf(href));
  }
  assert.ok(clock.stats.peak <= 2);
});
