// node --test scripts/test-interest-client.mjs
// Every service request is intercepted. No real user storage, browser session or network.
import assert from "node:assert/strict";
import { after, beforeEach, afterEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
after(() => vite.close());
const load = name => vite.ssrLoadModule("/src/lib/" + name + ".ts");
const policy = await load("crawlClientPolicy");
const service = await load("browsePoolService");
const serverConfig = await load("serverConfig");
const crawler = await load("realtimeCrawler");
const { recommendThemeSite } = await load("themeSiteRecommend");
const { fetchAssistBrowseDiscover } = await load("assistBrowseDiscover");

const remote = "https://pool.example";
const local = "http://127.0.0.1:45454";
const localKey = "ab".repeat(32);
const embedded = { baseUrl: local, apiKey: localKey, port: 45454, ready: true };
const store = new Map();
const connection = Object.assign(new EventTarget(), { saveData: false });
const documentMock = Object.assign(new EventTarget(), { hidden: false });
const old = new Map();
for (const [name, value] of Object.entries({
  window: Object.assign(new EventTarget(), {
    location: { href: "file:///fixture/index.html" },
    playmateDesktop: {
      isDesktop: true, getServerConfig: async () => null,
      setServerConfig: async () => ({ ok: true }),
      getLocalServer: async () => embedded
    }
  }),
  navigator: { onLine: true, connection },
  document: documentMock,
  localStorage: {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key)
  }
})) {
  old.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, value });
}
after(() => {
  for (const [name, desc] of old) {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else delete globalThis[name];
  }
});
await serverConfig.initServerConfig();
assert.equal(service.browsePoolApiBase(), local);
const prefs = { ...crawler.defaultRealtimeCrawlerPrefs(), enabled: true, consentVersion: 1, revision: 1 };
const options = { serverMode: "remote", remoteBaseUrl: remote, adminKey: "public-api" };
const reply = sites => Response.json({ ok: true, sites });
const item = (host, theme = "dev") => ({
  id: host, title: "Course " + host, href: "https://" + host + "/", qualityScore: 0.88, loadMs: 370, themeId: theme
});
const calls = [];
let respond;
beforeEach(async (t) => {
  calls.length = 0;
  respond = () => reply([]);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return respond(url, init);
  });
  await serverConfig.setServerConfig(options);
  policy.setRealtimeCrawlerClientEnabled(true);
});
afterEach(() => {
  policy.setRealtimeCrawlerClientEnabled(false);
  crawler.setInterestCrawlPressure(false);
  crawler.resetInterestDiscovery();
  crawler.setInterestBlockedHosts([]);
  documentMock.hidden = false;
  connection.saveData = false;
  store.clear();
});

async function waitFor(condition) {
  for (let i = 0; i < 160; i++) {
    if (condition()) return;
    await delay(20);
  }
  assert.fail("Timed out " + JSON.stringify({ status: crawler.readInterestCrawlStatus(), urls: calls.map(x => x.url) }));
}

test("explicit off and privacy stop work; public service never receives a URL, title or user history", async () => {
  assert.ok(crawler.normalizeRealtimeCrawlerPrefs(prefs).enabled);
  assert.equal(crawler.normalizeRealtimeCrawlerPrefs({ enabled: false }).enabled, false);
  const metric = { ...item("private.example"), ok: true };
  const reports = async () => {
    await service.reportBrowseLoadMetric(metric);
    await service.reportDiscoveredBrowseSites([metric]);
  };
  await reports();
  assert.equal(calls.length, 0);
  await recommendThemeSite("dev", ["private.example"], "Private title");
  assert.deepEqual(JSON.parse(calls[0].init.body), { theme: "dev" });
  await serverConfig.setServerConfig({ serverMode: "local" });
  await reports();
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(1).every(c => c.url.startsWith(local + "/") && c.init.headers.Authorization === "Bearer " + localKey));
  const saved = [...store];
  policy.setRealtimeCrawlerClientEnabled(false);
  await reports();
  crawler.reactToSignal("music", "like", prefs);
  await fetchAssistBrowseDiscover("private", { primaryPhrase: "developer tools" });
  assert.equal(calls.length, 3);
  assert.deepEqual([...store], saved);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
});

