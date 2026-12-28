"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {buildSync}=require("esbuild");
const {resolve}=require("node:path");
const source=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
    'export {PlatformService} from "./platform/platform";',
    'export {Lessons} from "./cycle/lab/lessons";'
  ].join("\n")},bundle:true,platform:"node",format:"cjs",write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",source)(mod,require);
const {PlatformService,Lessons}=mod.exports;

function scene(t){
  const queue=new Map(),taskId=randomUUID(),journal=[];
  const scheduler={load:()=>0,cancel:key=>queue.delete(key),
    defer(key,p,work){queue.set(key,{p,work});return true}};
  // Drain ONLY the nine-engine lab. A parallel automatic P4 learner cannot
  // silently supply the workflow this test is supposed to trace.
  const drain=(prefix="lab:")=>{
    for(let i=0;i<40;i++){
      const key=[...queue.keys()].find(key=>key.startsWith(prefix));
      if(!key)return;
      const {work,p}=queue.get(key);queue.delete(key);
      assert.equal(p,4);
      work(new AbortController().signal);
    }
    assert.fail("实验未结束");
  };
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  const profile={persistent:true,research:true,level:4,paused:false,
    researchSample:sample,actions:{flow:sample}};
  const host={sensitive:()=>false,guard(){},foreground:()=>true,blocked:()=>false,read:async()=>({}),id:randomUUID,
    feedback:async request=>{journal.push(request);return {enabled:true,items:[],platform:structuredClone(profile)}}};
  const platform=new PlatformService(scheduler);
  t.after(()=>platform.reset());
  const send=(event,other)=>platform.handle({action:"platform",event,taskId,...other},host,
    {guard(){},restricted:()=>false});
  const run=d=>send("run",{version:d.version,inputs:{[d.fields[0].id]:" a \na\nb\n a "}});
  const start=async()=>{
    const d=(await send("design",{goal:"按行拆分"})).design;
    const original=await run(d);
    const ticket={version:d.version,runId:original.cycle.runId};
    assert.equal(original.cycle.workflowTrials,0);
    assert.equal(original.cycle.canStudy,true);
    assert.equal((await send("study",ticket)).study.state,"running");
    return {d,ticket,original};
  };
  return {profile,run,send,start,scheduler,drain,journal,queue,host};
}

test("DATA → P0 → RE4 → Q → LIB → I1 仅运行九方向研究，独立复验后由本人采纳、交付和撤销",async t=>{
  const f=scene(t),{d,ticket,original}=await f.start();
  f.drain();
  const {study}=await f.send("studyStatus",ticket);
  assert.equal(study.state,"finished");
  assert.ok(study.verified.includes("RE4"));
  assert.equal(study.findings.find(row=>row.engine==="RE1").verdict,"blocked");
  assert.doesNotMatch(JSON.stringify(study),/ a |"candidate"|"program"|local\.split/);
  const next=await f.run(d);
  assert.equal(next.cycle.researchReturn?.workflow,"admitted");
  assert.equal(next.cycle.workflowChecks,5);
  assert.deepEqual(next.outputs,original.outputs);
  assert.match(next.suggestion.label,/组合整理/);
  const applied=(await f.send("next",{version:d.version,suggestionId:next.suggestion.id})).design;
  assert.deepEqual(applied.steps.map(s=>s.op),["local.split","local.trim","local.unique"]);
  const real=await f.run(applied);
  assert.equal(real.cycle.evaluation.goalVersion,d.version);
  assert.equal(Object.values(real.outputs).at(-1),"a\nb");
  assert.equal(real.cycle.researchReturn,undefined);
  assert.equal((await f.send("satisfied",{version:applied.version,runId:real.cycle.runId})).cycle.outcome,"met");
  const undone=(await f.send("undo",{version:applied.version})).design;
  assert.deepEqual(undone.steps,d.steps);
  assert.deepEqual((await f.run(undone)).outputs,original.outputs);
  assert.doesNotMatch(JSON.stringify(f.journal),/ a |"program"|"candidate"/);
});

test("Q6、V6 工作流已有同等候选时保留原版，研究事件仅消费一次",async t=>{
  const f=scene(t),{d}=await f.start();
  f.drain("research:");
  f.drain();
  const next=await f.run(d);
  assert.equal(next.cycle.researchReturn?.workflow,"retained");
  assert.equal(next.cycle.workflowTrials,6);
  const repeated=await f.run(d);
  assert.equal(repeated.cycle.researchReturn,undefined);
  assert.equal(repeated.cycle.researchVersion,next.cycle.researchVersion);
});

