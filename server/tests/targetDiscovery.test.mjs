import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import desktop from "../../electron/localServer.cjs";
import { configureStore, getManifest, upsertSite } from "../lib/store.mjs";
import { configureLlmStore } from "../lib/llmConfigStore.mjs";
import { runAssistDiscover, getAssistDiscoverStatus } from "../lib/assistDiscover.mjs";
import { clearRobotsCache } from "../lib/robots.mjs";

function scratch(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dongbean-discovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}
const target = { anchors: ["WebGL", "独立测试词"], excludeHosts: ["www.ignore.example."], source: "engage" };

test("embedded discovery is off by default even for authenticated requests",async t=>{
  const dataDir=scratch(t);
  desktop.setCrawlProxyRequired(true);
  t.after(()=>{desktop.stopLocalServer();desktop.setCrawlProxyRequired(false)});
  const info=await desktop.startLocalServer({execPath:process.execPath,dataDir,
    serverEntry:fileURLToPath(new URL("../server.mjs", import.meta.url))});
  assert.ok(info.ready);
  const response=await fetch(info.baseUrl+"/api/v1/browse/assist-discover",{
    method:"POST",headers:{Authorization:"Bearer "+info.apiKey},body:JSON.stringify({theme:"dev",target})
  });
  assert.equal((await response.json()).reason,"realtime_disabled");
});

test("embedded discovery needs the live process key in a header and rejects malformed private targets", async t => {
  const dataDir = scratch(t);
  desktop.setCrawlProxyRequired(true); // Never perform an external lookup in this test.
  const info = await desktop.startLocalServer({ realtimeCrawl: true,
    execPath: process.execPath, dataDir,
    serverEntry: fileURLToPath(new URL("../server.mjs", import.meta.url))
  });
  t.after(() => { desktop.stopLocalServer(); desktop.setCrawlProxyRequired(false); });
  assert.ok(info.ready);
  async function send(body, auth = true) {
    const response = await fetch(info.baseUrl + "/api/v1/browse/assist-discover", {
      method: "POST", body: JSON.stringify(body), redirect: "error",
      headers: auth ? { Authorization: "Bearer " + info.apiKey } : {}
    });
    return [response.status, (await response.json()).error];
  }
  const input = { theme: "dev", target };
  assert.deepEqual(await send(input, false), [401, "unauthorized"]);
  assert.deepEqual(await send({ ...input, key: info.apiKey }, false), [403, "local_target_required"]);
  assert.equal((await send(input))[1], "crawl_proxy_unverified");
  assert.equal((await send({ ...input, arbitrary: "a".repeat(8400) }))[0], 413);
});

test("local target validation rejects invalid data before any discovery traffic", async t => {
  const calls = t.mock.method(https, "get", () => { throw Error("unexpected traffic"); });
  for (const bad of [null, [], {}, { ...target, anchors: ["https://secret.example"] },
      { ...target, anchors: ["some text"] }, { ...target, anchors: Array(7).fill("word") },
      { ...target, excludeHosts: ["a..example"] }, { ...target, excludeHosts: Array(65).fill("a.example") },
      { ...target, source: "untrusted" }, { ...target, title: "private" }]) {
    assert.equal((await runAssistDiscover({ theme: "dev", target: bad })).error, "invalid_target");
  }
  assert.equal((await runAssistDiscover({ queries: ["test"], target })).error, "invalid_target");
  assert.equal(calls.mock.calls.length, 0);
});

const article = topic => "<html><head><title>" + topic + " 编程 开源 开发文档 算法</title></head><body><main>" +
  "开源社区代码开发文档，框架和算法的实践，前端后端编程及开源技术社区。".repeat(14) + "</main></body></html>";
const portal = "<html><body>" + ["Postgres", "WebGL", ...Array.from({ length: 12 }, (_, i) => "Topic" + i)]
  .map((name, i) => i === 2 ? '<a href="https://hop.example/">WebGL</a>'
    : '<a href="https://tool' + i + '.example/">' + name + ' 开发手册</a>').join("") + "</body></html>";

