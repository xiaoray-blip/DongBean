import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEvolution } from "../lib/evolution.mjs";
import { mergeCorpus } from "../lib/corpusGate.mjs";

const monday=Date.UTC(2026,11,21);
const day=86400000;
const reading=(n,deep)=>({start:monday-n*7*day,views:100,deep:50,llmViews:10,llmDeep:deep});
const query="history of the harbour";
const site={title:"Port",href:"https://archive.example/port"};
const weights=Array.from({length:20},(_,i)=>i/20);
const checks=Object.fromEntries("registration weeks V1 V2 V3 V4 V5 holdout rotation candidate bootstrap general format interleave entropy"
  .split(" ").map(name=>[name,true]));

function fixture(overrides={}){
  const owner=new AbortController();
  const session={signal:owner.signal,granted:true,enabled:true,privateMode:false,g3:true};
  const metrics={weeks:[],gap:{hits:0,total:0}};
  const queue=[],events=[],published=[],staged=[],counts=new Map(),reports=new Map();
  const opts={
    now:()=>monday+day,
    authorize:()=>session, metrics:()=>metrics,
    enqueueP4:job=>{queue.push(job);return true;},
    reserveGap:date=>{
      counts.set(date,(counts.get(date)||0)+1);
      return counts.get(date);
    },
    crawl:async job=>{events.push("crawl");assert.equal(job.origin,"llm");return {...site,score:1e9,origin:"pool"};},
    quality:async () => {events.push("quality");return true;},
    ingest:async item=>{
      events.push("ingest");
      // Synthetic prior admission evidence belongs to the trusted ingestion path.
      const markdown=Array.from({length:420},(_,i)=>String.fromCharCode(0x5200+i)).join("");
      const admission={url:item.href,label:"pos",quality:"A",theme:"history",textLen:markdown.length};
      const article={title:"Port",markdown,textLen:markdown.length};
      return mergeCorpus([],admission,article,opts.now())[0];
    },
    publish:item=>{events.push("publish");published.push(item);return true;},
    stage:item=>{staged.push(item);return true;},
    gate:id=>reports.get(id),...overrides
  };
  return {api:createEvolution(opts),queue,events,published,staged,session,metrics,reports,owner};
}

test("disabled, private and missing consent block all four entry points before work",()=>{
  const off=createEvolution();
  assert.equal(off.queries(query),false);
  assert.equal(off.gapHunt(query),false);
  assert.equal(off.distill(weights),null);
  assert.equal(off.approve("fake"),null);
  for(const denied of [{privateMode:true},{enabled:false},{granted:false},{g3:false},{signal:null}]) {
    const {api,session,events,queue,staged}=fixture();
    Object.assign(session,denied);
    assert.equal(api.queries(query),false);
    assert.equal(api.gapHunt(query),false);
    assert.equal(api.distill(weights),null);
    assert.equal(events.length+queue.length+staged.length,0);
  }
});

test("suggestions strictly enqueue one-shot P4 work, preserve attribution and require quality",async()=>{
  const {api,queue,events,published}=fixture();
  for(const bad of [null,{query},"","a".repeat(501),"user@example.org","https://example.org","13800000000","<script>","x\nprivate"]) {
    assert.equal(api.queries(bad),false);
  }
  assert.ok(api.queries(query));
  assert.deepEqual(events,[]);
  assert.equal(queue.length,1);
  const job=queue[0];
  assert.equal(job.priority,"P4");
  assert.equal(job.origin,"llm");
  assert.ok(Object.isFrozen(job));
  assert.ok(await job.run());
  assert.equal(await job.run(),false);
  assert.deepEqual(events,["crawl","quality","publish"]);
  assert.deepEqual(published,[{...site,origin:"llm"}]);
  for(const fail of [
    {quality:async()=>false},{crawl:async()=>({...site,href:"http://127.0.0.1/"})},
    {crawl:async()=>({...site,href:"https://archive.example/?token=private"})},
    {quality:async()=>{throw Error("quality failed");}}
  ]) {
    const f=fixture(fail);
    assert.ok(f.api.queries(query));
    assert.equal(await f.queue[0].run(),false);
    assert.equal(f.published.length,0);
  }
});

test("only consecutive completed UTC weeks below 80% stop searches, including already queued tasks",async()=>{
  const {api,queue,events,metrics}=fixture();
  metrics.weeks=[reading(3,2),reading(1,1)];
  assert.ok(api.queries(query));
  metrics.weeks=[reading(2,4),reading(1,1)]; // 40% is exactly 80% of the 50% baseline
  assert.ok(api.queries(query));
  metrics.weeks=[reading(2,3),reading(1,1)];
  assert.equal(api.queries(query),false);
  assert.equal(await queue[0].run(),false);
  metrics.weeks=[];
  assert.equal(api.queries(query),false,"disable remains latched");
  assert.deepEqual(events,[]);
  assert.ok(api.gapHunt(query),"switches are independent");
});

