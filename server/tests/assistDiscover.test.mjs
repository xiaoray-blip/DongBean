// No HTTP server or live traffic. All storage and network responses are isolated.
import { test } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import https from "node:https";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { crawlLookup } from "../lib/crawlLookup.mjs";
import { isPrivateOrLocalHost } from "../lib/cn-filter.mjs";
import { configureStore, getManifest, listSites, upsertSite } from "../lib/store.mjs";
import { configureLlmStore } from "../lib/llmConfigStore.mjs";
import { getAssistDiscoverStatus, runAssistDiscover } from "../lib/assistDiscover.mjs";
import { checkRobotsForUrl, clearRobotsCache } from "../lib/robots.mjs";
import { screenDiscoveryPage } from "../lib/localSiteModel.mjs";

test("only public HTTPS domains and public DNS answers are eligible", async t => {
  for (const href of [
    "http://plain.example/", "https://localhost./", "https://10.0.0.1/",
    "https://[::1]/", "https://a.example:8443/", "https://user@a.example/", "https://app.local/"
  ]) assert.equal(isPrivateOrLocalHost(href), true, href);
  let answers;
  t.mock.method(dns, "lookup", (_, opts, done) => {
    assert.equal(opts.all, true);
    done(null, answers);
  });
  const resolve = () => new Promise((ok, fail) =>
    crawlLookup("demo.example", { all: true }, (err, value) => err ? fail(err) : ok(value)));
  for (const address of ["10.1.1.1", "127.0.0.1", "169.254.1.2", "fc00::1", "::ffff:127.0.0.1"]) {
    answers = [{ address: "8.8.8.8", family: 4 }, { address, family: address.includes(":") ? 6 : 4 }];
    await assert.rejects(resolve(), /non-public/);
  }
  answers = [{ address: "8.8.8.8", family: 4 }];
  assert.deepEqual(await resolve(), answers);
});

const title = "编程 开发 开源 算法 开发文档";
const article = "开源社区分享代码开发文档，框架和算法的实践，前端后端开发及开源技术社区。".repeat(12);
const html = "<title>" + title + "</title><main>" + article + "</main>";

test("rank by relevance, quality and latency without treating the requested theme as evidence", () => {
  const page = { title, host: "docs.example", bodyText: article, loadMs: 500 };
  const strong = screenDiscoveryPage(page, "dev", 0.5);
  assert.equal(strong.themeId, "dev");
  assert.ok(strong.score > screenDiscoveryPage({ ...page, loadMs: 4800 }, "dev", 0.5).score);
  assert.equal(screenDiscoveryPage(page, "dance", 0.5), null);
  assert.equal(screenDiscoveryPage({ ...page, frameRestricted: true }, "dev", 0.5), null);
  assert.equal(screenDiscoveryPage({ ...page, bodyText: title }, "dev", 0.5), null);
  assert.equal(screenDiscoveryPage({ ...page, title: "Access denied" }, "dev", 0.5), null);
  assert.equal(screenDiscoveryPage(page, "dev", 0.99), null);
});

