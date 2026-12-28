// Offline file:// Chromium with a fresh, disposable user profile.
const { runPersonalHarness } = require("./personal-harness.cjs");
const assert = require("node:assert/strict");

runPersonalHarness({
  modules: { store: "src/lib/personalStore.ts", log: "src/lib/exposureLog.ts", producer: "src/lib/browseExperiment.ts" },
  async main({ evaluate, reload }) {
    // Exercise a real upgrade, including existing candidate and memory rows.
    await evaluate(`new Promise((resolve, reject) => {
      const request = indexedDB.open("dongbean-personal", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("candidates").put("candidate-v1", "pool");
        const episodes = db.createObjectStore("episodes");
        episodes.createIndex("timestamp", "timestamp");
        episodes.put({timestamp: 42}, "old");
        db.createObjectStore("meta").put("memory-v1", "memory");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    })`);
    async function setup() {
      await evaluate(`
        window.now = Date.UTC(2028, 1, 29, 12);
        Date.now = () => now;
        window.session = new AbortController();
        window.start = () => log.openExposureLog(session.signal);
        window.read = (since = 0) => log.readExposures(new AbortController().signal, since);
        window.inspectDB = () => store.personalTxn(new AbortController().signal,
          ["exposures", "episodes", "meta", "candidates"], "readonly", async db => Promise.all([
            store.idbResult(db.exposures.count()),
            store.idbResult(db.episodes.index("timestamp").getAll()),
            store.idbResult(db.meta.get("memory")), store.idbResult(db.candidates.get("pool"))
          ]));
        window.uuid = i => "00000000-0000-4000-8000-" + String(i).padStart(12, "0");
        window.exposure = (index, extra = {}) => ({
          eventId: uuid(index), sid: uuid(100000 + index % 10), ts: now - 5000 + index, pos: index + 1,
          host: "docs.example", theme: "dev", state: "balanced", band: "core",
          score: 74, policy: "rank-v9", arm: "A", experiment: true, independent: false,
          origin: "live", choices: ["docs.example", "tools.example"], probabilities: [0.8, 0.2], pExpose: 0.8,
          ...extra
        });
        window.outcome = (index) => ({
          label: index % 2 ? "pos" : "weak_neg", activeMs: 1500 + index, dwellMs: 3000 + index, scroll: 0.65
        });
        void 0;`);
    }
    await setup();
    assert.deepEqual(await evaluate(`(async () => {
      log.logExposure(exposure(1));
      log.finishExposure(uuid(1), outcome(1));
      await log.flushExposures();
      return [await read(), (await indexedDB.databases())[0].version];
    })()`), [[], 1], "no grant means no database open or upgrade");
    await evaluate("start(); log.flushExposures()");
    const legacy = [[{timestamp: 42}], "memory-v1", "candidate-v1"];
    assert.deepEqual(await evaluate("inspectDB()"), [0, ...legacy]);
    assert.equal(await evaluate("indexedDB.databases().then(rows => rows[0].version)"), 2);

    const count = 1000;
    await evaluate(`(async () => {
      for (let i = 0; i < ${count}; i++) {
        const event = exposure(i, { url: "https://private.example/?secret", title: "private" });
        log.logExposure(event);
        event.choices[0] = "tampered.example";
        event.probabilities.fill(0);
        log.logExposure(exposure(i, { policy: "rank-v0" }));
      }
      await log.flushExposures();
      for (let i = ${count} - 1; i >= 0; i--) {
        const result = { ...outcome(i), waitMs:i===1 ? -1 : i, text: "private" };
        log.finishExposure(uuid(i), result);
        result.label = "noise";
        log.finishExposure(uuid(i), outcome(i + 1));
      }
      log.finishExposure(uuid(5000), outcome(0));
      await log.flushExposures();
    })()`);
    await reload();
    await setup();
    assert.deepEqual(await evaluate("read()"), [], "persisted rows require renewed consent");
    await evaluate("start()");
    const complete = await evaluate(`read().then(rows => rows.filter((e, i) =>
      e.eventId === uuid(i) && e.ts === exposure(i).ts && e.pos === i + 1 &&
      e.sid === exposure(i).sid && e.policy === "rank-v9" && e.arm === "A" &&
      e.pExpose === 0.8 && e.choices[0] === "docs.example" && e.probabilities[0] === 0.8 &&
      e.outcome?.activeMs === outcome(i).activeMs && e.outcome.label === outcome(i).label).length)`);
    assert.equal(complete, count);
    assert.deepEqual(await evaluate("inspectDB()"), [count, ...legacy]);
    assert.equal(await evaluate("read(exposure(998).ts).then(rows => rows.length)"), 2);
    assert.equal(await evaluate(`store.personalTxn(session.signal, ["exposures"], "readonly",
      async db => JSON.stringify(await store.idbResult(db.exposures.getAll())).includes("private"))`), false);
    assert.equal(await evaluate("read().then(rows=>rows.find(e=>e.eventId===uuid(5)).outcome.waitMs)"),5);
    assert.equal(await evaluate("read().then(rows=>rows.find(e=>e.eventId===uuid(1)).outcome.waitMs)"),undefined);
    console.log("PASS: IndexedDB v1 upgrade and restart, complete distinct events with outcomes " + complete + "/" + count);

    await evaluate(`
      log.logExposure(exposure(5, { policy: "rank-v0" }));
      log.finishExposure(uuid(5), outcome(6));
      log.logExposure(exposure(1001));
      log.logExposure(exposure(1002));
      log.finishExposure(uuid(1002), outcome(2));
      log.flushExposures();`);
    assert.equal(await evaluate("read().then(rows => rows[5].policy)"), "rank-v9");
    assert.equal(await evaluate("read().then(rows => rows[5].outcome.label)"), "pos");
    assert.deepEqual(await evaluate("read(exposure(1001).ts).then(rows => rows.map(e => e.outcome?.label))"),
      [undefined, "weak_neg"], "only the matching displayed event may be completed");
    await reload();
    await setup();
    await evaluate(`start(); log.finishExposure(uuid(1001), outcome(1)); log.flushExposures()`);
    assert.deepEqual(await evaluate("read(exposure(1001).ts).then(rows => rows.map(e => e.outcome?.label))"),
      ["pos", "weak_neg"]);
    await evaluate(`
      log.logExposure(exposure(1010, { host: "docs.example/path?secret" }));
      log.logExposure(exposure(1011, { choices: ["docs.example", "other.example/?q=secret"] }));
      log.logExposure(exposure(1012, { pExpose: 0 }));
      log.logExposure(exposure(1013, { probabilities: [0.8, 0.8] }));
      log.logExposure(exposure(1014, { pExpose: 0.4 }));
      log.logExposure(exposure(1015, { score: NaN }));
      log.logExposure(exposure(1016, { choices: ["docs.example", "docs.example"] }));
      log.logExposure(exposure(1017, { ts: now + 1 }));
      log.logExposure(exposure(1019, { pos: 0 }));
      log.logExposure(exposure(1022, { sid: "invalid" }));
      log.logExposure(exposure(1023, { eventId: "invalid" }));
      log.logExposure(exposure(1024, { policy: "new-unchecked" }));
      log.logExposure(exposure(1025, { choices: ["docs.example", "a.example", "b.example", "c.example", "d.example", "e.example", "f.example"], probabilities: [1, 0, 0, 0, 0, 0, 0], pExpose: 1 }));
      log.logExposure(exposure(1018, { probabilities: [1, 0], pExpose: 1 }));
      log.finishExposure(uuid(1018), { ...outcome(1), scroll: 2 });
      log.flushExposures()`);
    assert.equal((await evaluate("inspectDB()"))[0], count + 3);
    assert.equal(await evaluate("read().then(rows => rows.at(-1).outcome)"), undefined);
    console.log("PASS: immutable first writes, idempotent per-event completion, validated probabilities and metadata.");

    // At a leap-day boundary the rolling year reaches the preceding February 28.
    await evaluate(`
      window.cutoff = Date.UTC(2027, 1, 28, 12);
      log.logExposure(exposure(1020, { ts: cutoff }));
      log.logExposure(exposure(1021, { ts: cutoff + 1 }));
      log.flushExposures()`);
    assert.equal((await evaluate("inspectDB()"))[0], count + 4);
    await evaluate("now++; log.flushExposures()");
    assert.equal((await evaluate("inspectDB()"))[0], count + 3, "expired rows physically deleted");
    await evaluate("now = Date.UTC(2029, 2, 1); log.flushExposures()");
    assert.deepEqual(await evaluate("inspectDB()"), [0, ...legacy]);

    await evaluate(`
      window.originalPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "exposures") throw new DOMException("quota", "QuotaExceededError");
        return originalPut.apply(this, args);
      };
      log.logExposure(exposure(3));
      log.finishExposure(uuid(3), outcome(3));
      void 0;`);
    assert.equal(await evaluate("log.flushExposures().then(() => false, () => true)"), true);
    assert.equal((await evaluate("inspectDB()"))[0], 0);
    await evaluate("IDBObjectStore.prototype.put = originalPut; log.flushExposures()");
    assert.equal(await evaluate("read().then(rows => rows[0].outcome.activeMs)"), 1503);
    assert.deepEqual(await evaluate("log.readExposures(AbortSignal.abort(), 0)"), []);
    console.log("PASS: twelve calendar months, quota failure rollback and retry.");

    await evaluate(`
      IDBObjectStore.prototype.put = function (...args) {
        const request = originalPut.apply(this, args);
        if (this.name === "exposures") session.abort();
        return request;
      };
      log.logExposure(exposure(4));
      log.flushExposures().catch(() => {});`);
    assert.equal(await evaluate("session.signal.aborted"), true);
    assert.deepEqual(await evaluate("read()"), []);
    await evaluate(`
      IDBObjectStore.prototype.put = originalPut;
      log.logExposure(exposure(5));
      log.finishExposure(uuid(5), outcome(5));
      log.flushExposures();`);
    assert.equal((await evaluate("inspectDB()"))[0], 1, "no old work can leak after reopening");
    await evaluate("window.session = new AbortController(); start(); log.flushExposures()");
    assert.equal(await evaluate("read().then(rows => rows.length)"), 1);
    await evaluate("log.logExposure(exposure(9)); store.erasePersonalStore()");
    await evaluate("log.logExposure(exposure(10)); log.flushExposures().catch(() => {})");
    assert.deepEqual(await evaluate("inspectDB()"), [0, [], undefined, undefined]);
    await reload();
    await setup();
    await evaluate("start(); log.flushExposures()");
    assert.deepEqual(await evaluate("inspectDB()"), [0, [], undefined, undefined]);
    console.log("PASS: in-flight consent revocation, stale-generation fence and full erase.");

    // Replay decisions made by the actual visible-page experiment producer.
    const produced = await evaluate(`(async () => {
      const randomized = new producer.BrowseExperiment(() => 0.1);
      const usual = new producer.BrowseExperiment(() => 0.8);
      const facts = { host:"a.localhost", theme:"dev", band:"core", score:71, state:"flow", origin:"pool" };
      const expected = [];
      for (const [i, experiment] of [randomized, randomized, usual, usual, usual].entries()) {
        now++;
        const proposal = i === 4 ? undefined : experiment.plan(Symbol(), ["b.localhost","a.localhost"], facts.host);
        const event = experiment.present({ ...facts, host: proposal?.host ?? facts.host }, i + 1, i === 3, proposal);
        log.logExposure(event);
        const metrics = producer.measuredOutcome("pos", 51000, 50000, 0.77);
        log.finishExposure(event.eventId, metrics);
        expected.push({ ...event, outcome: metrics });
      }
      await log.flushExposures();
      return [expected, await read()];
    })()`);
    assert.deepEqual(produced[1], produced[0]);
    assert.deepEqual(produced[1].map(e => e.policy), ["draft-v1", "draft-v1", "rank-v9", "independent-v1", "fallback-v1"]);
    assert.deepEqual(await evaluate(`(async () => {
      const pending = read();
      session.abort();
      window.session = new AbortController();
      start();
      return pending;
    })()`), [], "a replacement session cannot complete a stale read");
    assert.equal(await evaluate("read().then(rows => rows.length)"), 5);
    console.log("PASS: current decision producer round-trips, stale readers lose access.");
  }
});