test("Q7 撤权、样本不合格、研究问题改变、停止或未结束一律不得提交实验候选",async t=>{
  for(const condition of ["revoke","invalid","different","stop","running"]){
    const f=scene(t),{d,ticket}=await f.start();
    if(condition!=="running")f.drain();
    if(condition==="revoke")f.profile.research=false;
    if(condition==="invalid")f.profile.researchSample={accepted:99,dismissed:0,failed:0,days:4};
    if(condition==="different")f.profile.researchSample={accepted:0,dismissed:4,failed:0,days:4};
    if(condition==="stop")await f.send("studyStop",ticket);
    const reply=await f.run(d);
    assert.equal(reply.cycle.researchReturn,undefined,condition);
    assert.equal(reply.cycle.workflowChecks,0,condition);
    assert.doesNotMatch(reply.suggestion?.label??"",/组合整理/,condition);
  }
});

test("V6 合成方法获得准入后，本次学习样本失效会取消已有策略和待处理研究",async t=>{
  const f=scene(t),{d}=await f.start();
  f.drain("research:");f.drain();
  await f.run(d);
  f.profile.researchSample={accepted:2,dismissed:1,failed:1,days:4};
  const after=await f.run(d);
  assert.equal(after.cycle.workflowChecks,0);
  assert.equal(after.cycle.researchVersion,0);
  assert.equal(after.cycle.canStudy,undefined);
  assert.equal([...f.queue.keys()].some(key=>key.startsWith("research:")),false);
});

test("I6 采纳前重新核对最初研究问题，已有建议不能绕过证据变化",async t=>{
  const f=scene(t),{d}=await f.start();
  f.drain();
  const next=await f.run(d);
  assert.equal(next.cycle.researchReturn.workflow,"admitted");
  f.profile.researchSample={accepted:0,dismissed:4,failed:0,days:4};
  await assert.rejects(f.send("next",{version:d.version,suggestionId:next.suggestion.id}),/研究/);
  const same=await f.run(d);
  assert.equal(same.cycle.version,d.version);
  assert.doesNotMatch(same.suggestion?.label??"",/组合整理/);
});

test("E1 → B0 阶段首响与总耗时分别影响研究，拒绝不完整或矛盾的时序证据",()=>{
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  const base={sample,version:2,goalVersion:1,execution:"verified",origin:"design",
    expectedViews:2,deliveredViews:2,elapsedMs:800,firstMs:360,finishMs:1360,load:0,available:6,
    firstResultMs:50,firstWithinBudget:true,finishWithinBudget:true};
  const next=patch=>new Lessons().plan("continuity",{...base,...patch},["RE2","RE5","RE4"],"demo");
  assert.ok(!next({}).factors.includes("first-response"));
  assert.ok(next({firstResultMs:360,firstWithinBudget:false}).factors.includes("first-response"));
  assert.ok(next({elapsedMs:1360,finishWithinBudget:false}).factors.includes("over-budget"));
  for(const patch of [{firstWithinBudget:false},{finishWithinBudget:false},{firstResultMs:801},
    {firstResultMs:-1},{firstResultMs:500},{firstWithinBudget:undefined},{firstWithinBudget:1}])
    assert.equal(next(patch),undefined);
});

test("RE7 研究产生的排序建议只能经服务验证继承，训练和其余实验均不进入服务回执",async t=>{
  const f=scene(t);
  f.profile.researchSample={accepted:0,dismissed:4,failed:0,days:4};
  const {ticket,d}=await f.start();
  f.drain();
  const report=(await f.send("studyStatus",ticket)).study;
  assert.ok(report.verified.includes("RE7"));
  const outcome=await f.run(d);
  assert.deepEqual(outcome.cycle.researchReturn,{ranking:"admitted"});
  assert.equal(outcome.cycle.researchVersion,1);
  assert.equal(outcome.cycle.workflowChecks,0);
  assert.doesNotMatch(JSON.stringify(outcome.cycle),/weights|program|candidate| a /);
});

for(const event of ["undo","dismiss"])test("T7 "+event+" 反馈无回执不阻塞当次调整，迟到后不重放",async t=>{
  const f=scene(t),{d}=await f.start();
  f.drain();
  const {suggestion}=await f.run(d);
  const choice={version:d.version,suggestionId:suggestion.id};
  let version=d.version;
  if(event==="undo"){
    const result=await f.send("next",choice);
    version=result.design.version;
    assert.equal((await f.run(result.design)).verified,true);
  }
  const feedback=f.host.feedback;
  let release,calls=0;
  const stalled=new Promise(resolve=>{release=resolve});
  f.host.feedback=async req=>{
    if(req.event!==(event==="undo"?"undo":"dismissed"))return feedback(req);
    calls++;
    return stalled;
  };
  let timer;
  try{
    const response=await Promise.race([f.send(event,event==="undo"?{version}:choice),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("反馈仍阻塞当前操作")),650)})]);
    assert.ok(response.ok);
    assert.equal(response.feedbackUnconfirmed,true);
    assert.equal(calls,1);
    if(event==="undo")assert.deepEqual(response.design.steps,d.steps);
    else assert.equal(response.mode,"silent");
    release({platform:f.profile});
    const inspect=await f.send("inspect",{version:response.design?.version??version});
    assert.equal(inspect.suggestion,undefined);
    assert.equal(calls,1);
  }finally{clearTimeout(timer);release({})}
});
