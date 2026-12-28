"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {buildSync}=require("esbuild");
const {resolve}=require("node:path");
const code=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],
  format:"cjs",bundle:true,write:false,platform:"node",external:["*?worker&inline"]}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",code)(mod,require);
const {createServiceAgent}=mod.exports;

async function open(t){
  const service=createServiceAgent(),taskId=randomUUID();
  t.after(()=>service.reset());
  const events=[];
  const profile={persistent:true,level:4,paused:false,research:true,
    researchSample:{accepted:4,dismissed:0,failed:0,days:4},actions:{}};
  const host={id:randomUUID,guard(){},foreground:()=>true,blocked:()=>false,sensitive:()=>false,
    read:async()=>({}),feedback:async req=>{
      events.push(req.event);
      return {enabled:true,items:[],platform:profile};
    }};
  const call=(event,args={})=>service.handle({action:"platform",event,taskId,...args},host);
  const {design}=await call("design",{goal:"逐行去重"});
  events.length=0;
  const {version}=design;
  const run=()=>call("run",{version,inputs:{[design.fields[0].id]:"a\nb\na"}});
  return {call,host,run,events,version};
}

const stall=async (run,pause,ms)=>{
  const quit=new AbortController();
  try{
    return await Promise.race([run,delay(ms,undefined,{signal:quit.signal}).then(()=>assert.fail("未能退出挂起等待"))]);
  }finally{
    quit.abort();pause.resolve([]);
  }
};

test("T7 目录永不响应也能暂停，禁止使用旧目录。重试独立核验",async t=>{
  const {run,host,events}=await open(t);
  const pause=Promise.withResolvers();
  let held;
  host.platform={inventory:({signal})=>{held=signal;return pause.promise},run:()=>assert.fail("不应执行")};
  const response=await stall(run(),pause,2100);
  assert.ok(held.aborted);
  assert.equal(response.ok,false);
  assert.equal(response.cycle.outcome,"stopped");
  assert.equal(response.cycle.evaluation.deliveredViews,0);
  assert.equal(response.cycle.runId,undefined);
  assert.match(response.error,/目录/);
  assert.deepEqual(events,[]);
  delete host.platform;
  const retry=await run();
  assert.equal(retry.verified,true);
  assert.equal(retry.cycle.evaluation.reason,"retry");
});

test("P0 离开时无需等待拒绝中止的目录或反馈宿主，迟到结果无效",async t=>{
  for(const part of ["inventory","feedback"]){
    const {call,host,run}=await open(t);
    const pause=Promise.withResolvers(),entered=Promise.withResolvers();
    const hang=()=>{entered.resolve();return pause.promise};
    if(part==="inventory")host.platform={inventory:hang,run(){assert.fail()}};
    else host.feedback=hang;
    const pending=run();
    const rejected=assert.rejects(pending,/过期|停止|abort/i);
    await entered.promise;
    assert.equal((await call("leave")).ok,true);
    await stall(rejected,pause,350);
    await assert.rejects(run(),/刷新|结束/);
  }
});

test("T6 结果已验证但分类记录无响应时交付原结果，不用逾期快照研究或出建议",async t=>{
  const {host,call,run,version}=await open(t);
  const pause=Promise.withResolvers();
  let attempts=0;
  host.feedback=async req=>{attempts++;assert.equal(req.event,"complete");return pause.promise};
  const answer=await stall(run(),pause,800);
  assert.equal(answer.verified,true);
  assert.equal(attempts,1);
  assert.equal(answer.cycle.journalIncomplete,true);
  assert.equal(answer.cycle.canStudy,undefined);
  assert.equal(answer.suggestion,undefined);
  assert.equal(answer.cycle.outcome,"unknown");
  const inspection=await call("inspect",{version});
  assert.equal(inspection.suggestion,undefined);
  assert.equal(inspection.cycle.canStudy,undefined);
  assert.equal((await call("satisfied",{version,runId:answer.cycle.runId})).cycle.outcome,"met");
});

