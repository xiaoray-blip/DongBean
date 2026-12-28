const assert = require("node:assert/strict");
const { runPersonalHarness } = require("./personal-harness.cjs");

runPersonalHarness({
  modules: { memory: "src/lib/agentMemory.ts", store: "src/lib/personalStore.ts" },
  async main({ evaluate, reload }) {
    async function setup() {
      await evaluate(`
        window.controller = new AbortController();
        window.start = () => memory.startMemoryStorage(controller.signal);
        window.readDB = fn => store.personalTxn(new AbortController().signal, ["episodes","meta"], "readonly", fn);
        window.saved = () => readDB(db => Promise.all([
          store.idbResult(db.episodes.index("timestamp").getAll()),
          store.idbResult(db.meta.get("memory"))
        ]));
        window.key = "playmate-agent-memory-v1";
        window.now = Date.now();
        window.episode = i => ({
          id:"item-" + i, kind:"like", theme:"dev", host:"h" + i + ".example", title:"Entry " + i,
          dwellMs:1000, engaged:false, valence:0.95, importance:0.9, timeOfDay:"morning",
          scene:"win_work", timestamp:now-10000+i, accessCount:0, lastRecalledAt:now-10000+i
        });
        window.legacy = items => JSON.stringify({
          version:1, episodes:items, updatedAt:now,
          facts:[{id:"favorite", text:"Programming", category:"interest", confidence:0.8, updatedAt:now}],
          recentSearches:[{query:"typescript", timestamp:now}]
        });
        window.snapshot = () => memory.buildAgentMemorySnapshot(now);
        window.add = i => memory.recordAgentMemoryEvent({...episode(i), now:now+i});
        window.idle = [];
        window.requestIdleCallback = fn => idle.push(fn);
        window.runIdle = () => idle.splice(0).forEach(fn=>fn());
        void 0;`);
    }
    await setup();
    // Simulate a successful put with the wrong document, not just a thrown write.
    await evaluate(`
      window.backup = legacy([episode(2), episode(1), {...episode(1),timestamp:now-12000,title:"older"}]);
      localStorage.setItem(key, backup);
      window.put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(row,k) {
        return put.call(this,this.name === "episodes" ? {...row, title:"mismatch"} : row,k);
      };
      start()`);
    assert.deepEqual(await evaluate("saved()"), [[], undefined], "mismatched copy must roll back including marker");
    assert.equal(await evaluate("localStorage.getItem(key)===backup"), true);
    assert.equal(await evaluate("snapshot().episodeCount"), 2, "fallback should keep usable memory");
    await evaluate(`
      IDBObjectStore.prototype.put = function(row,k) {
        return put.call(this,row,this.name==="episodes" ? k+"-misplaced" : k);
      };
      memory.flushMemoryStorage()`);
    assert.deepEqual(await evaluate("saved()"), [[], undefined], "verify primary keys as well as row values");
    await evaluate("IDBObjectStore.prototype.put = put; memory.flushMemoryStorage()");
    const [rows, meta] = await evaluate("saved()");
    assert.deepEqual(rows, await evaluate("[episode(1),episode(2)]"));
    assert.equal(meta.migrated, true);
    assert.equal(meta.version, 2);
    assert.deepEqual(meta.facts, await evaluate("JSON.parse(backup).facts"));
    assert.deepEqual(meta.recentSearches, await evaluate("JSON.parse(backup).recentSearches"));

    await evaluate('localStorage.setItem(key, legacy([episode(99)]).replace("typescript", "obsolete"))');
    await reload();
    await setup();
    await evaluate(`
      window.get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function(k) {
        if (this.name === "meta" && k === "memory") throw new Error("temporarily unavailable");
        return get.call(this,k);
      };
      start()`);
    assert.deepEqual(await evaluate("[snapshot().episodeCount,snapshot().recentSearches]"),
      [0, []], "inaccessible migration state must not revive an obsolete backup");
    await evaluate("IDBObjectStore.prototype.get = get; memory.flushMemoryStorage()");
    assert.deepEqual(await evaluate("[snapshot().episodeCount,snapshot().memoryFacts,snapshot().recentSearches]"),
      [2, ["Programming"], ["typescript"]], "a stale backup cannot be imported twice");
    await evaluate(`
      window.writes = [];
      window.put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(row,k) {
        if (this.name === "episodes") writes.push(k);
        return put.call(this,row,k);
      };
      add(1); memory.flushMemoryStorage()`);
    assert.deepEqual(await evaluate("writes"), ["item-1"], "updates touch only the merged episode");
    await evaluate(`
      IDBObjectStore.prototype.put = function(row,k) {
        if (this.name === "episodes") throw new DOMException("quota","QuotaExceededError");
        return put.call(this,row,k);
      };
      add(3); memory.flushMemoryStorage()`);
    assert.equal(await evaluate("snapshot().episodeCount"), 3);
    assert.equal((await evaluate("saved()"))[0].length, 2);
    await evaluate("IDBObjectStore.prototype.put=put; memory.flushMemoryStorage()");
    assert.equal((await evaluate("saved()"))[0].length, 3);
    await evaluate(`
      memory.suspendMemoryStorage(); runIdle(); add(4);
      memory.clearAgentMemory(); store.erasePersonalStore()`);
    await reload();
    await setup();
    await evaluate(`
      localStorage.setItem(key, legacy(Array.from({length:5000}, (_,i)=>episode(i)).reverse()));
      window.loading = start();
      add(7000);
      loading.then(() => memory.flushMemoryStorage())`);
    const summary = `saved().then(([rows])=>[rows.length,rows[0].id,rows.at(-1).host,new Set(rows.map(x=>x.id)).size])`;
    assert.deepEqual(await evaluate(summary), [5000, "item-1", "h7000.example", 5000]);
    assert.equal(await evaluate("snapshot().episodeCount"), 5000);
    await reload();
    await setup();
    await evaluate(`
      window.reads = 0;
      window.get = IDBObjectStore.prototype.get;
      window.all = IDBObjectStore.prototype.getAll;
      window.indexAll = IDBIndex.prototype.getAll;
      IDBObjectStore.prototype.get = function(k) {
        if(this.name==="episodes") reads++;
        return get.call(this,k);
      };
      IDBObjectStore.prototype.getAll = function(...args) {
        if(this.name==="episodes") reads += args[1] ?? Infinity;
        return all.apply(this,args);
      };
      IDBIndex.prototype.getAll = function(...args) {
        if(this.objectStore.name==="episodes") reads += args[1] ?? Infinity;
        return indexAll.apply(this,args);
      };
      start()`);
    assert.equal(await evaluate("reads"), 200, "reload should keep the old hot window size");
    await evaluate(`
      IDBObjectStore.prototype.get = get;
      IDBObjectStore.prototype.getAll = all;
      IDBIndex.prototype.getAll = indexAll; void 0;`);
    assert.deepEqual(await evaluate(summary), [5000, "item-1", "h7000.example", 5000]);
    assert.equal(await evaluate("snapshot().episodeCount"), 5000);
    await evaluate("add(7001);controller.abort();runIdle();add(7002);memory.flushMemoryStorage()");
    assert.deepEqual(await evaluate("[snapshot().episodeCount,snapshot().memoryFacts,snapshot().recentSearches]"), [0, [], []]);
    assert.deepEqual(await evaluate(summary), [5000, "item-1", "h7000.example", 5000]);
    console.log("PASS: verified migration, atomic retry, per-id deltas, pending hydration, 5000-entry roll and suspension.");
  }
});
