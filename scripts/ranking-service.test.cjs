const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {createRankingService}=require("../electron/ranking.cjs");
const lib=path.resolve(__dirname,"../server/lib");
function sample(sid,host,pos=true){
  return {eventId:randomUUID(),sid,host,theme:"dev",ts:Date.now(),ready:true,pExpose:0.5,
    anchors:["476f6c64656e726f"],label:pos?"strong_pos":"strong_neg",
    features:{score:pos?42:68,interest:55,intent:pos?97:2,quality:80,loading:55,freshness:95,
      exploration:7,negative:0,fatigue:0,liveBoost:0,hostNorm:0.5,anchorMatch:1,band:"core",state:"flow",hour:8}};
}
function setup(opts={}){
  let rows=[],owner;
  const controller={
    capture(ts){return Number.isSafeInteger(ts)&&ts<=Date.now()?owner?.signal:null},
    read(token){assert.equal(token,owner?.signal);return structuredClone(rows);},
    replace(token,data){assert.equal(token,owner?.signal);rows=structuredClone(data);}
  };
  const svc=createRankingService({lib,controller,idleMs:12,...opts});
  return {svc,rows:()=>rows,grant(){owner=new AbortController();},revoke(){owner.abort();owner=undefined;}};
}
test("no permission, unknown actions, opt-out and new swipe cancel offline tasks",async()=>{
  const f=setup();
  const s=sample(randomUUID(),"a.example.org");
  assert.equal(await f.svc.offer(s),false);
  assert.equal(await f.svc.run("status"),null);
  f.grant();
  assert.equal(await f.svc.run("activate"),null);
  assert.equal(await f.svc.offer({...s,ready:false}),false);
  assert.equal(await f.svc.offer({...s,ts:Date.now()+50000}),false);
  assert.equal(await f.svc.offer(s),true);
  f.revoke();
  f.grant();
  assert.equal((await f.svc.run("status")).samples,0);
  const work=f.svc.run("train");
  f.svc.defer();
  assert.equal(await work,null);
  assert.equal(f.rows().length,0);
});
test("deduplicated pair references, no page text, and a strict 50 train-pair floor",async()=>{
  const f=setup();f.grant();
  const sid=randomUUID();
  const a=sample(sid,"red.example.org");
  assert.ok(await f.svc.offer(a));
  assert.equal(await f.svc.offer(a),false);
  const b=sample(sid,"blue.example.org",false);
  assert.ok(await f.svc.offer(b));
  const stats=await f.svc.run("train");
  assert.equal(stats.samples,2);
  assert.equal(stats.train+stats.holdout,1);
  assert.equal(stats.trained,false);
  const pair=f.rows().find(r=>r.kind==="pair");
  assert.deepEqual(pair.hosts.sort(),[a.host,b.host].sort());
  assert.equal(JSON.stringify(pair).includes("features"),false);
  assert.equal(f.rows().some(r=>r.kind==="adapter"),false);
  assert.equal(await f.svc.offer(b),true);
  assert.equal((await f.svc.run("status")).samples,2);
});
test("only explicit fitting persists an offline candidate, and discard leaves samples intact",async()=>{
  const f=setup();f.grant();
  for(let i=0;i<100;i++){
    const sid=randomUUID();
    assert.ok(await f.svc.offer(sample(sid,"left"+i+".example.org")));
    assert.ok(await f.svc.offer(sample(sid,"right"+i+".example.org",false)));
    if(i%10===9)await f.svc.run("status");
  }
  const report=await f.svc.run("status");
  assert.equal(report.samples,200);
  assert.equal(report.train+report.holdout,100);
  assert.equal(report.trained,false);
  assert.ok(report.train>=50);
  const result=await f.svc.run("train");
  assert.equal(result.trained,true);
  assert.equal(result.accuracy,1);
  assert.equal(result.baseline,0);
  assert.equal("model" in result,false);
  const model=f.rows().find(r=>r.kind==="adapter");
  assert.equal(model.data.alpha,0);
  assert.deepEqual(model.hosts,[]);
  assert.deepEqual(await f.svc.run("status"),result);
  const discarded=await f.svc.run("discard");
  assert.equal(discarded.trained,false);
  assert.equal(discarded.samples,200);
  assert.equal(f.rows().some(r=>r.kind==="adapter"),false);
});

test("the encrypted window can reach 200 holdout pairs while preserving the small offline batch limit",async()=>{
  const {runWorker}=require("../electron/learningWorker.cjs");
  const {createVault}=require("../electron/learningVault.cjs");
  const {curatePairs}=await import("../server/lib/curator.mjs");
  const samples=[];
  for(let i=0;i<3000;i++){
    const sid=randomUUID();
    samples.push(sample(sid,"blue"+i+".example.org"),sample(sid,"red"+i+".example.org",false));
  }
  assert.deepEqual(curatePairs(samples),[]);
  const result=await runWorker(lib,"rankingWorker.mjs",{action:"status",rows:[],batch:samples,now:Date.now()},new AbortController().signal);
  assert.equal(result.report.samples,6000);
  assert.equal(result.report.train+result.report.holdout,3000);
  assert.ok(result.report.holdout>=200);
  const {randomBytes}=require("node:crypto");
  const handles=new Map();
  const safeStorage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>"gnome_libsecret",
    encryptString(value){const b=randomBytes(32);handles.set(b.toString("hex"),value);return b},
    decryptString(value){return handles.get(value.toString("hex"))}};
  const fs=require("node:fs"),os=require("node:os");
  const base=fs.realpathSync(os.tmpdir());
  const directory=fs.mkdtempSync(path.join(base,"dongbean-window-"));
  try {
    const vault=createVault({directory,safeStorage});
    vault.replace(result.rows);
    assert.equal(vault.status().counts.pair,3000);
    console.log("Holdout capacity",result.report.holdout,"Vault bytes",vault.status().bytes);
    vault.removeHost("example.org");
    assert.deepEqual(vault.read(),[]);
  } finally {
    assert.equal(path.dirname(fs.realpathSync(directory)),base);
    assert.match(path.basename(directory),/^dongbean-window-[a-zA-Z0-9_-]{6}$/);
    fs.rmSync(directory,{recursive:true,force:true});
  }
});