test("TP0 研究准入仍在等目录、学习授权或训练同意时，停止立即释放等待并作废迟到回答",async t=>{
  for(const phase of ["inventory","evidence","consent"]){
    const {host,run,call,version}=await open(t);
    const done=await run();
    assert.equal(done.cycle.canStudy,true);
    const proof={version,runId:done.cycle.runId};
    const entered=Promise.withResolvers(),pause=Promise.withResolvers();
    const hang=()=>{entered.resolve();return pause.promise};
    if(phase==="inventory")host.platform={inventory:hang,run(){assert.fail()}};
    if(phase==="evidence")host.feedback=hang;
    if(phase==="consent")host.confirmSyntheticTraining=token=>{entered.resolve(token);return pause.promise};
    const pending=call(phase==="consent"?"studyTrain":"study",proof);
    const rejected=assert.rejects(pending,/过期|停止|取消|abort/i);
    const owner=await entered.promise;
    assert.equal((await call("studyStop",proof)).ok,true);
    await stall(rejected,pause,400);
    if(phase==="consent")assert.equal(owner?.aborted,true,"原生同意窗口应随研究终止");
    assert.notEqual((await call("studyStatus",proof)).study?.state,"running");
  }
});

test("TP0 目录服务失联不能延误暂停，旧凭据立即失效且不可用于研究",async t=>{
  const {host,run,call,version}=await open(t);
  const done=await run(),pause=Promise.withResolvers();
  let reads=0;
  host.platform={inventory:()=>{reads++;return pause.promise},run(){assert.fail()}};
  host.feedback=async req=>{
    assert.equal(req.event,"pause");
    return {enabled:true,items:[],platform:{persistent:true,paused:true,level:4,research:true,actions:{}}};
  };
  const reply=await stall(call("pause",{version}),pause,400);
  assert.equal(reads,0);
  assert.equal(reply.paused,true);
  await assert.rejects(call("study",{version,runId:done.cycle.runId}),/失效/);
});

test("TP0 设计或检查等待读取时离开，旧调用不能占用前台或创建迟到设计",async t=>{
  for(const phase of ["inventory","context","probe","preferences"]){
    const {host,call}=await open(t);
    const pause=Promise.withResolvers(),entered=Promise.withResolvers();
    const hang=()=>{entered.resolve();return pause.promise};
    if(phase==="context")host.read=hang;
    else if(phase==="preferences")host.feedback=hang;
    else host.platform={inventory:hang,run(){assert.fail()}};
    const pending=call(phase==="probe"?"probe":"design",{goal:"逐行去重"});
    const rejected=assert.rejects(pending,/过期|停止|取消|abort/i);
    await entered.promise;
    assert.equal((await call("leave")).ok,true);
    await stall(rejected,pause,400);
  }
});

test("T7 计时器尚未运行时，逾期的同步返回也不能获得准入",async t=>{
  const bundle=buildSync({entryPoints:[resolve(__dirname,"../src/lib/service/cycle/limits.ts")],
    format:"cjs",bundle:true,write:false,platform:"node"}).outputFiles[0].text;
  const entry={exports:{}};
  new Function("module","require",bundle)(entry,require);
  const {waitUntil,WaitExpired}=entry.exports;
  let time=0,authority;
  t.mock.method(performance,"now",()=>time);
  const blocked=new AbortController();
  await assert.rejects(waitUntil(blocked.signal,20,async signal=>{
    authority=signal;
    time=20.001; // The event loop has not yet dispatched the deadline timer.
    return "late";
  }),WaitExpired);
  assert.equal(authority.aborted,true);
  const ready=await waitUntil(blocked.signal,21,async()=> "ready");
  assert.equal(ready,"ready");
  await assert.rejects(waitUntil(blocked.signal,Infinity,async()=> "unbounded"),WaitExpired);
});

test("研究准入的两个决定分别限时，超出确认时限的训练许可不能复用",async t=>{
  const {host,run,call,version}=await open(t);
  const done=await run(),proof={version,runId:done.cycle.runId};
  const old=globalThis.setTimeout,limits=[];
  // Simulate the lost prompt's timer firing without prolonging any other clock.
  const tick=t.mock.method(globalThis,"setTimeout",(fn,ms,...args)=>{
    if(ms>=119_500){limits.push(ms);return old(fn,3,...args)}
    return old(fn,ms,...args);
  });
  let prompt,review;
  host.confirmSyntheticTraining=async signal=>{prompt=signal;return new Promise(()=>{})};
  host.confirmTrainingReview=async signal=>{review=signal;return new Promise(()=>{})};
  await assert.rejects(call("studyTrain",proof),/到期|过期|授权/);
  assert.equal(prompt?.aborted,true);
  assert.equal(review,undefined);
  assert.notEqual((await call("studyStatus",proof)).study?.state,"running");
  const next=await run();
  await call("study",{version,runId:next.cycle.runId});
  assert.equal(review?.aborted,true);
  tick.mock.restore();
  assert.equal(limits.length,2);
  assert.ok(limits.every(n=>n<=120_000));
});
