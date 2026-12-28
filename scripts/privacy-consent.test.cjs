// SPDX-License-Identifier: GPL-2.0-only
const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const { buildSync } = require("esbuild");

const { outputFiles } = buildSync({
  stdin: {
    resolveDir: path.resolve(__dirname, "../src"),
    contents: [
      'export * from "./lib/store";',
      'export {changeCrawler, changeProxy, canDiscover} from "./lib/networkConsent";',
      'export * from "./lib/profileAccess";',
      'export * from "./lib/crawlClientPolicy";',
      'export * from "./lib/sessionDrafts";',
      'export * from "./components/browser/useBrowseSession";',
      'export * from "./components/browser/useWindowPreview";'
    ].join("\n")
  },
  define: { "import.meta.env": "{}" },
  external: ["react"],
  platform: "node", format: "cjs", bundle: true, write: false
});
const create = new Function("module", "require", "localStorage", "sessionStorage", "window", "document", outputFiles[0].text);

function storage() {
  const rows = new Map();
  return {
    get length() { return rows.size; },
    key: i => [...rows.keys()][i],
    getItem: key => rows.get(key) ?? null,
    setItem: (key, value) => rows.set(key, value),
    removeItem: key => rows.delete(key)
  };
}

// Each window has independent module state, callbacks and session drafts.
// Only the profile store is shared. Tests decide when storage events arrive.
function open(shared, react = {}) {
  const mod = { exports: {} };
  const window = new EventTarget();
  const session = storage();
  create(mod, name => { assert.equal(name, "react"); return react; }, shared, session, window, new EventTarget());
  const api = mod.exports;
  const key = api.PLAYMATE_USER_STORAGE_KEY;
  const raw = () => shared.getItem(key);
  const deliver = () => window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: raw() }));
  const crawl = (state, enabled) => ({
    ...state,
    realtimeCrawlerPrefs: api.changeCrawler(state.realtimeCrawlerPrefs, { ...state.realtimeCrawlerPrefs, enabled })
  });
  const proxy = (state, enabled) => ({
    ...state,
    webProxyPrefs: api.changeProxy(state.webProxyPrefs, { ...state.webProxyPrefs, proxyRules: "proxy.example", enabled })
  });
  return { ...api, window, session, deliver, raw, crawl, proxy };
}

test("fresh, partial and unconfirmed legacy profiles have no network grants", () => {
  const shared = storage();
  const a = open(shared);
  const initial = a.loadState();
  assert.equal(initial.realtimeCrawlerPrefs.enabled, false);
  assert.equal(initial.webProxyPrefs.enabled, false);
  for (const stamp of [{}, { revision: 2 }, { consentVersion: 1 }, { consentVersion: 1, revision: -1 },
    { consentVersion: "1", revision: 1 }, { consentVersion: 1, revision: 0.5 }]) {
    const legacy = {
      ...initial, scene: "win_work",
      realtimeCrawlerPrefs: { enabled: true, ...stamp },
      webProxyPrefs: { enabled: true, proxyRules: "proxy.example", ...stamp }
    };
    shared.setItem(a.PLAYMATE_USER_STORAGE_KEY, JSON.stringify(legacy));
    const restored = a.loadState();
    assert.equal(restored.scene, "win_work");
    assert.equal(restored.realtimeCrawlerPrefs.enabled, false);
    assert.equal(restored.webProxyPrefs.enabled, false);
    a.saveState(restored);
    assert.equal(open(shared).profileAccess().online, false);
  }
});

test("a delayed snapshot click cannot undo privacy mode or grant future access", () => {
  const shared = storage();
  const a = open(shared), b = open(shared);
  const base = a.commitSnapshotConsent(a.freshState(), "sceneFromOs", true);
  const stale = b.loadState();
  const locked = a.commitSnapshotConsent(base, "privacyMode", true);
  // Window B has not received a storage event and still shows the snapshot controls.
  const rejected = b.commitSnapshotConsent(stale, "windowsSignalsInBlend", true);
  assert.equal(rejected.privacyMode, true);
  assert.equal(rejected.windowsSignalsInBlend, false);
  assert.equal(rejected.privacyRevision, locked.privacyRevision);
  b.saveState(stale);
  const restarted = open(shared).loadState();
  assert.equal(restarted.privacyMode, true);
  assert.equal(restarted.windowsSignalsInBlend, false);
  assert.equal(a.profileAllowsExternalSnapshot(restarted), false);
  const resumed = a.commitSnapshotConsent(restarted, "privacyMode", false);
  assert.equal(resumed.privacyMode, false);
  assert.equal(a.commitSnapshotConsent(resumed, "windowsSignalsInBlend", true).windowsSignalsInBlend, true);
});