test("queued topics coalesce, yield to pressure and publish only eligible same-theme sites", async () => {
  const events = [];
  const unsubscribe = crawler.subscribeInterestCandidates(() => events.push(crawler.readInterestCrawlStatus()));
  try {
    crawler.setInterestCrawlPressure(true);
    for (let i = 0; i < 8; i++) crawler.reactToSignal("dev", "favorite", prefs, ["private.example"], "secret");
    crawler.reactToSignal("music", "like", prefs);
    crawler.reactToSignal("music", "dislike", prefs);
    assert.equal(crawler.readInterestCrawlStatus().pending, 1);
    assert.equal(crawler.readInterestCrawlStatus().paused, true);
    assert.equal(calls.length, 0);
    respond = (_url, init) => init.method === "POST"
      ? reply([item("fresh.example"), item("good.example")])
      : reply([item("good.example"), item("music.example", "music"), item("127.0.0.1"),
          { ...item("low.example"), qualityScore: 0.1 }, { ...item("slow.example"), loadMs: 18000 },
          { ...item("bad.example"), href: "http://bad.example/" }]);
    connection.saveData = true;
    crawler.setInterestCrawlPressure(false);
    await delay(900);
    assert.equal(calls.length, 0);
    documentMock.hidden = true;
    connection.saveData = false;
    connection.dispatchEvent(new Event("change"));
    assert.equal(calls.length, 0);
    documentMock.hidden = false;
    documentMock.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => calls.length === 2 && !crawler.readInterestCrawlStatus().running);
    const sites = crawler.readInterestCandidates();
    assert.equal(sites, crawler.readInterestCandidates());
    assert.deepEqual(sites.map(x => x.href), ["https://fresh.example/", "https://good.example/"]);
    assert.equal(sites[0].performance.lastLoadMs, 370);
    assert.equal(calls[0].url, remote + "/api/v1/browse/sites?theme=dev&limit=24");
    assert.equal(calls[0].init.headers, undefined);
    assert.equal(calls[1].url, remote + "/api/v1/browse/assist-discover");
    assert.deepEqual(JSON.parse(calls[1].init.body), { theme: "dev" });
    assert.equal(calls[1].init.headers.Authorization, "Bearer public-api");
    assert.ok(events.some(s => s.running) && events.at(-1).candidates === 2);
    crawler.reactToSignal("dev", "like", prefs);
    assert.equal(crawler.readInterestCrawlStatus().pending, 0, "cooldown must suppress the same theme");
    crawler.resetInterestDiscovery();
    assert.deepEqual(crawler.readInterestCandidates(), []);
    assert.deepEqual(crawler.peekCrawlerBudgets(), {});
  } finally {
    unsubscribe();
  }
});

function queueClock(t) {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  return ms => {
    now += ms;
    connection.dispatchEvent(new Event("change"));
  };
}

