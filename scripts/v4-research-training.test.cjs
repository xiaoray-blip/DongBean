"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {createRequire}=require("node:module");
const {buildSync}=require("esbuild");
const source=buildSync({entryPoints:[require.resolve("../src/lib/serviceAgent.ts")],
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const agent={exports:{}};
new Function("module","require",source)(agent,require);
const lifecycle=require.resolve("../electron/trainingLifecycle.cjs");
const local=createRequire(lifecycle);

// Keep the scheduler, model policy and DATA filter real. Replace the trainer
// and host confirmation so the tests never launch a model or open a vault.
function setup(){
  const seen=[],batches=[],m={exports:{}};
  const load=file=>file!=="./serviceAgent.cjs"?local(file):{
    trainingLabels:agent.exports.trainingLabels,
    qualifyTrainingBatch(route,authorized,expected,describe){
      return agent.exports.qualifyTrainingBatch(route,authorized,expected,()=>{
        const rows=describe();seen.push({route,rows});return rows;
      });
    }
  };
  new Function("module","require",fs.readFileSync(lifecycle,"utf8"))(m,load);
  const examples=Array.from({length:8},(_,i)=>({id:String(i),role:i<6?"learn":"anchor",
    question:"batch-question-"+i,answer:"batch-answer-"+i,used:""}));
  const free=examples.slice(0,6),anchors=examples.slice(6);
  const policy={enabled:true,target:"fixture",threshold:6,activate:false,due:0,hours:1,remaining:1,minutes:1};
  const data={examples,policy,training:[],paused:false};
  const state={confirmed:true,bound:true,reads:0};
  const trainer={
    binding:()=>({id:"",digest:""}),
    async train(samples,review){
      batches.push({samples,review});
      return {candidate:"draft",selected:"",versions:[{id:"draft",parent:"",approved:false,summary:"未通过"}]};
    },
    select:()=>assert.fail("不可切换模型")
  };
  const engine=m.exports.createTraining({
    trainer,data,options:{approveDesktop:async()=>state.confirmed},
    center:{usable:()=>true,consumed(){}},batch:()=>{state.reads++;return {free,anchors}},
    binding:{target:()=>"fixture",authorized:()=>state.bound,assertBinding:()=>assert.ok(state.bound)},
    proposal:(kind,preview,run)=>({kind,preview,run}),kill(){},log(){},save(){},check(){},
    isOpen:()=>true,now:()=>1
  });
  return {engine,data,free,anchors,batches,seen,state,signal:new AbortController().signal};
}
test("真实训练入口只将批内编号和角色交给独立筛选器，候选失败不触发切换",async()=>{
  for(const mode of ["trainNext","learningPolicy"]){
    const f=setup();
    const reply=mode==="trainNext"?await f.engine.manual().run(f.signal):await f.engine.scheduled(f.signal);
    assert.equal(reply.activated,false);
    assert.equal(f.seen[0].route,mode);
    assert.doesNotMatch(JSON.stringify(f.seen),/batch-question|batch-answer|digest|target|fixture/);
    assert.equal(f.batches.length,1);
    const {samples,review}=f.batches[0];
    assert.deepEqual(samples.map(x=>x.question),f.free.map(x=>x.question));
    assert.deepEqual(review.map(x=>x.answer),f.anchors.map(x=>x.answer));
    assert.ok(f.anchors.every(x=>!x.used));
  }
});
test("手动取消、批准前换题、独立验收泄漏和自动训练撤权均在调用训练器前终止",async()=>{
  const denied=setup();denied.state.confirmed=false;
  await assert.rejects(denied.engine.manual().run(denied.signal),/取消/);
  const changed=setup(),ticket=changed.engine.manual();
  changed.free[0].answer="replacement";
  await assert.rejects(ticket.run(changed.signal),/变化/);
  const unbound=setup();unbound.state.bound=false;
  assert.equal(unbound.engine.ready(),false);
  assert.throws(()=>unbound.engine.scheduled(unbound.signal),/授权/);
  assert.equal(unbound.state.reads,0);
  const leaked=setup();leaked.anchors[0].answer=leaked.free[0].answer.toUpperCase();
  await assert.rejects(leaked.engine.scheduled(leaked.signal),/验收/);
  const manual=setup();manual.free[1].manualOnly=true;
  await assert.rejects(manual.engine.scheduled(manual.signal),/授权/);
  for(const f of [denied,changed,unbound,leaked,manual]){
    assert.equal(f.batches.length,0);
    assert.equal(f.data.policy.remaining,1);
    assert.ok(f.free.every(x=>!x.used));
  }
  assert.equal(leaked.data.policy.enabled,false);
  assert.equal(manual.data.policy.enabled,false);
});
