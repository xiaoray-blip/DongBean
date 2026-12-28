// Node-only race tests for the candidate owner. The Electron integration
// suite covers the actual IndexedDB transaction and abort implementation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { setImmediate as tick } from "node:timers/promises";

const entry = fileURLToPath(new URL("../src/lib/interestDiscovery.ts", import.meta.url));
const { outputFiles } = await build({
  entryPoints: [entry], bundle: true, write: false, platform: "node", format: "cjs",
  plugins: [{ name: "fixture", setup(api) {
    api.onResolve({ filter: /^\.\// }, args => ({ path: args.path.slice(2), namespace: "mock" }));
    api.onLoad({ filter: /.*/, namespace: "mock" }, args => ({ contents: "module.exports = mocks[" + JSON.stringify(args.path) + "];" }));
  } }]
});
const load = new Function("module", "mocks", "window", "navigator", "document", "Date", "setTimeout", "clearTimeout", outputFiles[0].text);
const start = 1_800_000_000_000;
const week = 7 * 86_400_000;
const item = (name, extra = {}) => ({
  title: name, href: "https://" + name + ".example/", qualityScore: 0.78, theme: "dev", ...extra
});
const row = (site, savedAt = start) => ({ site, savedAt });
const snapshot = (...rows) => ({ version: 1, revision: 3, rows });
function gate() {
  let open;
  const promise = new Promise(resolve => { open = resolve; });
  return { open, promise };
}

function fixture(t, snapshot) {
  const connection = new EventTarget();
  const window = new EventTarget();
  const navigator = { onLine: true, connection };
  const crawl = new AbortController();
  const owner = new AbortController();
  const requests = [];
  const timers = new Map();
  let now = start;
  const state = { disk: structuredClone(snapshot), writes: 0, reads: 0, desktop: true, blocked: new Set(), unavailable: new Set() };
  const module = { exports: {} };
  const interestHost = host => {
    host = host.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return host.includes(".") && !/\.(?:localhost|private|internal|lan|local|\d+)$/.test(host) ? host : "";
  };
  load(module, {
    personalStore: {
      idbResult: async result => result,
      async personalTxn(signal, tables, mode, fn) {
        assert.deepEqual(tables, ["candidates"]);
        signal.throwIfAborted();
        if (state.offline) throw Error("storage offline");
        const before = structuredClone(state.disk);
        let change;
        const result = await fn({ candidates: {
          get(key) {
            assert.equal(key, "pool");
            state.reads++;
            return state.holdRead ? state.holdRead.promise.then(() => before) : before;
          },
          put(value, key) {
            assert.equal(mode, "readwrite");
            assert.equal(key, "pool");
            change = structuredClone(value);
          }
        } });
        if (change && state.holdWrite) await state.holdWrite.promise;
        signal.throwIfAborted();
        if (change) { state.disk = change; state.writes++; }
        return result;
      }
    },
    crawlClientPolicy: { realtimeCrawlSignal: () => crawl.signal },
    browsePoolService: { interestHost, async requestInterestSites(theme, signal, receive) { requests.push({ theme, signal, receive }); } },
    homeBrowseSitePool: {
      hostKeyFromHref: href => interestHost(new URL(href).hostname),
      browseSiteEvidence: host => ({ unavailable: state.unavailable.has(host) })
    },
    browseScoring: { hasLiveQuality: quality => Number.isFinite(quality) && Math.round(quality * 100) >= 70 },
    renderQuality: { renderBlocked: (host, carrier) => state.blocked.has(carrier + ":" + host) },
    homeEmbedPolicy: { canBrowseInHomeFrame: href => state.desktop || new URL(href).hostname !== "frame.example" },
    regionBundle: { inferBrowseTheme: () => "dev" },
    hostBridge: { isPlaymateDesktop: () => state.desktop },
    serverConfig: { getBrowseApiKey: () => "local" },
    homeBrowseThemes: { BROWSE_THEME_ORDER: ["dev", "music"] }
  }, window, navigator, new EventTarget(), { now: () => now },
  (fn, ms) => { timers.set(fn, now + ms); return fn; }, fn => timers.delete(fn));
  const api = module.exports;
  t.after(() => {
    owner.abort();
    crawl.abort();
    api.clearInterestQueue();
  });
  return {
    state, api, owner, navigator,
    live: () => api.readInterestCandidates().map(site => site.title),
    stored: () => state.disk.rows.map(({ site }) => site.title),
    advance(ms) {
      now += ms;
      for (const [fn, deadline] of [...timers]) if (now >= deadline && timers.delete(fn)) fn();
    },
    begin: signal => api.startCandidateStorage(signal ?? owner.signal),
    async deliver(rows, fresh = true) {
      api.queueInterestCrawl("dev", 0, 2);
      now += 9000;
      connection.dispatchEvent(new Event("change"));
      requests.shift().receive(rows, fresh, true);
      await tick();
    }
  };
}

test("reload checks age, host, grade, performance, blocks and carrier without restoring direct-entry trust", async t => {
  const f = fixture(t, snapshot(
    row(item("old"), start - week), row(item("future"), start + 100), row(item("low", { qualityScore: 0.69 })),
    row(item("no-score", { qualityScore: undefined })), row(item("slow", { performance: { lastLoadMs: 8501 } })),
    row(item("frame")), row(item("gone")), row(item("bad")), row(item("blocked", { href: "https://sub.blocked.example/" })),
    row(item("signin", { href: "https://u:p@user.example/" })), row(item("token", { href: "https://x.example/?token=secret" })),
    row(item("private", { href: "https://127.0.0.1/" })), row(item("invalid", { theme: "XXX" })),
    row(item("older", { href: "https://www.same.example/" }), start - 1),
    row(item("new", { href: "https://same.example/tool", qualityScore: 0.99, directEntry: true })),
    row(item("last", { qualityScore: 0.70 }), start - week + 1)
  ));
  f.state.desktop = false;
  f.state.blocked.add("iframe:bad.example");
  f.state.unavailable.add("gone.example");
  f.api.setInterestBlockedHosts(["blocked.example"]);
  await f.begin();
  assert.deepEqual(f.live(), ["new", "last"]);
  const [first] = f.api.readInterestCandidates();
  assert.equal(first.id, "interest-same.example");
  assert.equal(first.qualityScore, 0.86);
  assert.ok(!first.directEntry);
  assert.equal(f.api.readInterestCrawlStatus().candidates, 2);
});

test("verified updates survive a restart and merge the latest committed version, without private payload fields", async t => {
  const f = fixture(t, snapshot(row(item("cached"))));
  await f.begin();
  f.state.disk = { version: 1, revision: 7, rows: [row(item("another")), row(item("cached"))] };
  await f.deliver([item("cached", { href: "https://cached.example/tool", directEntry: true, secret: "do-not-save" }),
    item("token", { href: "https://signed.example/?session=do-not-save" }), item("weak", { qualityScore: 0.68 })]);
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.stored(), ["cached", "another"]);
  assert.equal(f.state.disk.revision, 8);
  assert.doesNotMatch(JSON.stringify(f.state.disk), /do-not-save|directEntry/);
  f.owner.abort();
  assert.deepEqual(f.live(), []);
  const reopened = new AbortController();
  await f.begin(reopened.signal);
  assert.deepEqual(f.live(), ["cached", "another"]);
  assert.equal(f.api.readInterestCandidates()[0].href, "https://cached.example/tool");
  reopened.abort();
});

test("a late read merges with fresh results without overwriting or losing either host", async t => {
  const f = fixture(t, snapshot(row(item("retained")), row(item("old", { href: "https://new.example/" }))));
  const hold = f.state.holdRead = gate();
  const loading = f.begin();
  await f.deliver([item("new")]);
  assert.deepEqual(f.live(), ["new"]);
  f.state.holdRead = null;
  hold.open();
  await loading;
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.live(), ["new", "retained"]);
  assert.deepEqual(f.stored(), ["new", "retained"]);
});