test("deep reads outrank ambient work, coalesce per theme and keep host exclusions on device", async t => {
  const advance = queueClock(t);
  connection.saveData = true;
  respond = (_url, init) => init.method === "POST"
    ? reply([item("private.example"), item("fresh.example")])
    : reply([item("other.example"), item("pool.example")]);
  crawler.reactToSignal("dev", "engage", prefs, ["www.Private.example"]);
  crawler.reactToSignal("dev", "engage", prefs, ["other.example"]);
  advance(1);
  crawler.kickThemeCrawl("music", prefs, "ambient");
  advance(900);
  assert.equal(crawler.readInterestCrawlStatus().pending, 2);
  assert.equal(calls.length, 0);
  assert.deepEqual(crawler.peekCrawlerBudgets(), {});
  connection.saveData = false;
  advance(0);
  await waitFor(() => calls.length === 2 && !crawler.readInterestCrawlStatus().running);
  assert.equal(calls[0].url, remote + "/api/v1/browse/sites?theme=dev&limit=24");
  assert.equal(calls[0].init.body, undefined);
  assert.equal(calls[1].url, remote + "/api/v1/browse/assist-discover");
  assert.deepEqual(JSON.parse(calls[1].init.body), { theme: "dev" });
  assert.deepEqual(crawler.readInterestCandidates().map(x => x.href), ["https://fresh.example/", "https://pool.example/"]);
  const budget = crawler.peekCrawlerBudgets().dev;
  assert.ok(budget > 1 && budget < 1.3);
  crawler.reactToSignal("music", "engage", prefs);
  advance(8000);
  await waitFor(() => calls.length === 4 && !crawler.readInterestCrawlStatus().running);
  assert.deepEqual(JSON.parse(calls[3].init.body), { theme: "music" });
  assert.equal(crawler.peekCrawlerBudgets().music, budget);
  advance(592000 - 1);
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
  assert.equal(crawler.peekCrawlerBudgets().dev, budget);
  advance(1);
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
  crawler.reactToSignal("dev", "dislike", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
});

test("deep reads honor privacy, explicit feedback and session boundaries", async t => {
  const advance = queueClock(t);
  crawler.reactToSignal("dev", "engage", { ...prefs, enabled: false });
  policy.setRealtimeCrawlerClientEnabled(false);
  crawler.reactToSignal("dev", "engage", prefs);
  policy.setRealtimeCrawlerClientEnabled(true);
  crawler.reactToSignal("private search", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
  assert.deepEqual(crawler.peekCrawlerBudgets(), {});
  respond = () => reply([item("good.example")]);
  crawler.reactToSignal("dev", "favorite", prefs);
  crawler.reactToSignal("dev", "engage", prefs);
  advance(800);
  await waitFor(() => calls.length === 2 && !crawler.readInterestCrawlStatus().running);
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
  assert.equal(crawler.peekCrawlerBudgets().dev, 1.4);
  advance(prefs.perThemeCooldownMs);
  crawler.reactToSignal("dev", "engage", prefs);
  advance(800);
  await waitFor(() => calls.length === 4 && !crawler.readInterestCrawlStatus().running);
  const budget = crawler.peekCrawlerBudgets().dev;
  assert.ok(budget > 1.4);
  advance(prefs.perThemeCooldownMs);
  crawler.reactToSignal("dev", "like", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
  assert.equal(crawler.peekCrawlerBudgets().dev, budget + 0.6);
  policy.setRealtimeCrawlerClientEnabled(false);
  policy.setRealtimeCrawlerClientEnabled(true);
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
});

test("failed, suppressed or expired deep reads do not spend a ten-minute cooldown or budget", async t => {
  const advance = queueClock(t);
  respond = (_url, init) => init.method === "POST"
    ? new Response("", { status: 429 }) : reply([item("pool.example")]);
  crawler.reactToSignal("dev", "engage", prefs);
  advance(800);
  await waitFor(() => calls.length === 2 && !crawler.readInterestCrawlStatus().running);
  assert.deepEqual(crawler.peekCrawlerBudgets(), {});
  advance(prefs.perThemeCooldownMs);
  crawler.setInterestCrawlPressure(true);
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
  advance(300001);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
  crawler.reactToSignal("dev", "block", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
  assert.ok(crawler.peekCrawlerBudgets().dev < 0.21);
});

test("an aborted discovery reply cannot reward a deep read, even after an immediate retry", async t => {
  const advance = queueClock(t);
  let release;
  respond = (_url, init) => init.method === "POST"
    ? new Promise(resolve => { release = resolve; }) : reply([item("pool.example")]);
  crawler.reactToSignal("dev", "engage", prefs);
  advance(800);
  await waitFor(() => calls.length === 2);
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
  crawler.setInterestCrawlPressure(true);
  assert.equal(calls[1].init.signal.aborted, true);
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
  release(reply([item("stale.example")]));
  await delay(20);
  assert.deepEqual(crawler.peekCrawlerBudgets(), {});
  assert.ok(!crawler.readInterestCandidates().some(x => x.href.includes("stale")));
  respond = () => reply([item("good.example")]);
  advance(8000);
  crawler.setInterestCrawlPressure(false);
  await waitFor(() => calls.length === 4 && !crawler.readInterestCrawlStatus().running);
  assert.ok(crawler.peekCrawlerBudgets().dev > 1);
  crawler.resetInterestDiscovery();
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
});

test("an anonymous pool coalesces successful public reads and never posts excluded hosts", async t => {
  const advance = queueClock(t);
  await serverConfig.setServerConfig({ ...options, adminKey: "" });
  respond = () => reply([item("private.example"), item("good.example")]);
  crawler.reactToSignal("dev", "engage", prefs, ["private.example"]);
  advance(800);
  await waitFor(() => calls.length === 1 && !crawler.readInterestCrawlStatus().running);
  assert.equal(calls[0].url, remote + "/api/v1/browse/sites?theme=dev&limit=24");
  assert.ok(!calls[0].init.body && !calls[0].init.headers);
  assert.deepEqual(crawler.readInterestCandidates().map(x => x.href), ["https://good.example/"]);
  advance(prefs.perThemeCooldownMs);
  crawler.reactToSignal("dev", "engage", prefs);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
});

test("built-in service uses its own runtime key and keeps public results when discovery fails", async () => {
  await serverConfig.setServerConfig({ serverMode: "local" });
  respond = (_url, init) => init.method === "POST"
    ? new Response("", { status: 429 }) : reply([item("pool.example")]);
  crawler.reactToSignal("dev", "like", prefs);
  crawler.reactToSignal("music", "favorite", prefs);
  // Newer jobs may run first. Suppress the unwanted theme before dispatch.
  crawler.reactToSignal("music", "block", prefs);
  await waitFor(() => calls.length === 2 && !crawler.readInterestCrawlStatus().running);
  assert.ok(calls.every(c => c.url.startsWith(local + "/")));
  assert.equal(calls[0].init.headers.Authorization, "Bearer " + localKey);
  assert.equal(calls[0].init.body, undefined);
  assert.equal(calls[1].init.headers.Authorization, "Bearer " + localKey);
  assert.equal(crawler.readInterestCandidates()[0].href, "https://pool.example/");
  crawler.reactToSignal("news", "favorite", prefs);
  await delay(900);
  assert.equal(calls.length, 2, "global cooldown must queue different subjects");
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
  policy.setRealtimeCrawlerClientEnabled(false);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
  assert.deepEqual(crawler.readInterestCandidates(), []);
});

test("anonymous remote pool falls back to the built-in public pool without sharing either API key", async () => {
  await serverConfig.setServerConfig({ ...options, adminKey: "" });
  respond = url => url.startsWith(remote) ? new Response("", { status: 503 }) : reply([item("fallback.example")]);
  const results = [];
  await service.requestInterestSites("dev", new AbortController().signal, rows => results.push(...rows));
  assert.equal(results[0].href, "https://fallback.example/");
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => !c.init.body && c.init.redirect === "error"));
  assert.ok(calls[0].url.startsWith(remote + "/"));
  assert.equal(calls[0].init.headers, undefined);
  assert.ok(calls[1].url.startsWith(local + "/"));
  assert.equal(calls[1].init.headers.Authorization, "Bearer " + localKey);
  await service.requestInterestSites("secret phrase", new AbortController().signal, () => {});
  assert.equal(calls.length, 2);
});

test("pressure cancels an active request; disabling discards the queue and ignores stale replies", async () => {
  let release;
  respond = () => new Promise(resolve => { release = resolve; });
  crawler.reactToSignal("dev", "like", prefs);
  await waitFor(() => calls.length === 1);
  crawler.setInterestCrawlPressure(true);
  assert.equal(calls[0].init.signal.aborted, true);
  assert.equal(crawler.readInterestCrawlStatus().pending, 1);
  for (const topic of ["music", "news", "tool", "game", "ai", "read", "video"]) {
    crawler.reactToSignal(topic, "favorite", prefs);
  }
  assert.equal(crawler.readInterestCrawlStatus().pending, 5);
  policy.setRealtimeCrawlerClientEnabled(false);
  release(reply([item("stale.example")]));
  await delay(25);
  assert.deepEqual(crawler.readInterestCandidates(), []);
  assert.equal(crawler.readInterestCrawlStatus().pending, 0);
  assert.equal(calls.length, 1);
});

test("embedded discovery merges exclusions, uses the latest explicit anchors and prefers verified deep links", async t => {
  const advance = queueClock(t);
  await serverConfig.setServerConfig({ serverMode: "local" });
  respond = (_url, init) => init.method === "POST"
    ? reply([item("WWW.blocked.example."), item("b.excluded.example"), { ...item("docs.example"), href: "https://docs.example/play", directEntry: true }])
    : reply([item("docs.example"), item("private.example")]);
  crawler.reactToSignal("dev", "engage", prefs, ["  WWW.Private.Example. "], ["old"]);
  crawler.reactToSignal("dev", "like", prefs, ["private.example", "blocked.example"], ["old"]);
  crawler.reactToSignal("dev", "favorite", prefs, ["excluded.example", "https://private.example?q=secret", "10.0.0.7", "host.lan"],
    ["编译器", "rust", "rust", "https://private.example/", "private phrase", "mail@domain.com", "a".repeat(33), "c++", "llvm", "wasm", "vector", "over"]);
  advance(800);
  await waitFor(() => calls.length >= 2 && !crawler.readInterestCrawlStatus().running);
  assert.equal(calls.length, 2);
  const { url, init } = calls[1];
  assert.equal(url, local + "/api/v1/browse/assist-discover");
  assert.deepEqual(JSON.parse(init.body), { theme: "dev", target: {
    anchors: ["编译器", "rust", "c++", "llvm", "wasm", "vector"],
    excludeHosts: ["private.example", "blocked.example", "excluded.example"], source: "favorite"
  } });
  assert.equal(init.headers.Authorization, "Bearer " + localKey);
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.deepEqual(crawler.readInterestCandidates().map(s => s.href), ["https://docs.example/play"]);
  assert.equal(crawler.readInterestCandidates()[0].directEntry, true);
  assert.doesNotMatch(JSON.stringify([...store]), /编译器|rust|private\.example/);
});

function discoverLocally(excludeHosts = ["private.example"]) {
  return service.requestInterestSites("dev", new AbortController().signal, () => {}, {
    source: "engage", anchors: ["编译器"], excludeHosts: new Set(excludeHosts)
  });
}

test("remote configuration receives only the public theme even at the exact embedded address", async () => {
  respond = () => reply([item("public.example")]);
  for (const remoteBaseUrl of [remote, local]) {
    calls.length = 0;
    await serverConfig.setServerConfig({ ...options, remoteBaseUrl, adminKey: localKey });
    await discoverLocally();
    const gets = calls.filter(c => c.init.method !== "POST");
    assert.equal(gets.length, 1);
    assert.ok(gets[0].url.startsWith(remoteBaseUrl + "/"));
    assert.equal(gets[0].init.headers, undefined);
    const posts = calls.filter(c => c.init.method === "POST");
    assert.equal(posts.length, 1);
    assert.equal(posts[0].init.headers.Authorization, "Bearer " + localKey);
    assert.equal(posts[0].url, remoteBaseUrl + "/api/v1/browse/assist-discover");
    assert.deepEqual(JSON.parse(posts[0].init.body), { theme: "dev" });
  }
});

test("embedded discovery rechecks the process identity before each post and respects privacy during IPC", async t => {
  await serverConfig.setServerConfig({ serverMode: "local" });
  let override;
  t.mock.method(window.playmateDesktop, "getLocalServer", async () => ({ ...embedded, ...override }));
  for (override of [{ ready: false }, { port: 7 }, { baseUrl: remote }, { apiKey: "cd".repeat(32) }]) {
    await discoverLocally();
  }
  assert.equal(calls.length, 0);
  let release;
  window.playmateDesktop.getLocalServer.mock.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const pending = discoverLocally();
  await waitFor(() => !!release);
  policy.setRealtimeCrawlerClientEnabled(false);
  release(embedded);
  await pending;
  assert.equal(calls.length, 0);
});

test("oversized exclusion lists never produce a partially filtered local post", async () => {
  await serverConfig.setServerConfig({ serverMode: "local" });
  await discoverLocally(Array.from({ length: 65 }, (_, i) => "host" + i + ".example"));
  await discoverLocally(Array.from({ length: 64 }, (_, i) => "host" + i + "." + ("a".repeat(62) + ".").repeat(3) + "example"));
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.init.headers.Authorization === "Bearer " + localKey && !c.init.body));
});

