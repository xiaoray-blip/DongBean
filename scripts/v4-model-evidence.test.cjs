"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const path=require("node:path");
const code=require("esbuild").buildSync({
  stdin:{resolveDir:path.resolve("src/lib/service"),contents:[
    'export {Allocator} from "./adaptive/allocator";',
    'export {createServiceAgent} from "../serviceAgent";',
    'export {ExecutionTrace} from "./adaptive/delivery";',
    'export {suites} from "./adaptive/assessment";',
    'export {makeServiceRecipe} from "./adaptive/programs";',
    'export {PlatformService} from "./platform/platform";',
    'export {sceneTime} from "./cycle/sceneTime";',
    'export {serviceInventory} from "./cycle/library";'
  ].join("\n")},bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const rules=["trim","compact","unique"];
const material=" 首  行\n首 行\n末行 ";
const goal="去除首尾空格，再合并连续空格，再去重";
function fixture(t){
  // Advance only the monotonic clock charged to the real, verified pure
  // operation. No sleeps, bypassed validators or additional model calls.
  let now=10;
  const clock={now:()=>now};
  const m={exports:{}};
  new Function("module","exports","require","performance",code)(m,m.exports,require,clock);
  const {Allocator,suites,PlatformService,makeServiceRecipe,serviceInventory}=m.exports;
  const jobs=new Map();
  let reads=0;
  const scheduler={load:()=>{reads++;return 0},cancel:key=>jobs.delete(key),defer(key,p,run){
    jobs.set(key,{p,run});return true;
  }};
  const drain=async()=>{
    const job=jobs.get("compete:create");
    jobs.delete("compete:create");
    assert.equal(job?.p,4);
    await job.run(new AbortController().signal);
  };
  const allocator=new Allocator(scheduler);
  const read=()=>allocator.verifiedPreference("create",host,new AbortController().signal,now+45);
  const service=new PlatformService(scheduler,(kind,h,signal,until)=>allocator.verifiedPreference(kind,h,signal,until));
  t.after(()=>{service.reset();allocator.reset()});
  const state={version:"private-v1",allowed:true,modelMs:0,blocked:false};
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  const profile={level:4,persistent:true,paused:false,research:true,researchSample:sample,actions:{flow:sample}};
  const calls=[],attempts=[];
  const host={guard(){},blocked:()=>state.blocked,foreground:()=>true,id:randomUUID,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,items:[],platform:structuredClone(profile)}),
    assess:async engine=>{
      assert.equal(engine,"tools");
      const version=state.version;
      return {identity:version,source:"local",budget:2,current:async()=>state.allowed&&version===state.version,
        ask:async(_,raw)=>{
          assert.doesNotMatch(raw,/首  行|末行|private-v/);
          calls.push(JSON.parse(raw).phase);
          now+=state.modelMs;
          return JSON.stringify(JSON.parse(raw).phase==="program"?{prepare:[rules]}:
            Object.fromEntries(["prepare","finish"].map(k=>[k,[suites.create[k].easy[1],suites.create[k].hard[1]]])));
        }};
    }};
  const access={guard(){},restricted:host.blocked};
  const run=async(duration,window=20,options={})=>{
    const args={kind:"create",rules,text:material};
    const recipe=makeServiceRecipe(args),impl=recipe.execute;
    const task={...recipe,...options.recipe,execute(...args){
      const output=impl(...args);
      if(args[0].prepare){attempts.push("candidate");now+=duration}
      else attempts.push("control");
      return output;
    }};
    const context=Object.defineProperties({host,...access,deadline:now+window},Object.getOwnPropertyDescriptors(options.ctx??{}));
    const result=await allocator.run("create",suites.create,task,context);
    assert.equal(result.value.verified,true);
    assert.equal(result.value.result.output,"首 行\n末行");
    return result.allocation;
  };
  const module=async(objective=goal,pace="")=>{
    const taskId=randomUUID();
    const invoke=(event,args)=>service.handle({action:"platform",event,taskId,...args},host,access);
    const d=(await invoke("design",{goal:objective})).design;
    assert.ok(d,objective);
    const result=await invoke("run",{version:d.version,goal:pace,inputs:{[d.fields[0].id]:material}});
    assert.equal(result.verified,true);
    return {result,design:d,invoke,ticket:{version:d.version,runId:result.cycle.runId}};
  };
  const timing=()=>m.exports.sceneTime("create",{entered:now,restricted:false},scheduler,{steps:2});
  return {runtime:m.exports,allocator,state,host,access,calls,attempts,read,run,module,serviceInventory,drain,timing,
    loads:()=>reads,advance:ms=>now+=ms};
}

