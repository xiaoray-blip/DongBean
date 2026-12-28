// An isolated renderer, real local/remote request routing and scorer. All
// responses are synthetic and the clock advances without waiting for the queue.
import { test, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)), configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom"
});
after(() => vite.close());
const load = name => vite.ssrLoadModule("/src/lib/" + name + ".ts");
const policy = await load("crawlClientPolicy");
const config = await load("serverConfig");
const crawler = await load("realtimeCrawler");
const discovery = await load("interestDiscovery");
const { defaultHomeBrowsePrefs } = await load("homeBrowsePrefs");
const { injectBrowseCandidates, scoreBrowseSlide } = await load("homeBrowseFeed");
const { browseRanker } = await load("browseScoring");
const prefs = { ...crawler.defaultRealtimeCrawlerPrefs(), enabled: true, consentVersion: 1, revision: 1 };
const embedded = { ready: true, baseUrl: "http://127.0.0.1:45890", port: 45890, apiKey: "ab".repeat(32) };
const connection = new EventTarget();
const store = new Map();
for (const [name, value] of Object.entries({
  navigator: { onLine: true, connection },
  document: Object.assign(new EventTarget(), { hidden: false }),
  window: Object.assign(new EventTarget(), {
    location: { href: "file:///fixture/index.html" },
    playmateDesktop: { isDesktop: true, getLocalServer: async () => embedded,
      getServerConfig: async () => null, setServerConfig: async () => ({ ok: true }) }
  }),
  localStorage: {
    getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key)
  }
})) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
}

const start = 1_800_000_000_000;
const minute = 60_000;
const hour = 60 * minute;
const item = (key, extra = {}) => ({
  title: "Rust tools", href: "https://" + key + ".example/", themeId: "dev", qualityScore: 0.80, loadMs: 280, ...extra
});
const score = (slide, user = defaultHomeBrowsePrefs()) => scoreBrowseSlide(slide, user);
const inject = (sites = crawler.readInterestCandidates()) =>
  injectBrowseCandidates([], sites, defaultHomeBrowsePrefs(), 0, { limit: 20 });
const find = key => {
  const slide = inject().find(s => s.href === item(key).href);
  assert.ok(slide, "candidate missing " + key);
  return slide;
};
let now, response;
await config.initServerConfig();
beforeEach(async t => {
  now = start;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (_url, init) => response(init));
  await config.setServerConfig({ serverMode: "local" });
  policy.setRealtimeCrawlerClientEnabled(true);
});
afterEach(() => {
  policy.setRealtimeCrawlerClientEnabled(false);
  crawler.resetInterestDiscovery();
  crawler.setInterestBlockedHosts([]);
  store.clear();
});

async function discover(sites, { source = "like", terms = ["rust"], get = [], cached, ok = true, trigger } = {}) {
  let posts = 0;
  response = init => {
    if (init.method !== "POST") return Response.json({ ok: true, sites: get });
    posts++;
    return Response.json({ ok, sites, cached });
  };
  if (trigger) trigger();
  else crawler.reactToSignal("dev", source, prefs, ["seed.example"], terms);
  now += 800;
  connection.dispatchEvent(new Event("change"));
  for (let i = 0; i < 30 && crawler.readInterestCrawlStatus().running; i++) await tick();
  assert.equal(posts, 1);
  assert.equal(crawler.readInterestCrawlStatus().running, false);
}

test("fatigue halves every 36 hours, uses the latest actual visit, and is zero without history", () => {
  const user = defaultHomeBrowsePrefs();
  const assess = (lastAt, at = now) => browseRanker(user, {}, at).assess(item("age"), "dev", "age.example",
    { loading: 80, loadingEstimated: false, unavailable: false, lastAt });
  assert.equal(assess(0, hour).fatigue, 0);
  assert.equal(assess(0, hour).freshness, 100);
  assert.equal(assess(now).fatigue, 25);
  assert.equal(assess(now + hour).fatigue, 25);
  for (const hours of [1, 23.999, 24, 36, 72, 168]) {
    assert.ok(Math.abs(assess(now - hours * hour).fatigue - 25 * 2 ** (-hours / 36)) < 1e-9);
  }
  user.hostLastAt["age.example"] = now - 36 * hour;
  assert.equal(assess(now - 72 * hour).fatigue, 12.5);
  assert.equal(assess(now).fatigue, 25);
});