test("independent snapshot revocations survive both orders without storage events", () => {
  for (const first of ["sceneFromOs", "windowsSignalsInBlend"]) {
    const second = first === "sceneFromOs" ? "windowsSignalsInBlend" : "sceneFromOs";
    const shared = storage();
    const a = open(shared), b = open(shared);
    const enabled = a.commitSnapshotConsent(a.freshState(), first, true);
    const base = a.commitSnapshotConsent(enabled, second, true);
    const stale = b.loadState();
    assert.equal(stale[first] && stale[second], true);
    const firstOff = a.commitSnapshotConsent(base, first, false);
    const bothOff = b.commitSnapshotConsent(stale, second, false);
    assert.ok(bothOff.privacyRevision > firstOff.privacyRevision);
    assert.equal(bothOff[first], false);
    assert.equal(bothOff[second], false);
    a.saveState(firstOff);
    const restarted = open(shared).loadState();
    assert.equal(restarted.sceneFromOs, false);
    assert.equal(restarted.windowsSignalsInBlend, false);
  }
});

test("a reset invalidates queued snapshot and privacy changes from the previous profile", () => {
  const shared = storage();
  const a = open(shared), b = open(shared);
  const stale = b.commitSnapshotConsent(b.freshState(), "sceneFromOs", true);
  const reset = a.resetUserProfile();
  for (const field of ["privacyMode", "windowsSignalsInBlend"]) {
    const rejected = b.commitSnapshotConsent(stale, field, true);
    assert.equal(rejected.profileEpoch, reset.profileEpoch);
    assert.equal(rejected[field], false);
    assert.equal(a.loadState()[field], false);
  }
});

test("same-revision privacy and snapshot restrictions combine in either direction", () => {
  const a = open(storage());
  const base = { ...a.freshState(), snapshotConsentVersion: 1, privacyRevision: 4 };
  const left = { ...base, privacyMode: true, sceneFromOs: true };
  const right = { ...base, windowsSignalsInBlend: true };
  for (const [current, incoming] of [[left, right], [right, left]]) {
    const merged = a.mergeStateFromStorageEvent(current, JSON.stringify(incoming));
    assert.equal(merged.privacyMode, true);
    assert.equal(merged.sceneFromOs, false);
    assert.equal(merged.windowsSignalsInBlend, false);
  }
});

test("a delayed settings save cannot resurrect discovery after another window revokes it", () => {
  const shared = storage();
  const a = open(shared);
  const b = open(shared);
  a.saveState(a.crawl(a.freshState(), true));
  const stale = b.loadState();
  assert.equal(b.profileAccess().online, true);
  b.setRealtimeCrawlerClientEnabled(true);
  const running = b.realtimeCrawlSignal();
  a.saveState(a.crawl(a.loadState(), false));
  // No notification has reached B yet. B saves an unrelated setting.
  b.saveState({ ...stale, scene: "win_relax" });
  const restarted = open(shared).loadState();
  assert.equal(restarted.scene, "win_relax");
  assert.equal(restarted.realtimeCrawlerPrefs.enabled, false);
  const next = b.receiveProfileChange(stale, b.raw());
  assert.equal(running.aborted, true);
  assert.equal(b.realtimeCrawlSignal(), undefined);
  assert.equal(next.realtimeCrawlerPrefs.enabled, false);
  assert.equal(b.mergeStateFromStorageEvent(next, JSON.stringify(stale)).realtimeCrawlerPrefs.enabled, false);
  a.saveState(a.crawl(a.loadState(), true));
  assert.equal(open(shared).profileAccess().online, true);
});

test("independent revisions preserve both choices and a tie favors revocation", () => {
  const shared = storage();
  const a = open(shared), b = open(shared);
  const original = a.freshState();
  a.saveState(a.crawl(original, true));
  b.saveState(b.proxy(original, true));
  const both = a.loadState();
  assert.equal(both.webProxyPrefs.enabled, true);
  assert.equal(both.realtimeCrawlerPrefs.enabled, true);
  assert.equal(a.profileAccess().online, false);
  const proxyOff = a.proxy(both, false);
  a.saveState(proxyOff);
  b.saveState({ ...both, explore: 0.2 });
  assert.equal(b.loadState().webProxyPrefs.enabled, false);
  assert.equal(b.profileAccess().online, true);
  assert.equal(b.profileAccess({ ...proxyOff, privacyMode: true }).online, false);
  const off = { ...proxyOff, realtimeCrawlerPrefs: { ...proxyOff.realtimeCrawlerPrefs, enabled: false } };
  a.saveState(off);
  b.saveState(proxyOff);
  assert.equal(b.profileAccess().online, false);
  assert.equal(a.mergeStateFromStorageEvent(proxyOff, JSON.stringify(off)).realtimeCrawlerPrefs.enabled, false);
});

test("local and remote listeners abort before exposing a revoked scope", () => {
  const shared = storage();
  const a = open(shared), b = open(shared);
  a.saveState(a.crawl(a.freshState(), true));
  const updates = [];
  const listeners = [a, b].map(win => {
    win.setRealtimeCrawlerClientEnabled(true);
    const signal = win.realtimeCrawlSignal();
    return win.subscribeProfileAccess(win.profileAccess(), next => {
      updates.push([next.online, signal.aborted]);
    });
  });
  a.saveState(a.proxy(a.loadState(), true));
  assert.deepEqual(updates, [[false, true]]);
  b.deliver();
  assert.deepEqual(updates, [[false, true], [false, true]]);
  listeners.forEach(stop => stop());
});