test("MODEL measures only repeated verified execution, respects the faster observation and allows recovery without inference",async t=>{
  const f=fixture(t);
  const first=await f.run(35);
  assert.ok(first.candidateId);
  assert.equal(first.execution.timing,undefined);
  const one=await f.run(33);
  assert.equal(one.execution.timing,"overrun");
  const two=await f.run(26);
  assert.equal(two.execution.timing,"overrun");
  const held=await f.run(1,25);
  assert.equal(held.execution.timing,"deferred");
  assert.equal(held.execution.candidateAttempts,0);
  assert.equal(held.execution.controlAttempts,1);
  assert.equal(held.execution.candidateFailures,0);
  assert.equal(held.mode,"tool");
  assert.equal(f.allocator.benchmark("create"),undefined);
  assert.ok(held.steps.every(step=>step.passed===step.total));
  const recovered=await f.run(2,27);
  assert.equal(recovered.candidateId,first.candidateId);
  assert.equal(recovered.execution.timing,undefined);
  assert.equal((await f.run(4)).candidateId,first.candidateId);
  assert.deepEqual(f.attempts,["candidate","candidate","candidate","control","candidate","candidate"]);
  assert.deepEqual(f.calls,["assessment","program"]);
});

test("MODEL D2 limits only optional comparisons for an exact live list workflow without changing its verification or deadline",async t=>{
  const f=fixture(t);
  await f.run(2);
  const prior=await f.module();
  assert.equal(prior.result.cycle.depth,"compare");
  await f.run(32);await f.run(29);
  const live=await f.module();
  assert.equal(live.result.cycle.depth,"light");
  assert.equal(live.result.cycle.inventory.model.timing,"limited");
  assert.equal(live.result.cycle.inventory.model.ready,false);
  assert.equal(live.result.cycle.inventory.model.label,undefined);
  assert.equal(live.result.cycle.firstMs,prior.result.cycle.firstMs);
  assert.equal(live.result.cycle.finishMs,prior.result.cycle.finishMs);
  assert.deepEqual(Object.values(live.result.outputs),Object.values(prior.result.outputs));
  const explicit=await f.module(goal,"质量优先");
  assert.equal(explicit.result.cycle.depth,"deep");
  const other=await f.module("去除首尾空格，再去重");
  assert.equal(other.result.cycle.depth,"compare");
  assert.equal(other.result.cycle.inventory.model.timing,undefined);
  const forced=await f.run(1,20,{ctx:{preferReuse:true}});
  assert.equal(forced.execution.timing,undefined);
  assert.equal(forced.execution.candidateAttempts,1);
  assert.equal((await f.module()).result.cycle.depth,"compare");
  assert.equal(f.calls.length,2);
});

test("MODEL SYS real evidence is scoped, passive, short lived and a copied hint grants nothing",async t=>{
  const f=fixture(t);
  await f.run(1);await f.run(35);await f.run(33);
  const service=await f.module(),d=service.design;
  const read=await f.read();
  const view=hint=>f.serviceInventory(d,new Map(),0,false,hint).model;
  assert.equal(view(read).timing,"limited");
  assert.equal(view(structuredClone(read)).timing,undefined);
  for(const alter of [
    changed=>{changed.repeat=true},
    changed=>{changed.steps[0].columns=["first"]},
    changed=>{changed.steps[2].from=[changed.fields[0].id]},
    changed=>{[changed.steps[1].op,changed.steps[2].op]=[changed.steps[2].op,changed.steps[1].op]}
  ]){
    const changed=structuredClone(d);
    alter(changed);
    assert.equal(f.serviceInventory(changed,new Map(),0,false,read).model.timing,undefined);
  }
  assert.doesNotMatch(JSON.stringify(service.result.cycle.inventory),/private-v|首  行|末行|create-v2|executionMs/);
  const {study}=await service.invoke("study",service.ticket);
  assert.ok(!study.factors.includes("rejected"));
  assert.ok(!study.factors.includes("prepared-route"));
  assert.equal((await f.run(1)).execution.timing,"deferred");
  assert.equal((await f.module()).result.cycle.inventory.model.timing,"limited");
  f.advance(60_001);
  assert.equal(view(read).timing,undefined);
  assert.equal((await f.module()).result.cycle.depth,"compare");
  assert.equal((await f.run(1)).execution.candidateAttempts,1);
  assert.equal(f.calls.length,2);
});

