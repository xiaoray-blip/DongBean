const {runPersonalHarness} = require("./personal-harness.cjs");
const assert = require("node:assert/strict");

runPersonalHarness({
  modules:{store:"src/lib/personalStore.ts"},
  async main({evaluate, reload}) {
    async function setup() {
      await evaluate(`
        window.signal = new AbortController();
        window.run = (action, mode="readwrite") =>
          store.personalTxn(signal.signal, ["candidates","episodes","meta"],mode,action);
        window.load = () => run(async db => Promise.all([
          store.idbResult(db.candidates.get("pool")),
          store.idbResult(db.episodes.index("timestamp").getAll()),
          store.idbResult(db.meta.get("memory"))
        ]), "readonly");
        void 0;`);
    }
    await setup();
    const committed = [1,[{timestamp:10}],"yes"];
    await evaluate(`run(async db=>{
      db.candidates.put(1,"pool");
      db.episodes.put({timestamp:10},"entry");
      db.meta.put("yes","memory");
    })`);
    await reload();
    await setup();
    assert.deepEqual(await evaluate("load()"),committed);
    for(const interrupt of ['throw Error("simulated partial write")','signal.abort()']){
      assert.equal(await evaluate(`run(async db=>{
        db.candidates.put(2,"pool");
        db.meta.clear();
        await store.idbResult(db.episodes.clear());
        ${interrupt}
      }).then(()=>false,()=>true)`),true);
      await reload();
      await setup();
      assert.deepEqual(await evaluate("load()"),committed);
    }
    await evaluate(`Promise.all(Array.from({length:20},()=>run(async db=>{
      const revision=await store.idbResult(db.candidates.get("pool"));
      db.candidates.put(revision+1,"pool");
    })))`);
    assert.equal((await evaluate("load()"))[0],21);
    await evaluate("store.erasePersonalStore()");
    assert.equal(await evaluate("run(async db=>db.meta.put('late','memory')).then(()=>false,()=>true)"),true);
    await reload();
    await setup();
    assert.deepEqual(await evaluate("load()"),[undefined,[],undefined]);
    await evaluate("run(async db=>{ db.meta.put('stale','memory'); })");
    await evaluate("localStorage.setItem('dongbean-personal-erase-v1','pending:old')");
    await reload();
    await setup();
    assert.equal(await evaluate("load().then(()=>false,()=>true)"),true);
    await evaluate("store.recoverPersonalStore()");
    await setup();
    assert.deepEqual(await evaluate("load()"),[undefined,[],undefined]);
    console.log("PASS: file origin restart, rollback on exception or privacy revocation, serialized updates, full reset.");
  }
});
