// node --test scripts/workCrawl.test.cjs
// Run against the shipped services, replacing only HTTPS and the profile directory.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { setImmediate: tick } = require("node:timers/promises");
const https = require("node:https");
const http = require("node:http");

const root = path.resolve(process.env.DONGBEAN_TEST_ROOT || path.join(__dirname, ".."));
const service = name => import(pathToFileURL(path.join(root, "server", "lib", name + ".mjs")).href);

function loadCrawler() {
  const filename = path.join(root, "electron", "crawler.cjs");
  // A staged edit can be tested in place without copying anything into the project.
  if (!process.env.DONGBEAN_TEST_CRAWLER) return require(filename);
  const Module = require("node:module");
  const staged = new Module(filename, module);
  staged.filename = filename;
  staged._compile(fs.readFileSync(process.env.DONGBEAN_TEST_CRAWLER, "utf8"), filename);
  return staged.exports;
}

const request = {
  theme: "dev", anchors: ["WebGL", "本机专用词"], excludeHosts: ["blocked.example"]
};
const candidates = ["blocked.example", "sub.blocked.example", "localhost", "127.0.0.1",
  "secret.example/?token=hidden", ...Array.from({ length: 9 }, (_, i) => "docs" + i + ".example")];
const results = candidates.map(host => '<h2><a href="https://' + host + '">' +
  (host === "docs8.example" ? "WebGL" : "项目") + " 开发文档</a></h2>").join("");
const article = host => "<title>" + (host === "docs8.example" ? "WebGL" : "前端") +
  " 编程 开源 开发文档 算法</title><main>" +
  "代码开发文档与实践，前端后端框架，开源技术社区，软件编程与算法教程。".repeat(15) + "</main>";

