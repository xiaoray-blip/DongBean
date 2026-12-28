"use strict";

// The model, cloud and renderer are unnecessary here. Only a local temporary
// profile is opened. All platform methods and feedback come from openEngine.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {openEngine}=require("../release/engine/engine.cjs");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");
const {privateText}=require("../release/engine/feedbackCenter.cjs");

async function profile(t){
  const temp=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(temp,"dongbean-service-proof-"));
  const answers=[],observations=[];
  let now=new Date(2026,3,12,10).valueOf(),engine,service,taskId;
  const options={vault:{directory:root,password:randomUUID()},adapterDir:root,clock:()=>now,
    approveDesktop:async kind=>{answers.push(kind);return true},
    routeModel:async()=>{throw Error("禁止远程调用")}};
  const reopen=()=>{
    service?.reset();engine?.close();taskId=randomUUID();
    engine=openEngine(options);service=createServiceAgent();
  };
  t.after(()=>{
    service?.reset();engine?.close();
    assert.equal(fs.realpathSync.native(root),root);
    assert.equal(path.dirname(root),temp);
    assert.match(path.basename(root),/^dongbean-service-proof-[\w-]{6}$/);
    fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:160});
  });
  reopen();
  const settings=await engine.dispatch({op:"settings",learn:true,needs:true,level:4});
  assert.ok(settings.token);
  await engine.dispatch({op:"confirm",token:settings.token});
  const consent=async allow=>{
    service.resetFeedback();
    const status=await engine.feedbackCenter({action:"configure",enabled:true,habits:true,memory:true,
      includePreferences:false,platformMemory:true,platformResearch:allow});
    assert.equal(status.platformMemory,true);
    assert.equal(status.platformResearch,allow);
  };
  const send=(event,args={})=>service.handle({action:"platform",taskId,event,...args},{
    platform:engine.platform,guard(){},id:randomUUID,sensitive:privateText,blocked:()=>false,foreground:()=>true,
    read:op=>engine.dispatch({op}),feedback:async req=>{
      const response=await engine.feedbackCenter(req);
      if(req.action==="platformSignals")observations.push({req,p:response.platform});
      return response;
    }
  });
  const run=(d,input)=>send("run",{version:d.version,inputs:{[d.fields[0].id]:input}});
  return {send,run,consent,reopen,answers,observations,day:()=>now+=86400000};
}

test("真实反馈中心与档案跨日筛选，研究复验、采纳、重启复用、撤权与删除贯通",async t=>{
  const f=await profile(t),{send,run}=f;
  const input=" proof_row_A \nproof_row_A\nproof_row_B";
  await f.consent(false);
  const base=(await send("design",{goal:"按行拆分"})).design;
  assert.deepEqual(base.steps.map(step=>step.op),["local.split"]);
  const ver={version:base.version};
  for(let i=0;i<2;i++){
    assert.ok(!(await run(base,input)).cycle.canStudy);
    f.day();
  }
  await f.consent(true);
  assert.ok(!(await run(base,input)).cycle.canStudy,"授权前的记录不得计入");
  assert.ok(!(await run(base,input)).cycle.canStudy,"同日重复不增加有效天数");
  f.day();
  const ready=await run(base,input);
  assert.equal(ready.verified,true);
  assert.ok(ready.cycle.canStudy);
  const entry=f.observations.filter(x=>x.req.event==="complete").at(-1);
  assert.equal(entry.p.researchSample.days,2);
  const ticket={...ver,runId:ready.cycle.runId};
  assert.equal((await send("study",ticket)).study.state,"running");
  let report;
  const until=performance.now()+14000;
  do{
    await delay(60);
    report=(await send("studyStatus",ticket)).study;
  }while(report?.state==="running"&&performance.now()<until);
  assert.equal(report?.state,"finished");
  assert.ok(report.verified.includes("RE4"));
  assert.equal(report.findings.find(item=>item.engine==="RE1").verdict,"blocked");
  const returned=await run(base,input);
  assert.ok(["admitted","retained"].includes(returned.cycle.researchReturn?.workflow));
  assert.deepEqual(returned.outputs,ready.outputs);
  assert.match(returned.suggestion?.label,/组合整理/);
  const {design}=await send("next",{...ver,suggestionId:returned.suggestion.id});
  const order=["local.split","local.trim","local.unique"];
  assert.deepEqual(design.steps.map(x=>x.op),order);
  const result=await run(design,input);
  assert.equal(result.cycle.evaluation.goalVersion,base.version);
  assert.equal(result.outputs[design.steps.at(-1).id],"proof_row_A\nproof_row_B");
  const saved=await send("save",{version:design.version});
  assert.equal(saved.scope,"local");
  assert.ok(f.answers.includes("platformSave"));
  f.reopen();
  const reopened=await send("load",{moduleId:saved.moduleId});
  assert.deepEqual(reopened.design.steps.map(x=>x.op),order);
  const again=await run(reopened.design,input);
  assert.equal(again.cycle.reused,0,"只持久化声明，不持久化材料和计算结果");
  assert.equal(again.outputs[reopened.design.steps.at(-1).id],"proof_row_A\nproof_row_B");
  const cached=await run(reopened.design,input);
  assert.equal(cached.cycle.reused,3);
  const proof={version:reopened.design.version,runId:cached.cycle.runId};
  assert.ok(cached.cycle.canStudy);
  await f.consent(false);
  await assert.rejects(send("study",proof));
  const after=await run(reopened.design,input);
  assert.equal(after.cycle.reused,0);
  assert.ok(!after.cycle.canStudy);
  assert.equal((await send("satisfied",{...proof,runId:after.cycle.runId})).cycle.outcome,"met");
  await send("leave");
  await send("forget",{moduleId:saved.moduleId});
  assert.ok(f.answers.includes("platformForget"));
  f.reopen();
  assert.deepEqual((await send("list")).modules,[]);
  await assert.rejects(send("load",{moduleId:saved.moduleId}));
  assert.doesNotMatch(JSON.stringify([f.observations,report,reopened.design]),/proof_row_/);
});