for (const source of ["like", "favorite", "engage"]) {
  test(source + " earns exactly eight points for a new local match, expiring at 30 minutes", async () => {
    await discover([item("fresh")], { source });
    const slide = find("fresh");
    const plain = score(structuredClone(slide));
    assert.equal(score(slide).score, plain.score + 8);
    assert.equal(score(slide).liveBoost, 8);
    assert.equal(plain.liveBoost, 0);
    now += 30 * minute - 1;
    assert.equal(score(slide).liveBoost, 8);
    now++;
    assert.equal(score(slide).liveBoost, 0);
    assert.equal(score(slide).score, plain.score);
  });
}

test("only checked title, summary and tag matches count, bounded by three hosts across batches", async () => {
  await discover([
    item("low", { qualityScore: 0.68 }),
    item("miss", { title: "Trustworthy", anchorHit: true, source: "like", liveBoost: 8 }),
    item("rust", { title: "Tools", href: "https://rust.example/" }),
    item("truncated", { title: "Other" }),
    item("chinese", { title: "在线编译器指南" }),
    item("summary", { title: "Tools", blurb: "RUST guide" }),
    item("tags", { title: "Tools", tags: ["C++"] }),
    item("fourth")
  ], { terms: ["rust", "编译器", "c++", "way", "elm", "php", "other"] });
  for (const key of ["miss", "rust", "truncated", "fourth"]) assert.equal(score(find(key)).liveBoost, 0, key);
  for (const key of ["chinese", "summary", "tags"]) assert.equal(score(find(key)).liveBoost, 8, key);
  now += minute;
  await discover([item("next")]);
  assert.equal(inject().filter(s => score(s).liveBoost === 8).length, 3);
  now += 30 * minute;
  await discover([item("later")]);
  assert.equal(score(find("later")).liveBoost, 8);
});

test("GET hits, known hosts, service cache and serialized snapshots cannot claim a local grant", async () => {
  await discover([item("known"), item("real")], { get: [item("known"), item("get")] });
  assert.equal(score(find("known")).liveBoost, 0);
  assert.equal(score(find("get")).liveBoost, 0);
  const real = find("real");
  assert.equal(score(real).liveBoost, 8);
  const snapshot = JSON.parse(JSON.stringify(crawler.readInterestCandidates()));
  assert.ok(inject(snapshot).every(s => score(s).liveBoost === 0));
  now += minute;
  await discover([item("old")], { cached: true });
  assert.equal(score(find("old")).liveBoost, 0);
  now += minute;
  await discover([item("old")]);
  assert.equal(score(find("old")).liveBoost, 0);
});

test("remote responses, generic kicks and empty anchors never confer authority", async () => {
  const forged = { source: "like", origin: "live", directEntry: true, liveBoost: 8, matched: true };
  await config.setServerConfig({ serverMode: "remote", remoteBaseUrl: "https://pool.example", adminKey: "key" });
  await discover([item("remote", forged)]);
  assert.equal(score(find("remote")).liveBoost, 0);
  await config.setServerConfig({ serverMode: "local" });
  for (const [key, trigger] of [
    ["ambient", () => crawler.kickThemeCrawl("dev", prefs, "ambient", [], ["rust"])],
    ["manual", () => crawler.kickThemeCrawl("dev", prefs, "signal:like", [], ["rust"])],
    ["fake", () => discovery.queueInterestCrawl("dev", 45000, 3, { source: "like", anchors: ["rust"] })],
    ["empty", () => crawler.reactToSignal("dev", "like", prefs, [], [])]
  ]) {
    now += minute;
    await discover([item(key, forged)], { trigger });
    assert.equal(score(find(key)).liveBoost, 0, key);
  }
});