test("revoking a read or write invalidates stale work, while a queue reset never wipes the pool", async t => {
  const f = fixture(t, snapshot(row(item("stored"))));
  const hold = f.state.holdRead = gate();
  const loading = f.begin();
  f.owner.abort();
  f.state.holdRead = null;
  const reopened = new AbortController();
  f.state.disk = snapshot(row(item("other")));
  await f.begin(reopened.signal);
  hold.open();
  await loading;
  assert.deepEqual(f.live(), ["other"]);
  const write = f.state.holdWrite = gate();
  await f.deliver([item("late")]);
  const pending = f.api.flushCandidateStorage();
  reopened.abort();
  write.open();
  await pending;
  assert.deepEqual(f.live(), []);
  assert.deepEqual(f.stored(), ["other"]);
  await f.begin(new AbortController().signal);
  f.api.clearInterestQueue();
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.live(), []);
  assert.deepEqual(f.stored(), ["other"]);
});

test("user blocks prune matching subdomains, while offline failures retain memory and retry bounded writes", async t => {
  const f = fixture(t, snapshot(row(item("blocked", { href: "https://sub.blocked.example/" })), row(item("keep"))));
  await f.begin();
  f.api.setInterestBlockedHosts(["blocked.example"]);
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.live(), ["keep"]);
  assert.deepEqual(f.stored(), ["keep"]);
  f.state.offline = true;
  for (let i = 0; i < 3; i++) await f.deliver(Array.from({ length: 20 }, (_, k) => item("site" + (i * 20 + k))));
  await f.api.flushCandidateStorage();
  assert.equal(f.live().length, 48);
  assert.deepEqual(f.stored(), ["keep"]);
  f.state.offline = false;
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.stored(), f.live());
});