test("public queries stay fixed, private matches change order and exclusions apply to seeds, hops, cache and results", async t => {
  const dataDir = scratch(t);
  configureStore({ dataDir });
  configureLlmStore({ dataDir });
  t.after(clearRobotsCache);
  upsertSite({ title: "开发导航", href: "https://hub.example/", themeId: "dev" });
  upsertSite({ title: "排除站", href: "https://ignore.example/", themeId: "dev" });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const requests = [];
  const model = t.mock.method(globalThis, "fetch", () => { throw Error("no model calls"); });
  t.mock.method(https, "get", (href, opts, callback) => {
    requests.push(href);
    const {hostname, pathname} = new URL(href);
    const headers = { "content-type": pathname === "/robots.txt" ? "text/plain" : "text/html" };
    let body = "", statusCode = 200;
    if (pathname === "/robots.txt") {
      body = hostname === "www.baidu.com" ? "User-agent: *\nDisallow: /" : "";
    } else if (hostname === "cn.bing.com") {
      body = ["ignore.example", "sub.ignore.example", "hop.example", "login-test.example"]
        .map(host => '<h2><a href="https://' + host + '/">public developer</a></h2>').join("");
    } else if (hostname === "hub.example") body = portal;
    else if (hostname === "hop.example") {
      statusCode = 302;
      headers.location = "https://sub.ignore.example/";
    } else if (hostname === "login-test.example") {
      body = "<title>Access denied</title>Sign in to continue";
    } else if (hostname === "tool1.example" && pathname === "/") {
      body = '<html><head><title>编程 开发</title></head><body><a href="/play">立即体验</a><button>开始使用</button></body></html>';
    } else if (hostname === "tool1.example" && pathname === "/play") body = article("WebGL");
    else if (hostname === "tool0.example") body = article("Postgres");
    else body = article("Other");
    const stream = Readable.from([Buffer.from(body)]);
    Object.assign(stream, { headers, statusCode });
    queueMicrotask(() => callback(stream));
    return new EventEmitter();
  });
  const db = { ...target, anchors: ["Postgres"] };
  const first = runAssistDiscover({ theme: "dev", target });
  const other = await runAssistDiscover({ theme: "dev", target: db });
  assert.equal(other.pending, true);
  const a = await first;
  assert.equal(a.sites[0]?.href, "https://tool1.example/play", JSON.stringify(a));
  assert.equal(a.directEntries, 1);
  assert.equal(a.sites[0].directEntry, true);
  assert.equal(getManifest().totalSites, 2, "keep personalized outputs out of the shared persistent feed");
  assert.ok(requests.includes("https://hop.example/"));
  const count = requests.length;
  assert.equal((await runAssistDiscover({ theme: "dev", target })).cached, true);
  assert.equal(requests.length, count);
  assert.equal((await runAssistDiscover({ theme: "dev" })).error, "cooldown");
  now += 90_000;
  const b = await runAssistDiscover({ theme: "dev", target: db });
  assert.equal(b.sites[0]?.href, "https://tool0.example/");
  assert.deepEqual(a.queries, b.queries);
  now += 90_000;
  const next = requests.length;
  const c = await runAssistDiscover({ theme: "dev", target: {
    ...target, excludeHosts: ["ignore.example", "tool1.example"]
  }});
  assert.equal(c.ok, true);
  assert.equal(c.cached, undefined);
  assert.ok(c.sites.every(s => !s.href.includes("tool1.example")));
  assert.ok(!requests.slice(next).some(url => url.includes("tool1.example")));
  assert.ok(!requests.some(url => /ignore\.example|独立测试词|WebGL|Postgres/i.test(decodeURIComponent(url))));
  assert.doesNotMatch(JSON.stringify([a, b, c, getAssistDiscoverStatus()]), /独立测试词|ignore\.example/);
  assert.equal(model.mock.calls.length, 0);
});

test("rank by visible search labels before the six-host limit and upgrade an existing pool homepage", async t => {
  const dataDir = scratch(t);
  configureStore({ dataDir });
  configureLlmStore({ dataDir });
  t.after(clearRobotsCache);
  // Previous cases may have advanced the discovery clock.
  let now = Date.now() + 3_600_000;
  t.mock.method(Date, "now", () => now);
  upsertSite({ title: "在线工具", href: "https://known.example/", themeId: "dev" });
  const requests = [];
  const serp = Array.from({length: 12}, (_, index) =>
    '<h2><a href="https://z' + index + '.example/"><b>' +
    (index === 11 ? 'WebGL' : 'Postgres') + '</b> toolkit</a></h2>').join("");
  t.mock.method(https, "get", (href, opts, callback) => {
    requests.push(href);
    const { hostname, pathname } = new URL(href);
    let body = "";
    if (pathname !== "/robots.txt") {
      if (hostname === "cn.bing.com" || hostname === "www.baidu.com") body = serp;
      else if (hostname === "known.example" && pathname === "/") {
        body = '<main><a href="/demo">View demo</a><button>Launch</button></main>';
      } else body = article(hostname === "z11.example" || hostname === "known.example" ? "WebGL" : "Postgres");
    }
    const stream = Readable.from([Buffer.from(body)]);
    Object.assign(stream, { headers: { "content-type": pathname === "/robots.txt" ? "text/plain" : "text/html" }, statusCode: 200 });
    queueMicrotask(() => callback(stream));
    return new EventEmitter();
  });
  const result = await runAssistDiscover({ theme: "dev", target });
  const links = result.sites.map(s => s.href);
  assert.ok(links.includes("https://known.example/demo"), "known deep entry absent: " + links);
  assert.ok(links.includes("https://z11.example/"), "late matching caption missed: " + links);
  assert.equal(requests.filter(h => h === "https://known.example/").length, 1);
  assert.ok(result.probed <= 6 && result.deepProbes <= 4);
  assert.equal(getManifest().totalSites, 1);
});