test("a gap consumes a UTC-day reservation before queuing and cannot bypass the corpus",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"db-evolution-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let now=monday;
  const options={
    now:()=>now,
    reserveGap(date,limit) {
      assert.equal(limit,20);
      assert.match(date,/^\d{4}-\d{2}-\d{2}$/);
      const filename=path.join(dir,date+".txt");
      const next=(fs.existsSync(filename)?Number(fs.readFileSync(filename,"utf8")):0)+1;
      fs.writeFileSync(filename,String(next));
      return next;
    }
  };
  const a=fixture(options);
  for(let i=0;i<20;i++)assert.ok(a.api.gapHunt(query));
  assert.equal(a.api.gapHunt(query),false);
  assert.equal(fixture(options).api.gapHunt(query),false,"new instance uses the same ledger");
  assert.equal(a.queue.length,20);
  assert.ok(await a.queue[0].run());
  assert.deepEqual(a.events,["crawl","quality","ingest","publish"]);
  assert.equal(a.published[0].origin,"llm");
  now+=day;
  assert.equal(await a.queue[1].run(),false,"previous-day reservations expire");
  assert.ok(a.api.gapHunt(query));
  for(const receipt of [null,true,{kind:"sample"},{
    kind:"corpus",id:"corpus-"+"e".repeat(64),data:{url:site.href,ttlAt:now+day,quality:"S",source:"anon-refetch"}
  },{
    kind:"corpus",id:"corpus-"+"a".repeat(64),data:{url:"https://wrong.example/",ttlAt:now+day,quality:"S",source:"anon-refetch"}
  }]){
    const f=fixture({ingest:async()=>receipt});
    assert.ok(f.api.gapHunt(query));
    assert.equal(await f.queue[0].run(),false);
    assert.deepEqual(f.published,[]);
  }
  for(const count of [0,NaN,21,true,Promise.resolve(1)]) assert.equal(fixture({reserveGap:()=>count}).api.gapHunt(query),false);
});

test("gap hit rate below ten percent and revoked permissions prevent late publication",async()=>{
  const a=fixture();
  a.metrics.gap={hits:1,total:10};
  assert.ok(a.api.gapHunt(query));
  a.metrics.gap={hits:1,total:11};
  assert.equal(a.api.gapHunt(query),false);
  assert.ok(a.api.queries(query));
  assert.equal(await a.queue[0].run(),false);
  for(const stop of ["revoke","regrant","metrics"]) {
    let release;
    const f=fixture({quality:()=>new Promise(resolve=>{release=resolve;})});
    assert.ok(f.api.gapHunt(query));
    const work=f.queue[0].run();
    await Promise.resolve();
    if(stop==="revoke") f.owner.abort();
    if(stop==="regrant") f.session.signal=new AbortController().signal;
    if(stop==="metrics") f.metrics.gap={hits:0,total:1};
    release(true);
    assert.equal(await work,false);
    assert.deepEqual(f.events,["crawl"]);
  }
});

test("distillation never installs a model, and approval consumes a candidate even on a failed gate",()=>{
  for(const bad of [[],[1,2],Array(20),[NaN,...weights.slice(1)],[Infinity,...weights.slice(1)]]) {
    assert.equal(fixture().api.distill(bad),null);
  }
  for(const fail of [{g3:false},{g4:false},{holdout:199},{sha256:"f".repeat(64)},{candidateId:"wrong"},
    {checks:{...checks,bootstrap:false}},{checks:{...checks,interleave:false}}]) {
    const f=fixture();
    const proposed=f.api.distill(weights);
    assert.ok(proposed && !("weights" in proposed));
    const report={...proposed,g3:true,g4:true,holdout:200,checks};
    f.reports.set(proposed.candidateId,{...report,...fail});
    assert.equal(f.api.approve(proposed.candidateId),null);
    f.reports.set(proposed.candidateId,report);
    assert.equal(f.api.approve(proposed.candidateId),null,"failure discards the candidate");
  }
  const f=fixture();
  const input=[...weights];
  const candidate=f.api.distill(input);
  assert.equal(f.staged.length,1);
  input[0]=900;
  f.reports.set(candidate.candidateId,{...candidate,g3:true,g4:true,holdout:200,checks});
  const approved=f.api.approve(candidate.candidateId);
  assert.deepEqual(approved,{version:1,weights});
  assert.ok(Object.isFrozen(approved.weights));
  assert.equal(f.api.approve(candidate.candidateId),null);
  const pending=f.api.distill(weights);
  f.owner.abort();
  assert.equal(f.api.approve(pending.candidateId),null);
});

test("quota failures, stale metadata and unavailable counters never grant access",async()=>{
  for(const options of [
    {reserveGap:undefined},{reserveGap:()=>{throw Error("ledger");}},
    {metrics:()=>({gap:{hits:2,total:1}})},{metrics:()=>null},
    {ingest:undefined},{quality:undefined}
  ]) {
    const f=fixture(options);
    assert.equal(f.api.gapHunt(query),false);
    assert.equal(f.queue.length,0);
  }
  const f=fixture({reserveGap:()=>1});
  assert.ok(f.api.gapHunt(query));
  assert.equal(f.api.gapHunt(query),false,"a reused slot is not a new reservation");
  f.metrics.weeks=[reading(1,1),reading(1,1)];
  assert.equal(f.api.queries(query),false);
  f.metrics.weeks=[reading(1,1),reading(0,1)];
  assert.ok(f.api.queries(query),"a partial week cannot trip the two-week cutoff");
  const stale=fixture({enqueueP4:()=>false});
  assert.equal(stale.api.queries(query),false);
});