test("a grant respects history, blocks, host replacement and privacy revocation", async () => {
  await discover([item("visible"), item("blocked"), item("revoked")]);
  const visible = find("visible"), blocked = find("blocked"), revoked = find("revoked");
  assert.equal(score(visible).liveBoost, 8);
  const user = defaultHomeBrowsePrefs();
  user.hostLastAt["visible.example"] = now - hour;
  assert.equal(score(visible, user).liveBoost, 0);
  user.hostBlockedAt["visible.example"] = now;
  assert.equal(score(visible, user).eligible, false);
  visible.href += "other";
  assert.equal(score(visible).liveBoost, 0);
  crawler.setInterestBlockedHosts(["blocked.example"]);
  crawler.setInterestBlockedHosts([]);
  assert.equal(score(blocked).liveBoost, 0);
  assert.equal(score(revoked).liveBoost, 8);
  policy.setRealtimeCrawlerClientEnabled(false);
  assert.equal(score(revoked).liveBoost, 0);
  policy.setRealtimeCrawlerClientEnabled(true);
  assert.equal(score(revoked).liveBoost, 0);
});

test("reset revokes grants even on slides the feed already holds", async () => {
  await discover([item("held")]);
  const held = find("held");
  assert.equal(score(held).liveBoost, 8);
  crawler.resetInterestDiscovery();
  assert.equal(score(held).liveBoost, 0);
});

test("a direct-page upgrade on a domain already in the feed is not a new host", async () => {
  const home = item("same");
  await discover([{ ...home, href: home.href + "play", directEntry: true }]);
  const [homepage] = inject([{ ...home, theme: "dev", id: "old" }]);
  const [upgrade] = injectBrowseCandidates([homepage], crawler.readInterestCandidates(), defaultHomeBrowsePrefs(), 0);
  assert.equal(upgrade.href, home.href + "play");
  assert.equal(score(upgrade).liveBoost, 0);
});

test("only the final positive intent can authorize a coalesced job", async () => {
  await discover([item("stale"), item("new", { title: "Music guides" })], { trigger() {
    crawler.reactToSignal("dev", "engage", prefs, [], ["rust"]);
    crawler.reactToSignal("dev", "favorite", prefs, [], ["music"]);
  } });
  assert.equal(score(find("stale")).liveBoost, 0);
  assert.equal(score(find("new")).liveBoost, 8);
  now += minute;
  await discover([item("manual")], { trigger() {
    crawler.reactToSignal("dev", "like", prefs, [], ["rust"]);
    crawler.kickThemeCrawl("dev", prefs, "manual", [], ["rust"]);
  } });
  assert.equal(score(find("manual")).liveBoost, 0);
});

test("privacy cancellation prevents a late discovery from entering a replacement session", async () => {
  let finish;
  response = init => init.method === "POST" ? new Promise(resolve => { finish = resolve; })
    : Response.json({ ok: true, sites: [] });
  crawler.reactToSignal("dev", "like", prefs, [], ["rust"]);
  now += 800;
  connection.dispatchEvent(new Event("change"));
  for (let i = 0; !finish && i < 30; i++) await tick();
  assert.ok(finish);
  policy.setRealtimeCrawlerClientEnabled(false);
  policy.setRealtimeCrawlerClientEnabled(true);
  finish(Response.json({ ok: true, sites: [item("late")] }));
  await tick();
  assert.deepEqual(crawler.readInterestCandidates(), []);
  await discover([item("late")], { trigger: () => crawler.kickThemeCrawl("dev", prefs, "manual", [], ["rust"]) });
  assert.equal(score(find("late")).liveBoost, 0);
});

test("unknown cache or success markers cannot confer new-site status", async () => {
  await discover([item("unknown")], { cached: "false" });
  assert.equal(score(find("unknown")).liveBoost, 0);
  now += minute;
  await discover([item("unverified")], { ok: "true" });
  assert.ok(inject().every(s => score(s).liveBoost === 0));
});