test("work discovery uses the original crawler without enabling background indexing", { timeout: 8000 }, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dongbean-work-crawl-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }));
  // Only this test process sees the deterministic policy and clock.
  for (const name of ["BROWSE_CRAWL_PROXY", "BROWSE_CRAWL_PINNED_DOH", "BROWSE_CRAWL_QUALITY_MIN"]) {
    const old = process.env[name];
    delete process.env[name];
    t.after(() => { if (old !== undefined) process.env[name] = old; else delete process.env[name]; });
  }
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const requests = [], unexpected = [];
  const deny = () => { unexpected.push("unexpected transport"); throw Error("offline test"); };
  for (const [obj, key] of [[https, "request"], [http, "request"], [http, "get"], [globalThis, "fetch"],
    [require("node:dns"), "lookup"], [require("node:net").Socket.prototype, "connect"]]) {
    t.mock.method(obj, key, deny);
  }
  let hold;
  t.mock.method(https, "get", (href, options, callback) => {
    const url = new URL(href);
    requests.push({ url, options });
    const req = new EventEmitter();
    const rules = url.pathname === "/robots.txt";
    if (!rules && hold) {
      options.signal.addEventListener("abort", () => {
        req.emit("error", new Error("cancelled"));
        req.emit("close");
      }, { once: true });
      hold(options.signal);
      return req;
    }
    let body;
    if (rules) body = url.hostname === "www.baidu.com" ? "User-agent: *\nDisallow: /" : "";
    else if (url.hostname === "cn.bing.com") body = results;
    else if (/^docs\d\.example$/.test(url.hostname)) body = article(url.hostname);
    else { unexpected.push(url.href); body = ""; }
    const res = Object.assign(Readable.from([Buffer.from(body)]), {
      statusCode: 200, headers: { "content-type": rules ? "text/plain" : "text/html" }
    });
    res.once("close", () => req.emit("close"));
    queueMicrotask(() => callback(res));
    return req;
  });

  const store = await service("store");
  store.configureStore({ dataDir });
  (await service("llmConfigStore")).configureLlmStore({ dataDir });
  const policy = await service("crawlLookup");
  const { publicThemeQueries } = await service("llmThemeRecommend");
  const { getAssistDiscoverStatus } = await service("assistDiscover");
  const crawler = loadCrawler();
  crawler.setCrawlProxyRequired(true);
  const discover = (overrides = {}) => crawler.discoverWork({
    ...request, signal: new AbortController().signal, ...overrides
  });
  function assertPaused() {
    assert.deepEqual(crawler.startCrawl(dataDir, ["https://background.example/"]),
      { ok: false, error: "crawl_proxy_unverified" });
    const status = crawler.getCrawlStatus(dataDir);
    assert.equal(status.proxyPaused, true);
    assert.equal(status.running, false);
    assert.equal(status.pageCount, 0);
  }
  assertPaused();

  await t.test("rejects invalid or suspended requests before any lookup", async () => {
    assert.equal((await discover({ signal: AbortSignal.abort() })).error, "cancelled");
    crawler.setDeferred(true);
    assert.equal((await discover()).error, "cancelled");
    crawler.setDeferred(false);
    assert.equal((await discover({ theme: "invented" })).error, "invalid_theme");
    assert.equal((await discover({ anchors: ["private sentence"] })).error, "invalid_target");
    assert.equal(requests.length, 0);
    assert.equal(policy.crawlNetworkPaused(), true);
    assertPaused();
  });

  await t.test("screens live results, keeps targets local and caps the response at five", async () => {
    const result = await discover();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.probed, 6);
    assert.equal(result.sites.length, 5);
    assert.equal(result.sites[0].href, "https://docs8.example/");
    assert.ok(result.sites.every(s => /^https:\/\/docs\d\.example\/$/.test(s.href) &&
      s.title.includes("开发文档") && s.blurb && s.qualityScore > 0 && Number.isFinite(s.loadMs)));
    assert.equal(result.added, 0);
    assert.equal(store.getManifest().totalSites, 0);
    assert.doesNotMatch(JSON.stringify(result), /本机专用词|blocked\.example|bodyText|anchors/);
    const searches = requests.filter(r => r.url.hostname === "cn.bing.com" && r.url.pathname === "/search");
    assert.ok(searches.length > 0);
    assert.ok(searches.every(r => publicThemeQueries("dev").includes(r.url.searchParams.get("q"))));
    assert.ok(requests.some(r => r.url.href === "https://www.baidu.com/robots.txt"));
    assert.ok(!requests.some(r => r.url.hostname === "www.baidu.com" && r.url.pathname !== "/robots.txt"));
    for (const { url, options } of requests) {
      assert.doesNotMatch(decodeURIComponent(url.href), /本机专用词|WebGL|blocked\.example|secret\.example|localhost|127\.0\.0\.1/i);
      assert.equal(options.lookup, policy.crawlLookup);
      assert.equal(options.agent, false);
    }
    const count = requests.length;
    assert.equal((await discover()).cached, true);
    assert.equal(requests.length, count);
    assert.equal(policy.crawlNetworkPaused(), true);
    assertPaused();
  });

  for (const action of ["abort", "quiet", "stop", "proxy"]) {
    await t.test(action + " interrupts in-flight HTTPS and restores the gate", async () => {
      now += 90_000;
      const controller = new AbortController();
      const started = new Promise(resolve => { hold = resolve; });
      const job = discover({ anchors: ["Private" + action], signal: controller.signal });
      const transport = await Promise.race([started, job]);
      assert.ok(transport instanceof AbortSignal, "no request: " + JSON.stringify(transport));
      assertPaused();
      assert.equal((await discover()).error, "busy");
      if (action === "abort") controller.abort();
      if (action === "quiet") crawler.setDeferred(true);
      if (action === "stop") crawler.stopCrawl();
      if (action === "proxy") crawler.setCrawlProxyRequired(true);
      const result = await job;
      hold = undefined;
      crawler.setDeferred(false);
      assert.deepEqual(result, { ok: false, error: "cancelled" });
      await tick();
      assert.equal(transport.aborted, true);
      assert.equal(getAssistDiscoverStatus().running, false);
      assert.equal(policy.crawlNetworkPaused(), true);
      assertPaused();
    });
  }
  await t.test("an external proxy remains blocked, a new grant can recover without resuming the queue", async () => {
    now += 90_000;
    const count = requests.length;
    process.env.BROWSE_CRAWL_PROXY = "test-proxy";
    try {
      assert.equal((await discover()).error, "crawl_proxy_unverified");
      assert.equal(requests.length, count);
    } finally {
      delete process.env.BROWSE_CRAWL_PROXY;
    }
    const result = await discover({ anchors: ["PrivateRetry"] });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.sites.length, 5);
    assert.ok(requests.length > count);
    assert.equal(policy.crawlNetworkPaused(), true);
    assertPaused();
    for (const { url } of requests) {
      assert.doesNotMatch(decodeURIComponent(url.href), /Private(?:abort|quiet|stop|proxy|retry)/i);
    }
  });
  assert.deepEqual(unexpected, []);
  assert.deepEqual(fs.readdirSync(dataDir), [], "work results must not be persisted");
});
