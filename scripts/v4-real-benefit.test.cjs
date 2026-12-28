"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const path=require("node:path");
const code=require("esbuild").buildSync({stdin:{resolveDir:path.resolve("src/lib/service"),
  contents:'export {createServiceAgent} from "../serviceAgent";export {ServiceScheduler} from "./cycle/scheduler";'+
    'export {Allocator} from "./adaptive/allocator";export {suites} from "./adaptive/assessment";'},
  bundle:true,write:false,format:"cjs",platform:"node",external:["*?worker&inline"]}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","exports","require",code)(mod,mod.exports,require);
const {createServiceAgent,ServiceScheduler,Allocator,suites}=mod.exports;

// A sealed one-stage recipe with a valid control. The runtime can disagree
// with its synthetic benchmark. Neither synthetic input nor fault text may
// persist in published evidence, even during repeated recovery.
async function fixture(t){
  const scheduler={defer(){return false},cancel(){}};
  const allocator=new Allocator(scheduler);
  t.after(()=>allocator.reset());
  const events=[],state={allow:true,calls:0,fault:false};
  const endpoint={identity:"v1",source:"local",budget:2,current:async()=>state.allow,
    ask:async(_,input)=>{
      state.calls++;
      if(JSON.parse(input).phase==="program")return JSON.stringify({prepare:"first"});
      return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>[k,[suites.create[k].easy[1],suites.create[k].hard[1]]])));
    }};
  const recipe={key:"task",instructions:"approved",activeStages:["prepare"],trial:()=>4,
    benchmark:p=>({checks:4,quality:100,work:p.prepare?3:8}),
    execute:p=>{
      events.push(p.prepare?"candidate":"tool");
      if(p.prepare&&state.fault){
        state.beforeFailure?.();
        throw state.error??Error("PRIVATE_INPUT");
      }
      if(!p.prepare&&state.toolFault)throw Error("TOOL_ERROR");
      return "verified";
    }};
  const context={host:{assess:async()=>endpoint,blocked:()=>false,guard(){}},guard(){},restricted:()=>false};
  const run=(patch={},task=recipe)=>allocator.run("create",suites.create,task,{...context,...patch});
  const first=await run();
  assert.ok(first.allocation.candidateId);
  assert.deepEqual(events,["candidate"]);
  return {first,run,recipe,allocator,context,endpoint,state,events};
}

test("XA XB XE two confirmed local failures suppress only that version and keep actual attempts apart from votes",async t=>{
  const f=await fixture(t);
  f.state.fault=true;
  for(let i=0;i<2;i++)assert.equal((await f.run()).allocation.mode,"tool");
  const calls=f.state.calls;
  const paused=await f.run();
  assert.deepEqual(f.events,["candidate","candidate","tool","candidate","tool","tool"]);
  assert.equal(f.state.calls,calls);
  assert.equal(paused.value,"verified");
  assert.equal(paused.allocation.execution.suspended,true);
  assert.equal(paused.allocation.execution.candidateAttempts,0);
  assert.equal(paused.allocation.execution.controlAttempts,1);
  assert.equal(paused.allocation.execution.previousFailures,2);
  assert.equal(paused.allocation.steps[0].observed,undefined);
  assert.equal(f.allocator.benchmark("create"),"rejected");
  assert.doesNotMatch(JSON.stringify(await f.allocator.reports(f.context)),/PRIVATE_INPUT|first|task/);
  f.state.fault=false;
  const other=await f.run({},{...f.recipe,key:"another"});
  assert.equal(other.allocation.execution.candidateAttempts,1);
  assert.equal((await f.run()).allocation.execution.suspended,true);
  f.endpoint.identity="v2";
  const recovered=await f.run();
  assert.notEqual(recovered.allocation.candidateId,f.first.allocation.candidateId);
  assert.equal(recovered.allocation.execution.previousFailures,0);
  assert.equal(recovered.allocation.execution.candidateAttempts,1);
  assert.deepEqual(recovered.allocation.steps[0].observed,{accepted:0,rejected:0});
});

