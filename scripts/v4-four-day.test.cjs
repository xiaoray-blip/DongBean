"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");
const {capabilities39}=require("../release/engine/core.cjs");
const memory=require("../electron/platformMemory.cjs");

test("B / RE / Q 四个模拟日期的结算进入本机研究，下一轮可采纳、执行和撤销",{timeout:10000},async t=>{
  const service=createServiceAgent(),taskId=randomUUID();
  const log=memory.create(capabilities39),profile={};
  t.after(()=>{service.reset();log.reset()});
  memory.configure(profile,true,true);
  // Only the journal sees these dates. The scheduler and service use real time.
  const noon=day=>new Date(2024,0,14+day,12).getTime();
  let time=noon(1),prompts=0;
  const samples=[];
  const host={
    id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,read:async()=>({}),
    confirmSyntheticTraining:async()=>{prompts++;return true},
    async feedback(req){
      if(req.action!=="platformSignals")return {enabled:false,items:[]};
      const reply=log.handle(profile,req,{allowed:true,level:4,time,save(){}});
      if(req.event==="complete"&&req.capability==="local.split")samples.push(reply.platform.researchSample);
      return reply;
    }
  };
  const send=(event,args)=>service.handle({action:"platform",taskId,event,...args},host);
  const {design}=await send("design",{goal:"按行拆分"});
  const version=design.version,text=" z   9 \nz 9\n  a    1 \nx 3";
  const run=(d=design)=>send("run",{version:d.version,inputs:{[d.fields[0].id]:text}});
  const sample=days=>({days,accepted:days,dismissed:0,failed:0});

  for(let day=1;day<=4;day++){
    time=noon(day);
    const r=await run();
    assert.equal(r.verified,true);
    assert.deepEqual(Object.values(r.outputs),[text]);
    assert.deepEqual(samples.at(-1),sample(day));
    assert.equal(!!r.cycle.canStudy,day>=2);
    if(day===1){
      await assert.rejects(send("studyTrain",{version,runId:r.cycle.runId}),/研究/);
      assert.equal(prompts,0);
    }
  }
  const again=await run();
  assert.deepEqual(samples.map(s=>s.days),[1,2,3,4,4]);
  assert.equal(again.cycle.inventory?.study,undefined);
  t.diagnostic("授权样本天数 "+samples.map(s=>s.days).join(" → "));

  const ticket={version,runId:again.cycle.runId};
  let {study}=await send("studyTrain",ticket);
  assert.equal(prompts,1);
  const until=performance.now()+6000;
  while(study?.state==="running"&&performance.now()<until){
    await delay(40);
    study=(await send("studyStatus",ticket)).study;
  }
  assert.equal(study?.state,"finished");
  const areas=Array.from({length:9},(_,i)=>"RE"+(i+1));
  assert.deepEqual([...study.verified].sort(),areas);
  for(const engine of areas){
    const pass=study.findings.find(f=>f.engine===engine&&f.verdict==="passed");
    assert.ok(pass?.dev&&pass.dev.after>pass.dev.before&&pass.test&&pass.test.after>pass.test.before,engine);
    assert.ok(study.revisions[engine]>0,engine);
  }
  const {cases,control,both}=study.comparison;
  assert.equal(cases,10);
  assert.ok(both.calls<control.calls&&both.visits<control.visits);
  t.diagnostic("九个方向通过留出复核，"+cases+" 个比较样例的工具调用从 "+control.calls+" 降至 "+both.calls+
    "，扫描行次从 "+control.visits+" 降至 "+both.visits);

  const next=await run();
  assert.deepEqual(next.cycle.inventory.study.revisions,study.revisions);
  const {calls,units,referenceUnits}=next.cycle.researchUse.inference;
  assert.ok(calls>0&&units>0&&units<referenceUnits);
  assert.equal(next.cycle.researchReturn.workflow,"retained");
  assert.equal(next.cycle.researchReturn.ranking,"retained");
  assert.deepEqual(Object.values(next.outputs),[text]);
  assert.ok(next.suggestion);
  t.diagnostic("下一轮试算成本估算使用 "+units+" 个隐藏单元，原网络用 "+referenceUnits+" 个单元复核首项。原操作保持不变。");

  const {design:adopted}=await send("next",{version,suggestionId:next.suggestion.id});
  assert.deepEqual(adopted.steps.map(s=>s.op),["local.split","local.trim","local.compact","local.unique","local.sort"]);
  const worked=await run(adopted);
  assert.equal(worked.verified,true);
  assert.equal(Object.values(worked.outputs).at(-1),"a 1\nx 3\nz 9");
  const {design:restored}=await send("undo",{version:adopted.version});
  assert.deepEqual(restored.steps.map(s=>s.op),["local.split"]);
  const undone=await run(restored);
  assert.equal(undone.verified,true);
  assert.deepEqual(Object.values(undone.outputs),[text]);
  assert.equal(undone.cycle.canStudy,true);

  // Withdraw research only. A later grant starts a fresh research sample.
  memory.configure(profile,true,false);
  const revoked=await run(restored);
  assert.equal(revoked.verified,true);
  assert.ok(!revoked.cycle.canStudy);
  assert.equal(samples.at(-1),undefined);
  memory.configure(profile,true,true);
  const renewed=await run(restored);
  assert.deepEqual(samples.at(-1),sample(1));
  assert.ok(!renewed.cycle.canStudy);
  t.diagnostic("采纳后输出 a 1、x 3、z 9，撤销后恢复原文。重新授权后研究样本从一天开始。");
});