test("the actual embedded HTTP route uses targets locally and returns only screened public metadata", { timeout: 16000 }, async t => {
  const dir = scratch(t);
  const serverEntry = path.join(dir, "mock-network.mjs");
  // Keep the real server, process credentials, URL filters, robots and queue.
  // Only the last HTTP transport is a fixture, so no user or public website is contacted.
  writeFileSync(serverEntry, `
    import https from "node:https";
    import { EventEmitter } from "node:events";
    import { Readable } from "node:stream";
    https.get = (href, options, callback) => {
      const { hostname, pathname } = new URL(href);
      if (/privateword|excluded\\.example/i.test(decodeURIComponent(href))) process.exit(77);
      let html = "";
      if (pathname !== "/robots.txt") {
        if (hostname === "cn.bing.com") html =
          '<h2><a href="https://excluded.example/">WebGL</a></h2>' +
          '<h2><a href="https://public.example/">WebGL</a></h2>';
        if (hostname === "public.example") html = pathname === "/" ?
          '<html><body><a href="/demo">View demo</a><button>Launch</button></body></html>' : ${JSON.stringify(article("WebGL"))};
      }
      const stream = Readable.from([Buffer.from(html)]);
      Object.assign(stream, { statusCode: 200, headers: { "content-type": pathname === "/robots.txt" ? "text/plain" : "text/html" } });
      queueMicrotask(() => callback(stream));
      return new EventEmitter();
    };
    await import(${JSON.stringify(new URL("../server.mjs", import.meta.url).href)});
  `);
  desktop.setCrawlProxyRequired(false);
  const info = await desktop.startLocalServer({ realtimeCrawl: true, execPath: process.execPath, dataDir: dir, serverEntry });
  try {
    assert.ok(info.ready);
    const response = await fetch(info.baseUrl + "/api/v1/browse/assist-discover", {
      method: "POST", headers: { Authorization: "Bearer " + info.apiKey }, redirect: "error",
      body: JSON.stringify({ theme: "dev", target: {
        source: "like", anchors: ["webgl", "privateword"], excludeHosts: ["excluded.example"]
      } })
    });
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(payload.sites.map(s => s.href), ["https://public.example/demo"]);
    assert.equal(payload.sites[0].directEntry, true);
    assert.doesNotMatch(JSON.stringify(payload), /privateword|excluded\.example|bodyText|anchors/);
    const feed = await (await fetch(info.baseUrl + "/api/v1/browse/sites", {
      headers: {Authorization: "Bearer " + info.apiKey}, redirect: "error"
    })).json();
    assert.equal(feed.sites.length, 0);
  } finally {
    desktop.stopLocalServer();
  }
});

test("public iframe rejection cannot suppress the same desktop result or publish it to the pool", async t => {
  const dataDir = scratch(t);
  configureStore({ dataDir });
  configureLlmStore({ dataDir });
  t.after(clearRobotsCache);
  let now = Date.now() + 7_200_000;
  t.mock.method(Date, "now", () => now);
  const requests = [];
  t.mock.method(https, "get", (href, opts, callback) => {
    const { hostname, pathname } = new URL(href);
    requests.push(href);
    now += 2100;
    const rules = pathname === "/robots.txt";
    const headers = { "content-type": rules ? "text/plain" : "text/html" };
    let body = "";
    if (!rules && hostname === "cn.bing.com") {
      body = '<h2><a href="https://frame-policy.example/">WebGL</a></h2>';
    } else if (!rules && hostname === "frame-policy.example") {
      body = article("WebGL");
      headers["x-frame-options"] = "DENY";
    }
    const stream = Readable.from([Buffer.from(body)]);
    Object.assign(stream, { headers, statusCode: 200 });
    queueMicrotask(() => callback(stream));
    return new EventEmitter();
  });
  const browser = await runAssistDiscover({ theme: "dev" });
  assert.equal(browser.skippedLowQuality, 1);
  assert.deepEqual(browser.sites, []);
  now += 10_000;
  const guest = await runAssistDiscover({ theme: "dev", target });
  assert.deepEqual(guest.sites.map(s => s.href), ["https://frame-policy.example/"]);
  assert.equal(requests.filter(href => href === "https://frame-policy.example/").length, 2);
  assert.equal(getManifest().totalSites, 0);
});