test("XB XE execution receipts measure the actual local path and an intervening success resets technical evidence",async t=>{
  const f=await fixture(t);
  f.state.fault=true;
  f.state.beforeFailure=()=>{const until=performance.now()+3;while(performance.now()<until){}};
  const fallback=await f.run();
  const record=fallback.allocation.execution;
  assert.equal(record.candidateAttempts,1);
  assert.equal(record.controlAttempts,1);
  assert.equal(record.candidateFailures,1);
  assert.equal(record.preparedRetries,0);
  assert.ok(record.executionMs>=3&&record.allocatorMs>=record.executionMs);
  f.state.fault=false;
  const valid=await f.run();
  assert.equal(valid.allocation.execution.previousFailures,1);
  assert.deepEqual(valid.allocation.steps[0].observed,{accepted:0,rejected:0});
  f.state.fault=true;
  assert.equal((await f.run()).allocation.execution.previousFailures,0);
  assert.equal((await f.run()).allocation.execution.previousFailures,1);
  assert.equal(f.events.at(-2),"candidate");
});

test("XE an unverified fallback, cancelled work or a withdrawn route cannot supply a second failure",async t=>{
  for(const action of ["fallback","cancel","withdraw","supersede","late","AbortError","TimeoutError"]){
    const f=await fixture(t);
    f.state.fault=true;
    if(action==="fallback"){
      f.state.toolFault=true;
      await assert.rejects(f.run(),/TOOL_ERROR/);
      f.state.toolFault=false;
    }else if(action==="cancel"){
      const owner=new AbortController();
      f.state.beforeFailure=()=>owner.abort();
      await assert.rejects(f.run({signal:owner.signal}));
    }else if(action==="withdraw"){
      await f.run();
      f.state.allow=false;
      await f.allocator.reports(f.context);
      f.state.allow=true;
    }else if(action==="supersede"){
      f.state.beforeFailure=()=>f.allocator.supersede("create");
      await f.run();
    }else if(action.endsWith("Error")){
      f.state.error=new DOMException("cancel",action);
      const skip=await f.run();
      assert.equal(skip.allocation.execution,undefined);
      assert.equal(f.allocator.benchmark("create"),undefined);
    }else{
      let deadline=performance.now()+100;
      f.state.beforeFailure=()=>{deadline=0};
      await f.allocator.run("create",suites.create,f.recipe,{...f.context,get deadline(){return deadline}});
    }
    delete f.state.beforeFailure;
    f.state.fault=false;
    const next=await f.run();
    assert.equal(next.allocation.execution.previousFailures,0,action);
    assert.equal(next.allocation.execution.candidateAttempts,1,action);
    assert.deepEqual(next.allocation.steps[0].observed,{accepted:0,rejected:0});
  }
});

test("O4 a recent proactive hint avoids idle work during its quiet interval while explicit help still verifies the live result",async t=>{
  const jobs=[],signals=[];
  const defer=ServiceScheduler.prototype.defer;
  t.mock.method(ServiceScheduler.prototype,"defer",function(key){
    if(key==="ongoing:create")jobs.push(key);
    return defer.apply(this,arguments);
  });
  const agent=createServiceAgent();
  t.after(()=>agent.reset());
  const host={id:randomUUID,guard(){},sensitive:()=>false,blocked:()=>false,foreground:()=>true,read:async()=>({}),
    feedback:async req=>{
      if(req.action==="assistSignals")signals.push(req.event);
      return {enabled:true,items:[],assistance:{level:5,paused:false,persistent:true,actions:{}}};
    }};
  const run=()=>agent.handle({action:"execute",kind:"create",text:"甲   1\n甲 1\n乙",rules:["trim"],assist:true},host);
  const help=(result,event)=>agent.handle({action:"assist",kind:"create",event,assistId:result.assistId},host);
  const first=await run();
  await wait(75);
  assert.equal((await help(first,"inspect")).offer.action,"list");
  assert.equal(jobs.length,1);
  const requests=signals.length;
  const next=await run();
  await wait(65);
  assert.equal(jobs.length,1);
  assert.equal(signals.length,requests);
  assert.equal((await help(next,"inspect")).mode,"silent");
  const direct=await help(next,"ask");
  assert.equal(direct.offer.action,"list");
  assert.equal(direct.offer.verified,true);
  assert.ok(direct.offer.rules.includes("unique"));
});

