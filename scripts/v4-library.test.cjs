"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {buildSync}=require("esbuild");
const {resolve}=require("node:path");
const src=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
    'export {TaskCycle} from "./cycle/decision";',
    'export {PlatformService} from "./platform/platform";',
    'export {qualifyTrainingBatch,qualifyData,qualifyCheck} from "./cycle/research/filter";',
    'export {inspect} from "./cycle/lab/algorithms";',
    'export {referencePressure} from "./cycle/lab/methods";'
  ].join("\n")},
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",src)(mod,require);
const {TaskCycle,PlatformService}=mod.exports;
const sample=n=>({accepted:n,dismissed:0,failed:0,days:n});
const profile=n=>({persistent:true,research:true,paused:false,level:4,researchSample:sample(n),actions:{flow:sample(n)}});
function scheduler(){
  const jobs=new Map();
  return {cancel:key=>jobs.delete(key),load:()=>0,defer(key,p,work){jobs.set(key,{p,work});return true},
    drain(){
      for(let i=0;i<30;i++){
        const key=[...jobs.keys()].find(x=>x.startsWith("lab:"));
        if(!key)return;
        const {p,work}=jobs.get(key);jobs.delete(key);
        assert.equal(p,4);work(new AbortController().signal);
      }
      assert.fail("研究未按预算结束");
    }};
}

const {setTimeout:delay}=require("node:timers/promises");
async function fixture(t,benchmark=()=>undefined){
  const queue=scheduler(),service=new PlatformService(queue,benchmark);
  t.after(()=>service.reset());
  const state=profile(4),log=[];
  const host={guard(){},sensitive:()=>false,blocked:()=>false,foreground:()=>true,
    feedback:async request=>{
      log.push(request.event);
      return {enabled:true,items:[],platform:structuredClone(state)};
    },read:async()=>({}),id:randomUUID};
  const task=async()=>{
    const taskId=randomUUID();
    const send=(event,args)=>service.handle({action:"platform",taskId,event,...args},host,
      {guard(){},restricted:()=>false});
    const {design}=await send("design",{goal:"按行拆分"});
    const {version,fields}=design;
    const run=(text="PrivateMarker 01\nz   9\n  a    2")=>send("run",{version,inputs:{[fields[0].id]:text}});
    const study=async result=>{
      const grant={version,runId:result.cycle.runId};
      await send("study",grant);
      queue.drain();
      const {study}=await send("studyStatus",grant);
      assert.equal(study.state,"finished");
      return study;
    };
    return {taskId,run,version,send,study};
  };
  return {task,state,log,host};
}
test("LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数",async t=>{
  const {task,log}=await fixture(t),a=await task(),b=await task();
  const baseline=await a.run();
  const report=await a.study(baseline);
  assert.ok(report.verified.includes("RE2"));
  assert.equal((await b.run()).cycle.inventory.study,undefined);
  log.length=0;
  const result=await a.run("b\na");
  const snap=result.cycle.inventory;
  assert.deepEqual(snap.study.revisions,report.revisions);
  assert.equal(snap.version,a.version);
  assert.ok(snap.local>0&&snap.available>=snap.local&&snap.host===0);
  assert.equal(snap.matched,0);
  assert.equal(result.cycle.reused,0);
  assert.equal(snap.costPrepared,true);
  assert.equal(result.cycle.selection,"compute");
  assert.equal(log[0],"read");
  assert.ok(log.indexOf("complete")>0);
  assert.doesNotMatch(JSON.stringify(snap),/PrivateMarker|[0-9a-f]{8}-|weight|sample|tool\.|label|domain|material/);
  const next=await a.run("b\na");
  assert.equal(next.cycle.inventory.study,undefined);
  assert.equal(next.cycle.inventory.matched,1);
  assert.equal(next.cycle.reused,1);
  assert.deepEqual(next.outputs,result.outputs);
});
test("I1 / T7 目录错过首响后只能用本次确认过的许可承接研究，不为此重读宿主",async t=>{
  for(const permitted of [true,false]){
    const {task,host,log,state}=await fixture(t),a=await task();
    const baseline=await a.run();
    const report=await a.study(baseline);
    host.platform={inventory:async()=>{await delay(390);return []},run:assert.fail};
    state.research=permitted;
    log.length=0;
    const turn=await a.run("cold\nwire");
    assert.equal(turn.verified,true);
    assert.equal(turn.cycle.firstWithinBudget,false);
    assert.equal(turn.cycle.finishWithinBudget,true);
    assert.equal(log.filter(x=>x==="read").length,1);
    if(permitted)assert.deepEqual(turn.cycle.inventory.study?.revisions,report.revisions);
    else{
      assert.equal(turn.cycle.inventory.study,undefined);
      assert.equal(turn.cycle.researchReturn,undefined);
    }
  }
});

test("V2 / V3 预读失去授权、样本变化或超时都放弃本次研究成果；晚到读不能复活",async t=>{
  for(const mode of ["off","changed","slow"]){
    const {task,host}=await fixture(t),a=await task();
    const baseline=await a.run();
    await a.study(baseline);
    const previous=host.feedback;
    let pending=true;
    host.feedback=async req=>{
      if(req.event!=="read"||!pending)return previous(req);
      pending=false;
      if(mode==="slow")await delay(125);
      return {enabled:true,items:[],platform:mode==="off"?{...profile(4),research:false}:profile(mode==="changed"?3:4)};
    };
    const response=await a.run("g\nf");
    assert.equal(response.verified,true);
    if(mode==="slow"){
      assert.equal(response.cycle.inventory,undefined);
      assert.equal(response.cycle.evaluation,undefined);
    }else assert.equal(response.cycle.inventory.study,undefined);
    assert.equal(response.cycle.researchReturn,undefined);
    assert.equal(response.cycle.researchUse,undefined);
    if(mode==="slow")await delay(130);
    const next=await a.run("h");
    assert.equal(next.cycle.inventory.study,undefined);
    assert.equal(next.cycle.researchReturn,undefined);
  }
});
test("PREF / LIB → SYS → P0 现场重验的竞争读数、可复用版本影响研究次序，撤销后不复用",async t=>{
  let active=true;
  const record={label:"opportunity",release:7,preferred:"hybrid",ready:true};
  const {task}=await fixture(t,()=>active?record:undefined);
  const unit=await task(),first=await unit.run();
  assert.deepEqual(first.cycle.inventory.model,record);
  const baseline=await unit.study(first);
  assert.ok(baseline.factors.includes("prepared-route"));
  assert.ok(baseline.factors.includes("opportunity"));
  const second=await unit.run();
  active=false;
  const following=await unit.study(second);
  assert.equal(following.factors.includes("prepared-route"),false);
  assert.equal(following.factors.includes("opportunity"),false);
  assert.ok(following.factors.includes("admitted-method"));
  assert.notDeepEqual(baseline.priority,following.priority);
  assert.equal((await unit.run()).cycle.inventory.model,undefined);
});