test("a pool write failure stops the sibling probe before releasing the job lock", async t => {
  const dataDir = scratch(t);
  configureStore({ dataDir });
  configureLlmStore({ dataDir });
  t.after(clearRobotsCache);
  let now = Date.now() + 10_800_000;
  t.mock.method(Date, "now", () => now);
  const fs = (await import("node:fs")).default;
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => {
    if (to === path.join(dataDir, "browse-pool.json")) throw Error("simulated store failure");
    return rename(from, to);
  });
  let started = 0, stopped = 0;
  t.mock.method(https, "get", (href, opts, callback) => {
    const { hostname, pathname } = new URL(href);
    now += 2100;
    const rules = pathname === "/robots.txt";
    const req = new EventEmitter();
    if (!rules && hostname === "www.baidu.com") {
      started++;
      opts.signal.addEventListener("abort", () => {
        stopped++;
        req.emit("error", opts.signal.reason);
      }, { once: true });
      return req;
    }
    const body = rules ? "" : hostname === "cn.bing.com" ?
      '<h2><a href="https://write.example/">WebGL</a></h2>' : article("WebGL");
    const stream = Readable.from([Buffer.from(body)]);
    Object.assign(stream, { headers: { "content-type": rules ? "text/plain" : "text/html" }, statusCode: 200 });
    queueMicrotask(() => callback(stream));
    return req;
  });
  const result = await runAssistDiscover({ theme: "dev" });
  assert.equal(result.error, "assist_discover_failed");
  assert.equal(started, 1);
  assert.equal(stopped, 1);
  assert.equal(getAssistDiscoverStatus().running, false);
});

test("desktop handshake retries keep the selected tool and share the four child probes", { timeout: 5000 }, async t => {
  const dataDir = scratch(t);
  configureStore({ dataDir });
  configureLlmStore({ dataDir });
  clearRobotsCache();
  t.after(clearRobotsCache);
  let now = Math.max(Date.now(), getAssistDiscoverStatus().startedAt + 60_000);
  t.mock.method(Date, "now", () => now);

  const serp = Array.from({ length: 6 }, (_, i) =>
    '<h2><a href="https://retry' + i + '.example/">WebGL tools</a></h2>').join("");
  const landing = '<main><a href="/editor">WebGL editor</a>' +
    '<a href="/examples">Examples</a><a href="/demo">Demo</a></main>';
  const children = [];
  t.mock.method(https, "get", (href, opts, receive) => {
    const { hostname, pathname } = new URL(href);
    const req = new EventEmitter();
    now += 2100;
    const rules = pathname === "/robots.txt";
    let body;
    if (rules) body = "User-agent: *\nAllow: /";
    else if (hostname === "cn.bing.com" || hostname === "www.baidu.com") body = serp;
    else if (pathname === "/") body = landing;
    else {
      const first = !children.includes(href);
      children.push(href);
      if (first) {
        // Fail only the first connection for each address, before any response.
        queueMicrotask(() => {
          const socket = Object.assign(new EventEmitter(), { encrypted: true });
          req.emit("socket", socket);
          socket.emit("connect");
          req.emit("error", Object.assign(Error("interrupted"), { code: "ECONNRESET" }));
          req.emit("close");
        });
        return req;
      }
      body = article("WebGL");
    }
    const response = Readable.from([Buffer.from(body)]);
    Object.assign(response, { statusCode: 200, headers: { "content-type": rules ? "text/plain" : "text/html" } });
    queueMicrotask(() => receive(response));
    return req;
  });

  const result = await runAssistDiscover({ theme: "dev", target: { ...target, source: "favorite" } });
  assert.equal(result.ok, true);
  assert.equal(result.probed, 6);
  assert.equal(result.deepProbes, 4);
  assert.equal(children.length, 4);
  assert.ok(children.every(href => new URL(href).pathname === "/editor"), "never try a fallback after a reset");
  const retried = children.filter((href, i) => children.indexOf(href) !== i);
  assert.ok(retried.length > 0);
  assert.equal(new Set(retried).size, retried.length, "one retry per tool at most");
  assert.equal(result.directEntries, retried.length);
  assert.deepEqual(result.sites.filter(s => s.directEntry).map(s => s.href).sort(), retried.sort());
  assert.equal(getManifest().totalSites, 0);
});
