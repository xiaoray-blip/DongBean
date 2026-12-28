// node --test scripts/test-local-crawl.cjs
// All transport and persistence boundaries stay inside this test process.
const { test, mock } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");
const https = require("node:https");
const http = require("node:http");
const db = require("../electron/crawlIndex.cjs");
mock.method(db, "saveIndex", () => {});
mock.method(db, "loadIndex", () => db.emptyIndex());
const crawler = require("../electron/crawler.cjs");

const requests = [];
const outbound = [];
const held = [];
let now = Date.now();
mock.method(Date, "now", () => (now += 3000)); // Skip per-host delays.
const deny = (...args) => {
  outbound.push(String(args[0]));
  throw new Error("unexpected network call");
};
for (const [obj, key] of [[http, "get"], [http, "request"], [https, "request"], [globalThis, "fetch"],
  [require("node:dns"), "lookup"]]) mock.method(obj, key, deny);

function fixture({ hostname, pathname }) {
  if (hostname === "slow-robots.example" && pathname === "/robots.txt") return null;
  if (pathname === "/robots.txt") {
    if (hostname === "failed.example") return [503];
    if (hostname === "rules.example") return [200, [
      "User-agent: *", "Disallow: /private", "Disallow: /sitemap_index.xml",
      "Sitemap: https://rules.example/hints.xml", "Sitemap: https://127.0.0.1/unsafe.xml"
    ].join("\n")];
    return [404];
  }
  if (hostname === "held.example") return null;
  if (pathname === "/hints.xml") return [200, "<loc>https://rules.example/extra</loc><loc>https://rules.example/private</loc>"];
  if (pathname === "/sitemap.xml" && hostname === "rules.example") return [200, "<loc>https://rules.example/default</loc>"];
  if (pathname.endsWith(".xml")) return [404];
  if (pathname === "/chain") return [302, "", "https://mirror.example/old"];
  if (pathname === "/old") return [302, "", "https://target.example/path/main"];
  if (pathname === "/bad") return [302, "", "https://127.0.0.1/secret"];
  if (pathname === "/path/main") return [200, '<link rel="canonical" href="https://wrong.example/"><a href="more">more</a>'];
  return [200, "<title>Article</title><p>Public page</p>"];
}

mock.method(https, "get", (href, opts, callback) => {
  const url = new URL(href);
  requests.push({ href: url.href, lookup: opts.lookup, agent: opts.agent });
  const req = new EventEmitter();
  req.destroy = (error = new Error("destroyed")) => {
    if (req.destroyed) return;
    req.destroyed = true;
    queueMicrotask(() => { req.emit("error", error); req.emit("close"); });
  };
  const response = fixture(url);
  if (!response) {
    held.push(req);
    opts.signal?.addEventListener("abort", () => req.destroy(), { once: true });
  } else {
    const [statusCode, body = "", location] = response;
    const res = Object.assign(Readable.from([Buffer.from(body)]), { statusCode, headers: { location } });
    res.on("end", () => req.emit("close"));
    queueMicrotask(() => callback(res));
  }
  return req;
});

async function waitFor(check) {
  const until = performance.now() + 5000;
  while (!check()) {
    if (performance.now() > until) throw new Error("local crawler did not settle");
    await delay(5);
  }
}

async function run(name, seeds, limits = {}) {
  const offset = requests.length;
  const start = crawler.startCrawl(name, seeds, { maxPages: 60, maxDepth: 3, maxHosts: 30, crossHost: true, ...limits });
  assert.ok(start.ok || start.error === "no_valid_seeds");
  await waitFor(() => !crawler.getCrawlStatus(name).running);
  assert.deepEqual(outbound, []);
  const sent = requests.slice(offset);
  for (const r of sent) {
    assert.equal(typeof r.lookup, "function", r.href);
    assert.equal(r.agent, false);
  }
  return { urls: sent.map(r => r.href), pages: Object.keys(crawler.getIndex(name).pages).sort() };
}

test("proxy enforcement also wins the race with the first module import", async () => {
  assert.ok(crawler.startCrawl("initial", ["https://initial.example/"]).ok);
  crawler.setCrawlProxyRequired(true);
  await waitFor(() => !crawler.getCrawlStatus("initial").running);
  assert.equal(requests.length, 0);
  crawler.setCrawlProxyRequired(false);
});

