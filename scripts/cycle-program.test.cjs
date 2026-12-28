"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");
const {buildSync}=require("esbuild");

const bundle=buildSync({stdin:{resolveDir:require("node:path").resolve(__dirname,"../src/lib/service/cycle"),
  contents:'export {ResearchProgram} from "./lab/program";export {admitRecipe,isAdmitted} from "./research/workflow";'},
  external:["*?worker&inline"],platform:"node",bundle:true,format:"cjs",write:false});
const mod={exports:{}};
new Function("module","require",bundle.outputFiles[0].text)(mod,require);
const {ResearchProgram,admitRecipe,isAdmitted}=mod.exports;

function fixture(){
  let now=0,allowed=true;
  const jobs=new Map();
  const scheduler={
    defer(name,p,run,deadline){assert.equal(p,4);assert.equal(deadline,12000);jobs.set(name,run)},
    cancel(name){jobs.delete(name)}
  };
  const lab=new ResearchProgram(scheduler,"demo",()=>now);
  const step=()=>{
    const job=jobs.get("demo");jobs.delete("demo");
    job?.(new AbortController().signal);
  };
  return {lab,step,start:(train=false,goal="continuity")=>lab.start(goal,train,()=>allowed),
    revoke(){allowed=false},expire(){now=12000},
    finish(){for(let i=0;i<20&&jobs.size;i++)step();assert.equal(jobs.size,0);return lab.status()}};
}

test("同一原始问题下跨九个方向逐轮比较，回放证据隔离，未授权不训练",()=>{
  const f=fixture();
  const initial=f.start();
  assert.equal(initial.remaining,9);
  const done=f.finish();
  assert.equal(done.state,"finished");
  assert.equal(done.findings[0].engine,"RE4");
  assert.deepEqual(done.findings.filter(x=>x.engine==="RE1").map(x=>x.verdict),["blocked"]);
  assert.ok(done.findings.some(x=>x.verdict==="retry"));
  assert.ok(done.verified.length>=7);
  for(const x of done.findings.filter(x=>x.verdict==="passed")){
    assert.ok(x.test.after>x.test.before&&x.dev.after>x.dev.before);
  }
  const evidence=f.lab.recheck(new AbortController().signal,false);
  assert.deepEqual(evidence.map(x=>x.engine),done.verified);
  done.verified.length=0;
  assert.ok(f.lab.status().verified.length>0);
  f.revoke();assert.equal(f.lab.status(),undefined);
  assert.deepEqual(f.lab.recheck(new AbortController().signal,true),[]);
});

test("单轮合成训练、负反馈优先级、超时与撤销",()=>{
  const f=fixture();f.start(true,"intent");const done=f.finish();
  assert.equal(done.findings[0].engine,"RE7");
  assert.ok(done.verified.includes("RE1"));
  assert.ok(!done.verified.includes("RE4"));
  assert.ok(!f.lab.recheck(new AbortController().signal,false).some(x=>x.engine==="RE1"));
  const second=fixture();second.start(false,"exact");second.step();second.expire();
  assert.equal(second.lab.status().state,"expired");
  assert.equal(second.finish().findings.length,1);
  const third=fixture();third.start(true);third.revoke();third.step();
  assert.equal(third.lab.status(),undefined);
});

test("无独立样例增益、越权操作、伪造的工作流不能取得可信身份",()=>{
  for(const list of [["trim","run"],["unique","trim"],["trim","trim"],["trim","unique","sort"]])
    assert.equal(admitRecipe("continuity",list),undefined);
  const recipe=admitRecipe("continuity",["trim","unique"]);
  assert.ok(isAdmitted(recipe));assert.equal(isAdmitted(structuredClone(recipe)),false);
});

test("真实调度入口绑定运行凭据，独立授权且不向研究程序或日志泄露正文",async t=>{
  const taskId=randomUUID(),agent=createServiceAgent();
  t.after(()=>agent.reset());
  const sample={accepted:3,failed:0,dismissed:0,days:3};
  const profile={level:4,paused:false,persistent:true,research:true,researchSample:sample,actions:{}};
  let approved=false,asks=0;const journal=[];
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,read:async()=>({}),
    async confirmSyntheticTraining(){asks++;return approved},
    feedback:async req=>{journal.push(req);return {enabled:true,items:[],platform:structuredClone(profile)}}};
  const send=(event,args={})=>agent.handle({action:"platform",taskId,event,...args},host);
  const {design}=await send("design",{goal:"逐行去重"});
  const {version}=design;
  const {cycle}=await send("run",{version,inputs:{[design.fields[0].id]:"cycle-hidden-sample\ncycle-hidden-sample"}});
  const ticket={version,runId:cycle.runId};
  assert.ok(cycle.canStudy);
  await assert.rejects(send("studyTrain",{...ticket,runId:randomUUID()}));
  assert.equal(asks,0);
  await assert.rejects(send("studyTrain",ticket));
  assert.equal(asks,1);
  approved=true;
  const initial=await send("studyTrain",ticket);
  assert.equal(initial.study.state,"running");
  let current=initial;
  for(let i=0;i<40&&current.study.state==="running";i++){
    await delay(60);current=await send("studyStatus",ticket);
  }
  assert.equal(current.study.state,"finished");
  assert.ok(current.study.verified.includes("RE1"));
  assert.equal(current.study.priority.length,9);
  const again=await send("study",ticket);
  assert.ok(again.study.factors.includes("verified-method"));
  assert.doesNotMatch(JSON.stringify([journal,current]),/cycle-hidden-sample|candidate|values/);
  await send("studyStop",ticket);
  assert.equal((await send("studyStatus",ticket)).study,undefined);
  profile.research=false;
  await assert.rejects(send("study",ticket));
  await assert.rejects(send("studyTrain",ticket));
  assert.equal(asks,2,"撤销后不得继续请求训练授权");
  profile.research=true;
  const open=Promise.withResolvers(),answer=Promise.withResolvers();
  host.confirmSyntheticTraining=()=>{open.resolve();return answer.promise};
  const late=send("studyTrain",ticket);
  await open.promise;
  await send("unsatisfied",ticket);
  answer.resolve(true);
  await assert.rejects(late,/已取消/);
  agent.resetFeedback();
  await assert.rejects(send("studyStatus",ticket));
});
