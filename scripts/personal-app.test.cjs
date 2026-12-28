const assert = require("node:assert/strict");
const {runPersonalHarness} = require("./personal-harness.cjs");

runPersonalHarness({
  modules:{ profile:"src/lib/store.ts", store:"src/lib/personalStore.ts", localSession:"src/lib/personalSession.ts",
    memory:"src/lib/agentMemory.ts", interests:"src/lib/interestDiscovery.ts", policy:"src/lib/crawlClientPolicy.ts" },
  async main({evaluate,reload}) {
    assert.ok(await evaluate(`(() => {
      const old = profile.freshState();
      const newer = {...old,privacyMode:true,privacyRevision:12};
      profile.saveState(newer);
      profile.saveState(old);
      const merged = profile.mergeStateFromStorageEvent(old,JSON.stringify(newer));
      return merged.privacyMode && profile.loadState().privacyMode &&
        !profile.mergeStateFromStorageEvent(merged,JSON.stringify({...old,privacyRevision:13})).privacyMode;
    })()`), "old pending profile saves cannot undo a newer privacy choice");
    await evaluate(`(async()=>{
      const saved = (name,age=0)=>({savedAt:Date.now()-age,site:{
        href:'https://'+name+'.example/',title:'Developer tools',theme:'dev',qualityScore:0.81,
        performance:{lastLoadMs:400,okRate:0.99}
      }});
      await store.personalTxn(new AbortController().signal,["candidates"],"readwrite",async db=>{
        db.candidates.put({version:1,revision:3,rows:[saved("studio"),saved("blocked"),saved("expired",8*86400000)]},"pool");
      });
    })()`);
    await reload();
    await evaluate(`window.playmateDesktop={isDesktop:true};
      window.calls=[];
      const get=Storage.prototype.getItem,open=IDBFactory.prototype.open;
      Storage.prototype.getItem=function(key){ if(key==="playmate-agent-memory-v1")calls.push(key);return get.call(this,key); };
      IDBFactory.prototype.open=function(...args){calls.push("idb");return open.apply(this,args);};
      localSession.suspendPersonalSession();
      memory.buildAgentMemorySnapshot();void 0;`);
    assert.deepEqual(await evaluate("calls"),[]);
    await evaluate(`interests.setInterestBlockedHosts(["blocked.example"]);
      policy.setRealtimeCrawlerClientEnabled(true);
      Promise.all([localSession.resumePersonalMemory(),localSession.restoreCandidatePool()]).then(()=>{})`);
    assert.deepEqual(await evaluate("interests.readInterestCandidates().map(x=>x.href)"),["https://studio.example/"]);
    await evaluate(`localSession.suspendPersonalSession();window.calls.length=0;
      memory.recordAgentMemoryEvent({kind:"search",host:"search",theme:"other",query:"secret",title:"secret",timeOfDay:"morning",scene:"none"});
      memory.buildAgentMemorySnapshot();void 0`);
    assert.deepEqual(await evaluate("interests.readInterestCandidates()"),[]);
    assert.equal(await evaluate("memory.buildAgentMemorySnapshot().episodeCount"),0);
    assert.deepEqual(await evaluate("calls"),[]);
    await evaluate("localSession.clearPersonalData()");
    await reload();
    await evaluate("window.playmateDesktop={isDesktop:true}; policy.setRealtimeCrawlerClientEnabled(true);localSession.restoreCandidatePool()");
    assert.deepEqual(await evaluate("interests.readInterestCandidates()"),[]);
    console.log("PASS: synchronized privacy, no private storage reads, bounded candidate restore, immediate revocation, restart after reset.");
  }
});