test("local index refuses nonpublic seed URLs before robots or page requests", async () => {
  const result = await run("blocked", ["https://localhost/", "https://127.0.0.1/", "https://[::1]/",
    "https://bad.example:8443/", "https://u@bad.example/"]);
  assert.deepEqual(result, { urls: [], pages: [] });
});

test("robots failure denies indexing even when optional crawls ignore robots", async t => {
  const old = process.env.BROWSE_RESPECT_ROBOTS;
  process.env.BROWSE_RESPECT_ROBOTS = "0";
  t.after(() => {
    if (old === undefined) delete process.env.BROWSE_RESPECT_ROBOTS;
    else process.env.BROWSE_RESPECT_ROBOTS = old;
  });
  const result = await run("robots-failure", ["https://failed.example/"]);
  assert.deepEqual(result, { urls: ["https://failed.example/robots.txt"], pages: [] });
});

test("sitemap hints and defaults reuse robots and reject private and disallowed paths", async () => {
  const { urls, pages } = await run("maps", ["https://rules.example/"]);
  assert.deepEqual(pages, ["https://rules.example/", "https://rules.example/default", "https://rules.example/extra"]);
  assert.equal(urls.filter(url => url.endsWith("/robots.txt")).length, 1);
  assert.ok(urls.includes("https://rules.example/hints.xml"));
  assert.ok(urls.includes("https://rules.example/sitemap.xml"));
  assert.ok(!urls.some(url => /private|sitemap_index|127\.0\.0\.1/.test(url)));
});

test("index keys and relative links follow the checked final URL, never a canonical tag", async () => {
  const { pages, urls } = await run("redirects", ["https://origin.example/old", "https://origin.example/bad"]);
  assert.deepEqual(pages, ["https://target.example/path/main", "https://target.example/path/more"]);
  assert.ok(urls.includes("https://target.example/robots.txt"));
  assert.ok(!urls.some(url => /wrong\.example|127\.0\.0\.1/.test(url)));
  const locked = await run("same-host", ["https://origin.example/old"], { crossHost: false });
  assert.deepEqual(locked.pages, []);
  assert.ok(!locked.urls.some(url => url.includes("target.example")));
});

test("every redirect host consumes the host budget before its first request", async () => {
  const { urls, pages } = await run("budget", ["https://origin.example/chain"], { maxHosts: 2 });
  assert.ok(urls.includes("https://mirror.example/old"));
  assert.ok(!urls.some(url => url.includes("target.example")));
  assert.deepEqual(pages, []);
});

test("a pending shared robots request is aborted with the explicit proxy", async () => {
  const count = held.length;
  assert.ok(crawler.startCrawl("robots-pending", ["https://slow-robots.example/"]).ok);
  await waitFor(() => held.length > count);
  crawler.setCrawlProxyRequired(true);
  await waitFor(() => !crawler.getCrawlStatus("robots-pending").running);
  assert.ok(held.at(-1).destroyed);
  assert.deepEqual(crawler.getIndex("robots-pending").pages, {});
  crawler.setCrawlProxyRequired(false);
});

test("switching to explicit proxy cancels active and pending work and blocks new requests", async () => {
  assert.equal(typeof crawler.setCrawlProxyRequired, "function");
  const previous = held.length;
  const seeds = Array.from({ length: 20 }, (_, i) => "https://held.example/page-" + i);
  assert.ok(crawler.startCrawl("ongoing", seeds).ok);
  await waitFor(() => held.length > previous);
  assert.ok(crawler.getCrawlStatus("ongoing").queued > 0);
  const count = requests.length;
  crawler.setCrawlProxyRequired(true);
  assert.deepEqual(crawler.startCrawl("ongoing", seeds), { ok: false, error: "crawl_proxy_unverified" });
  await waitFor(() => !crawler.getCrawlStatus("ongoing").running);
  assert.equal(crawler.getCrawlStatus("ongoing").queued, 0);
  assert.equal(crawler.getCrawlStatus("ongoing").proxyPaused, true);
  assert.ok(held.every(req => req.destroyed));
  assert.equal(requests.length, count);
  assert.deepEqual(crawler.getIndex("ongoing").pages, {});
  crawler.setCrawlProxyRequired(false);
  assert.deepEqual((await run("restart", ["https://again.example/"])).pages, ["https://again.example/"]);
});