test("XE the existing review interval ends a suspension without an extra inference, and stale authority clears it immediately",async t=>{
  const f=await fixture(t);
  const now=performance.now.bind(performance);
  let advance=0;
  t.mock.method(performance,"now",()=>now()+advance);
  for(const action of ["elapsed","revoked"]){
    f.state.fault=true;
    await f.run();await f.run();
    assert.equal((await f.run()).allocation.execution.suspended,true);
    const calls=f.state.calls;
    if(action==="elapsed")advance+=60001;
    else{
      f.state.allow=false;
      const prior=(await f.allocator.reports(f.context))[0];
      assert.equal(prior?.allocation.execution,undefined);
      f.state.allow=true;
    }
    f.state.fault=false;
    const current=await f.run();
    assert.equal(current.allocation.execution.suspended,false);
    assert.equal(current.allocation.execution.previousFailures,0);
    assert.equal(current.allocation.execution.candidateAttempts,1);
    assert.equal(f.state.calls,calls);
  }
});

test("XA XC only the current authorized board rating reports an opinion, cancellation and a verified execution do not",async t=>{
  const agent=createServiceAgent();
  t.after(()=>agent.reset());
  let rating;
  const calls=[];
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,read:async()=>({}),
    feedback:async()=>({enabled:true,items:[],changed:true}),rateDecision:async()=>rating,
    assess:async()=>({identity:"board-v1",source:"local",budget:2,current:async()=>true,
      ask:async(_,input)=>{
        const {phase}=JSON.parse(input);
        calls.push(phase);
        return JSON.stringify(phase==="program"?
          {prepare:{palette:["#FFFFFF","#654321"],heights:[1,1.1]},finish:{scale:1.1,mirror:true,offset:[0]}}:
          Object.fromEntries(["prepare","finish"].map(k=>[k,[suites.board[k].easy[1],suites.board[k].hard[1]]])));
      }})};
  const send=q=>agent.handle(q,host);
  const run=()=>send({action:"composeBoard",preset:"tree",operationId:randomUUID()});
  const report=async()=>(await send({action:"capabilities"})).reports.find(x=>x.kind==="board").allocation;
  const first=await run();
  const q={action:"adaptiveOutcome",kind:"board",receipt:first.allocation.feedbackId};
  assert.equal(first.allocation.execution.receipt,undefined);
  assert.equal((await send(q)).cancelled,true);
  assert.equal((await report()).execution.receipt,undefined);
  rating="accepted";
  assert.equal((await send(q)).recorded,true);
  assert.equal((await report()).execution.receipt,"accepted");
  assert.equal(first.allocation.execution.receipt,undefined);
  assert.equal((await send(q)).recorded,false);
  const before=calls.length;
  const next=await run();
  assert.equal(next.allocation.execution.receipt,undefined);
  assert.equal(next.allocation.execution.candidateAttempts,1);
  assert.equal(calls.length,before);
  rating="rejected";
  assert.equal((await send({...q,receipt:next.allocation.feedbackId})).recorded,true);
  assert.equal((await report()).execution.receipt,"rejected");
  assert.deepEqual((await report()).steps[0].observed,{accepted:1,rejected:1});
});

test("XC an actual authorized reuse can be undone without a fabricated satisfaction or failure vote",async t=>{
  const f=await fixture(t);
  const id=randomUUID();
  assert.ok(f.allocator.issued("create",id,f.first.allocation));
  const signal=new AbortController().signal;
  const read=async()=>(await f.allocator.reports(f.context))[0].allocation;
  const act=event=>f.allocator.verifiedOutcome("create",id,event,f.context.host,signal,performance.now()+45);
  assert.equal(await act("reuse"),true);
  assert.equal((await read()).execution.receipt,"reuse");
  assert.equal((await read()).steps[0].observed.accepted,1);
  assert.equal(await act("undo"),true);
  assert.equal((await read()).execution.receipt,undefined);
  assert.deepEqual((await read()).steps[0].observed,{accepted:0,rejected:0});
});