test("unknown snapshot formats are not erased by a downgrade, and pre-aborted sessions do not read", async t => {
  const f = fixture(t, { version: 2, revision: 42, rows: [row(item("future"))] });
  const cancelled = new AbortController();
  cancelled.abort();
  await f.begin(cancelled.signal);
  assert.equal(f.state.reads, 0);
  await f.begin();
  await f.deliver([item("local")]);
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.live(), ["local"]);
  assert.equal(f.state.writes, 0);
  assert.equal(f.state.disk.version, 2);
});

test("a running session drops stale rows at seven days without extending their age on merge", async t => {
  const f = fixture(t, snapshot(row(item("older"), start - week + 10_000)));
  await f.begin();
  await f.deliver([item("recent")]);
  await f.api.flushCandidateStorage();
  f.advance(999);
  assert.deepEqual(f.live(), ["recent", "older"]);
  f.advance(1);
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.live(), ["recent"]);
  assert.deepEqual(f.stored(), ["recent"]);
  assert.equal(f.api.readInterestCrawlStatus().candidates, 1);
  f.advance(week);
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.live(), []);
  assert.deepEqual(f.stored(), []);
});

test("a concurrent newer revision wins timestamp ties, and a reset revision cannot revive stale pending data", async t => {
  const f = fixture(t, snapshot(row(item("first"))));
  await f.begin();
  const committed = row(item("committed", { href: "https://conflict.example/tool" }), start + 9000);
  f.state.disk = { version: 1, revision: 4, rows: [committed] };
  await f.deliver([item("conflict")]);
  await f.api.flushCandidateStorage();
  assert.deepEqual(f.stored(), ["committed"]);
  f.state.disk = undefined;
  await f.deliver([item("after")]);
  await f.api.flushCandidateStorage();
  assert.equal(f.state.disk, undefined);
});

test("resetting while a snapshot loads cancels that publication without writing an empty snapshot", async t => {
  const f = fixture(t, snapshot(row(item("stored"))));
  const hold = f.state.holdRead = gate();
  const loading = f.begin();
  f.api.clearInterestQueue();
  hold.open();
  await loading;
  assert.deepEqual(f.live(), []);
  assert.deepEqual(f.stored(), ["stored"]);
  assert.equal(f.state.writes, 0);
});