test("MODEL X1 changing the live edition, permission, compiler or capability invalidates old timing evidence",async t=>{
  for(const change of ["version","permission","compiler","capability","withdraw","reset"]){
    const f=fixture(t);
    const first=await f.run(1);await f.run(33);await f.run(30);
    const read=await f.read();
    const {design}=await f.module();
    const view=()=>f.serviceInventory(design,new Map(),0,false,read).model;
    assert.equal(view().timing,"limited",change);
    const recipe={};
    if(change==="version"||change==="permission"){
      if(change==="version")f.state.version="private-v2";
      else f.state.allowed=false;
      assert.equal(await f.read(),undefined);
      f.state.allowed=true;
    }else if(change==="compiler")recipe.compile=()=>undefined;
    else if(change==="capability")recipe.capability={revision:"new-local",steps:[]};
    else if(change==="withdraw")assert.ok(f.allocator.discard("create",first.candidateId));
    else f.allocator.reset();
    const actual=await f.run(1,20,{recipe});
    assert.equal(view().timing,undefined,change);
    assert.equal(actual.execution?.timing,undefined,change);
    if(change!=="withdraw")assert.equal(actual.execution.candidateAttempts,1,change);
    else assert.equal(actual.mode,"tool");
  }
});

test("MODEL SYS repeated overruns of a real P4 artifact suspend only that prepared signal and allow exact recovery",async t=>{
  const f=fixture(t);
  for(let i=0;i<4;i++)await f.run(1);
  await f.drain();
  const study=async expected=>{
    const task=await f.module();
    const {study}=await task.invoke("study",task.ticket);
    assert.equal(task.result.cycle.inventory.model.ready,expected);
    assert.equal(study.factors.includes("prepared-route"),expected);
    assert.ok(!study.factors.includes("rejected"));
    await task.invoke("studyStop",task.ticket);
  };
  await study(true);
  const one=await f.run(40);
  assert.equal(one.precomputed,"P4");
  await study(true);
  const two=await f.run(39);
  assert.equal(two.precomputed,"P4");
  await study(false);
  const restored=await f.run(1,100);
  assert.equal(restored.precomputed,"P4");
  await study(true);
  assert.equal(f.calls.length,2);
});

test("MODEL a slow first exam, a single overrun or a cancellation cannot defer a verified next run",async t=>{
  const f=fixture(t);
  f.state.modelMs=40;
  const initial=await f.run(22,100);
  assert.ok(initial.execution.allocatorMs>100);
  assert.equal(initial.execution.timing,undefined);
  await f.run(23);
  const next=await f.run(1);
  assert.equal(next.execution.candidateAttempts,1);
  assert.equal(next.execution.timing,undefined);
  await f.run(30);
  const cancel=new AbortController();
  cancel.abort();
  await assert.rejects(f.run(25,20,{ctx:{signal:cancel.signal}}),/取消/);
  const actual=await f.run(1);
  assert.equal(actual.execution.candidateAttempts,1);
  assert.equal(actual.execution.timing,undefined);
  assert.equal(f.calls.length,2);
});