test("reset removes only editor drafts and rejects delayed saves from the old profile", () => {
  const shared = storage();
  const a = open(shared), b = open(shared);
  a.saveState(a.crawl(a.freshState(), true));
  const stale = b.loadState();
  const editor = a.openSessionDraft("pocket", "a");
  const station = b.openSessionDraft("station", "b");
  assert.ok(editor.write("one") && station.write("two"));
  a.session.setItem("db-pocket-v1:x", "old");
  b.session.setItem("db-station-v1:y", "old");
  b.session.setItem("other", "keep");
  a.resetUserProfile();
  assert.equal(a.session.length, 0);
  assert.equal(editor.write("late"), false);
  assert.equal(station.write("late"), false);
  b.deliver();
  assert.equal(b.session.length, 1);
  assert.equal(b.session.getItem("other"), "keep");
  b.saveState(stale);
  assert.equal(a.profileAccess().online, false);
  const next = b.openSessionDraft("station", "b");
  assert.equal(next.read(), null);
  assert.ok(next.write("new"));
  assert.equal(station.write(null), false);
  assert.equal(next.read(), "new");
});

test("both waiting and in-flight manual previews expire on a new privacy revision", async () => {
  let cleanup, deps, start, finish;
  const refs = [];
  let cursor = 0;
  const a = open(storage(), {
    useRef: value => refs[cursor++] ??= { current: value },
    useLayoutEffect: (fn, next) => {
      if (!deps || next.some((value, i) => deps[i] !== value)) {
        cleanup?.();
        cleanup = fn();
        deps = next;
      }
    }
  });
  let reads = 0, writes = 0;
  const ref = { current: undefined };
  a.window.setTimeout = fn => { start = fn; return 1; };
  a.window.clearTimeout = () => {};
  a.window.playmateDesktop = {
    isDesktop: true,
    getWindowsSnapshot() {
      reads++;
      return new Promise(resolve => { finish = resolve; });
    }
  };
  const render = privacyRevision => {
    cursor = 0;
    return a.useWindowPreview({
      user: { ...a.freshState(), sceneFromOs: true, privacyRevision }, isDesk: true,
      setUser: () => { writes++; }, lastExternalSnapRef: ref, showToast() {}
    });
  };
  render(1)();
  render(2);
  start();
  assert.equal(reads, 0);
  render(2)();
  start();
  assert.equal(reads, 1);
  render(3);
  finish({ at: 1, osCaption: "Test", foregroundProcess: "sample", inferredScene: "none" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 0);
  assert.equal(ref.current, undefined);
  cleanup();
});

test("the browser requires both a user grant and confirmation for the current proxy", async () => {
  const slots = [];
  let cursor = 0;
  function ref(value) { return slots[cursor++] ??= { current: value }; }
  function effect(start, deps) {
    const slot = ref();
    if (slot.deps && deps.every((x, i) => x === slot.deps[i])) return;
    slot.cleanup?.();
    slot.deps = deps;
    slot.cleanup = start();
  }
  const a = open(storage(), {
    useState(value) {
      const slot = ref(value);
      return [slot.current, next => { slot.current = typeof next === "function" ? next(slot.current) : next; }];
    },
    useCallback: fn => fn, useRef: ref, useEffect: effect, useLayoutEffect: effect
  });
  const pending = [];
  a.window.playmateDesktop = {
    isDesktop: true,
    setWebProxy: () => new Promise(resolve => pending.push(resolve))
  };
  let user = a.freshState();
  const setUser = next => { user = typeof next === "function" ? next(user) : next; };
  const showToast = () => {};
  const render = () => {
    cursor = 0;
    return a.useBrowseSession({ user, setUser, showToast, isDesk: true, browseFeedResetKey: 0 });
  };
  const confirm = async () => {
    pending.shift()({ ok: true });
    await new Promise(resolve => setImmediate(resolve));
  };
  assert.equal(render().crawlNetworkReady, false);
  await confirm();
  assert.equal(render().crawlNetworkReady, false);
  render().setRealtimeCrawlerPrefs({ ...user.realtimeCrawlerPrefs, enabled: true });
  assert.equal(render().crawlNetworkReady, true);
  const signal = a.realtimeCrawlSignal();
  assert.equal(signal.aborted, false);
  render().setWebProxyPrefs({ ...user.webProxyPrefs, proxyRules: "proxy.example", enabled: true });
  assert.equal(signal.aborted, true);
  assert.equal(render().crawlNetworkReady, false);
  render().setWebProxyPrefs({ ...user.webProxyPrefs, enabled: false });
  assert.equal(render().crawlNetworkReady, false);
  await confirm();
  assert.equal(render().crawlNetworkReady, false, "expired proxy acknowledgement");
  await confirm();
  assert.equal(render().crawlNetworkReady, true);
  render().setRealtimeCrawlerPrefs({ ...user.realtimeCrawlerPrefs, enabled: false });
  assert.equal(a.realtimeCrawlSignal(), undefined);
  assert.equal(render().crawlNetworkReady, false);
  assert.equal(a.loadState().realtimeCrawlerPrefs.enabled, false);
  slots.forEach(slot => slot.cleanup?.());
});