test("a live preview can use the current catalog entry without committing or evicting prior anchors", async () => {
  const { SubtopicAnchors } = await load("subtopicAnchors");
  const words = new SubtopicAnchors();
  const entry = { title: "Rust 编译器" };
  assert.deepEqual(words.preview("dev", "compiler.example", entry), ["rust", "编译器"]);
  assert.deepEqual(words.read("dev"), []);
  words.remember("dev", "old.example", { title: "JavaScript" });
  for (let i = 0; i < 9; i++) words.remember("music", "song" + i + ".example", { title: "Music" });
  const before = words.read("dev");
  assert.deepEqual(before, ["javascript"]);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(words.preview("dev", "compiler.example", entry), ["rust", "编译器"]);
    assert.deepEqual(words.read("dev"), before);
  }
});

test("new user blocks remove cached subdomains, cancel current work and follow other queued topics", async t => {
  const advance = queueClock(t);
  await serverConfig.setServerConfig({ serverMode: "local" });
  let release;
  respond = (_url, init) => init.method === "POST"
    ? new Promise(resolve => { release = resolve; }) : reply([item("sub.hidden.example")]);
  crawler.reactToSignal("dev", "like", prefs, ["start.example"], ["typing"]);
  advance(800);
  await waitFor(() => !!release);
  assert.equal(crawler.readInterestCandidates().length, 1);
  assert.equal(JSON.parse(calls[1].init.body).target.source, "like");
  crawler.reactToSignal("music", "engage", prefs, ["music.example"], ["piano"]);
  crawler.setInterestBlockedHosts(["WWW.Hidden.example."]);
  assert.deepEqual(crawler.readInterestCandidates(), []);
  assert.equal(calls[1].init.signal.aborted, true);
  release(reply([item("stale.example")]));
  respond = url => {
    const theme = url.includes("theme=music") ? "music" : "dev";
    return reply([item("sub.hidden.example", theme)]);
  };
  advance(8000);
  await waitFor(() => calls.length >= 4 && !crawler.readInterestCrawlStatus().running);
  advance(8000);
  await waitFor(() => calls.length >= 6 && !crawler.readInterestCrawlStatus().running);
  const recent = calls.slice(2).filter(c => c.init.method === "POST").map(c => JSON.parse(c.init.body));
  assert.deepEqual(recent.map(j => j.theme).sort(), ["dev", "music"]);
  assert.ok(recent.every(j => j.target.excludeHosts.includes("hidden.example")));
  assert.equal(recent.find(j => j.theme === "music").target.source, "engage");
  assert.deepEqual(crawler.readInterestCandidates(), []);
});