test("MODEL a deferral cannot extend the first observation and a later P4 preparation supersedes it",async t=>{
  const f=fixture(t);
  await f.run(1);
  await f.run(32);
  f.advance(59_000);
  await f.run(28);
  assert.equal((await f.run(1)).execution.timing,"deferred");
  f.advance(1_010);
  assert.equal((await f.run(1)).execution.candidateAttempts,1);
  await f.run(30);await f.run(31);
  const task=await f.module();
  assert.equal(task.result.cycle.inventory.model.timing,"limited");
  const old=await f.read();
  await f.drain();
  assert.equal(f.serviceInventory(task.design,new Map(),0,false,old).model.timing,undefined);
  const fast=await f.run(1);
  assert.equal(fast.precomputed,"P4");
  assert.equal(fast.execution.timing,undefined);
  assert.equal(f.calls.length,2);
});

test("MODEL T6 forecasts the same bounded READY window without consuming it or probing again on a deferred run",async t=>{
  const f=fixture(t);
  const clock=f.timing(),initial=clock.report();
  assert.equal(f.loads(),1);
  const estimate=clock.readyProviderBy;
  assert.ok(estimate<clock.providerBy);
  assert.deepEqual(clock.report(),initial);
  f.advance(10);
  assert.equal(clock.readyProviderBy,estimate);
  assert.equal(clock.report().ready,false);
  assert.equal(clock.report().elapsedMs,10);
  clock.ready();
  assert.equal(clock.providerBy,estimate);
  assert.equal(clock.report().ready,true);
  assert.equal(f.loads(),1);
  assert.equal(f.calls.length,0);
  await f.run(1);
  for(let i=0;i<3;i++){
    const clock=f.timing(),budget=clock.report();
    // 150 ms fits the initial 208.8 ms window but exceeds the 125.28 ms
    // projected for a verified reuse. Neither absolute deadline is reset.
    const ctx={get deadline(){return clock.providerBy},get readyProviderBy(){return clock.readyProviderBy},ready:clock.ready};
    const result=await f.run(150,20,{ctx});
    assert.equal(result.execution.timing,i===2?"deferred":"overrun");
    assert.equal(clock.report().ready,i!==2);
    if(i===2)assert.deepEqual(clock.report(),budget);
  }
  assert.equal(f.loads(),4);
  assert.equal(f.calls.length,2);
});

test("MODEL real agent carries the timed execution into the next workflow and forgets it on a private round trip",async t=>{
  const f=fixture(t),{createServiceAgent,ExecutionTrace}=f.runtime;
  const service=createServiceAgent();
  t.after(()=>service.reset());
  const send=q=>service.handle(q,f.host);
  const request={action:"execute",kind:"create",rules,text:material};
  const run=()=>send(request);
  const flow=async()=>{
    const taskId=randomUUID();
    const invoke=(event,args)=>send({action:"platform",event,taskId,...args});
    const {design}=await invoke("design",{goal});
    return invoke("run",{version:design.version,inputs:{[design.fields[0].id]:material}});
  };
  // This test has its own isolated bundle. Only advance the fixture clock
  // inside a successfully completed real measurement, never alter its value.
  const measure=ExecutionTrace.prototype.measure;
  ExecutionTrace.prototype.measure=function(candidate,execute){
    return measure.call(this,candidate,()=>{
      const result=execute();
      if(candidate)f.advance(150);
      return result;
    });
  };
  const first=await run();
  assert.equal(first.allocation.execution.timing,undefined);
  for(let i=0;i<2;i++){
    const result=await run();
    assert.equal(result.serviceTurn.ready,true);
    assert.equal(result.allocation.execution.timing,"overrun");
    assert.equal(result.allocation.execution.executionMs,150);
  }
  const fallback=await run();
  assert.equal(fallback.serviceTurn.ready,false);
  assert.equal(fallback.verified,true);
  assert.equal(fallback.result.output,first.result.output);
  assert.equal(fallback.allocation.execution.timing,"deferred");
  const limited=await flow();
  assert.equal(limited.cycle.depth,"light");
  assert.equal(limited.cycle.inventory.model.timing,"limited");
  f.state.blocked=true;
  const isolated=await run();
  assert.equal(isolated.allocation.mode,"tool");
  f.state.blocked=false;
  const fresh=await flow();
  assert.equal(fresh.cycle.depth,"compare");
  assert.equal(fresh.cycle.inventory.model,undefined);
  assert.equal(f.calls.length,2);
});