test("coalesce public theme jobs, respect robots and cache failures without exposing private queries", async t => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "dongni-discovery-"));
  t.after(() => {
    clearRobotsCache();
    rmSync(dataDir, { recursive: true, force: true });
  });
  configureStore({ dataDir });
  configureLlmStore({ dataDir });
  const oldPolicy = process.env.BROWSE_RESPECT_ROBOTS;
  process.env.BROWSE_RESPECT_ROBOTS = "0";
  t.after(() => {
    if (oldPolicy === undefined) delete process.env.BROWSE_RESPECT_ROBOTS;
    else process.env.BROWSE_RESPECT_ROBOTS = oldPolicy;
  });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const requests = [];
  const model = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected model request"); });
  t.mock.method(https, "get", (href, options, callback) => {
    assert.equal(options.lookup, crawlLookup);
    const { pathname, hostname } = new URL(href);
    requests.push(href);
    let statusCode = 200;
    const headers = { "content-type": pathname === "/robots.txt" ? "text/plain" : "text/html" };
    let body = html;
    if (pathname === "/robots.txt") {
      body = ["www.baidu.com", "restricted.example"].includes(hostname) ? "User-agent: *\nDisallow: /" : "";
      if (hostname === "offline.example") statusCode = 503;
    } else if (hostname === "cn.bing.com") {
      body = [
        "docs.example/?utm_source=fixture", "www.docs.example/article", "restricted.example/",
        "seed.example/", "bad.example/", "blocked.example/", "localhost/",
        "10.0.0.1/", "secret.example/?token=private", "redirect.example/"
      ].map(item => '<h2><a href="https://' + item + '">Result</a></h2>').join("");
    } else if (hostname === "seed.example") {
      body += '<a href="https://extra.example/">Docs</a><link href="https://cdn.example/">';
    } else if (hostname === "redirect.example") {
      statusCode = 302;
      headers.location = "https://127.0.0.1/";
    } else if (hostname === "bad.example") {
      statusCode = 503;
    } else if (hostname === "blocked.example") {
      headers["x-frame-options"] = "DENY";
    }
    const response = Readable.from([Buffer.from(body)]);
    Object.assign(response, { statusCode, headers });
    queueMicrotask(() => callback(response));
    return new EventEmitter();
  });
  const robot = () => checkRobotsForUrl("https://offline.example/", { required: true });
  const results = await Promise.all([robot(), robot()]);
  assert.ok(results.every(r => !r.allowed));
  assert.equal((await robot()).allowed, false);
  assert.equal(requests.length, 1, "cache robot failures and share in-flight lookups");

  upsertSite({ href: "https://seed.example/", title: "Seed", themeId: "dev" });
  upsertSite({ href: "https://music.example/", title: "Music", themeId: "music" });
  assert.equal((await runAssistDiscover({ theme: "__proto__" })).error, "invalid_theme");
  assert.equal((await runAssistDiscover({ theme: "private query" })).error, "invalid_theme");
  const first = new AbortController();
  const one = runAssistDiscover({ theme: "dev", queries: ["private query"], signal: first.signal });
  const two = runAssistDiscover({ theme: "dev" });
  assert.equal((await runAssistDiscover({ theme: "music" })).pending, true);
  first.abort();
  assert.equal((await one).error, "cancelled");
  const result = await two;
  assert.equal(result.ok, true);
  assert.equal(result.added, 2);
  assert.deepEqual(result.sites.map(s => s.href).sort(), ["https://docs.example/", "https://extra.example/"]);
  assert.ok(result.sites.every(s => s.themeId === "dev" && s.qualityScore >= 0.5));
  assert.equal(getManifest().totalSites, 4);
  assert.equal(listSites(0, 2, "dev").totalSites, 3);
  assert.equal(listSites(2, 2, "dev").sites.length, 1);
  assert.equal(listSites(0, 2, "music").totalSites, 1);
  assert.equal(getAssistDiscoverStatus().running, false);
  assert.equal(model.mock.calls.length, 0);
  assert.ok(requests.every(url => !/localhost|127\.0\.0\.1|10\.0\.0\.1|private|secret\.example|cdn\.example/.test(url)));
  assert.equal(requests.filter(url => url === "https://docs.example/").length, 1);
  assert.equal(requests.filter(url => url === "https://restricted.example/").length, 0);
  assert.equal(requests.filter(url => url.includes("baidu.com/s")).length, 0);
  const before = requests.length;
  assert.equal((await runAssistDiscover({ theme: "dev" })).cached, true);
  assert.equal((await runAssistDiscover({ theme: "music" })).error, "cooldown");
  assert.equal(requests.length, before);
  now += 301_000;
  const refill = await runAssistDiscover({ theme: "dev" });
  assert.equal(refill.added, 0);
  assert.equal(requests.filter(url => url === "https://bad.example/").length, 1);
  assert.equal((await runAssistDiscover({ theme: "dev" })).cached, true);
  assert.equal(getManifest().totalSites, 4);
});

test("English programming headlines need independent code evidence, never a hostname or user hint", () => {
  const example = (title, text) => ({
    host: "neutral.example", title, bodyText: text.repeat(10), loadMs: 1200
  });
  const positives = [
    example("The Go Programming Language Playground", "Build code examples with our package documentation. "),
    example("TypeScript Playground for JavaScript", "Explore syntax and run a function in the code editor. "),
    example("A Rust playground", "Compile code with the compiler and see the program output. "),
    example("Python code editor", "Debug a function with real syntax examples. ")
  ];
  for (const page of positives) {
    assert.equal(screenDiscoveryPage(page, "dev", 0.5)?.themeId, "dev", page.title);
    assert.equal(screenDiscoveryPage(page, "dev", 0.5)?.score, screenDiscoveryPage({ ...page, hintTheme: "life" }, "dev", 0.5)?.score);
    assert.equal(screenDiscoveryPage(page, "life", 0.5), null);
    assert.equal(screenDiscoveryPage({ ...page, frameRestricted: true }, "dev", 0.5), null);
    assert.equal(screenDiscoveryPage({ ...page, title: "Access denied - " + page.title }, "dev", 0.5), null);
    assert.equal(screenDiscoveryPage(page, "dev", 0.99), null);
  }
  const noise = [
    example("Outdoor playground", "Play games with friends and learn the rules of the playground. "),
    example("Rust on the playground", "Simple ways to clean metal and protect your garden in the rain. "),
    example("Python gallery", "Learn to identify snakes and their natural habitat. "),
    example("TV programming", "Weekly series and movie schedule on the entertainment channel. "),
    example("Music editor", "Hear the new score and find the code on the package. "),
    example("City guide", "A local museum and gallery with an interactive map for visitors. ")
  ];
  for (const page of noise) {
    assert.equal(screenDiscoveryPage({ ...page, host: "programming-language.example", hintTheme: "dev" }, "dev", 0.5), null, page.title);
  }
});