test("a weak POST cannot erase a same-theme pool candidate eligible for the home feed", async t => {
  const advance = queueClock(t);
  await serverConfig.setServerConfig({ serverMode: "local" });
  const { injectBrowseCandidates } = await load("homeBrowseFeed");
  const { defaultHomeBrowsePrefs } = await load("homeBrowsePrefs");
  const feed = seeds => injectBrowseCandidates([], seeds, defaultHomeBrowsePrefs(), 0)
    .map(slide => slide.href).sort();

  const pool = ["lower.example", "unknown.example", "upgrade.example", "excluded.example"].map(host => item(host));
  pool[1].qualityScore = 70;
  const entry = (host, qualityScore) => ({
    ...item(host), href: "https://" + host + "/play", qualityScore, directEntry: true
  });
  let initial;
  respond = (_url, init) => {
    if (init.method !== "POST") return reply(pool);
    initial = feed(crawler.readInterestCandidates());
    return reply([entry("lower.example", 0.69), entry("unknown.example"),
      entry("upgrade.example", 70), entry("excluded.example", 1), entry("assistant.example", 0.6)]);
  };
  crawler.reactToSignal("dev", "like", prefs, ["excluded.example"]);
  advance(800);
  await waitFor(() => calls.length === 2 && !crawler.readInterestCrawlStatus().running);
  assert.deepEqual(initial, ["https://lower.example/", "https://unknown.example/", "https://upgrade.example/"]);
  const sites = crawler.readInterestCandidates();
  assert.deepEqual(feed(sites), ["https://lower.example/", "https://unknown.example/", "https://upgrade.example/play"]);
  assert.equal(sites.find(s => s.href === "https://upgrade.example/play")?.directEntry, true);
  assert.equal(sites.find(s => s.href === "https://lower.example/")?.directEntry, false);
  assert.ok(sites.some(s => s.href === "https://assistant.example/play"));
  assert.equal(sites.length, 4);

  crawler.setInterestBlockedHosts(["lower.example"]);
  assert.ok(!crawler.readInterestCandidates().some(s => s.href.includes("lower.example")));
  policy.setRealtimeCrawlerClientEnabled(false);
  assert.deepEqual(crawler.readInterestCandidates(), []);
});
