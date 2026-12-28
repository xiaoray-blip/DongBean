"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],
  platform:"node",bundle:true,format:"cjs",external:["*?worker&inline"],write:false}).outputFiles[0].text;
function setup(t) {
  const mod={exports:{}};
  new Function("module","require",bundle)(mod,require);
  const service=mod.exports.createServiceAgent();
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,changed:true,items:[]})};
  return {host,service,send:request=>service.handle(request,host)};
}
const list={action:"execute",kind:"create",text:"a\nb\na",rules:["unique"]};
async function by(ms,work){
  const cancel=new AbortController();
  try{return await Promise.race([work,delay(ms,0,{signal:cancel.signal}).then(()=>assert.fail("等待超过用例截止时间"))])}
  finally{cancel.abort()}
}

test("T6 首页遇到无响应的宿主只保留手动选择，不触发首次邀请或迟到读取",async t=>{
  const {host,send,service}=setup(t);
  const gate=Promise.withResolvers(),calls=[];
  host.read=async op=>{calls.push(op);return gate.promise};
  host.feedback=async()=>{calls.push("feedback");return {enabled:true,items:[]}};
  try {
    const result=await by(400,send({action:"home",selected:["study"]}));
    assert.equal(result.scope,"quiet");
    assert.deepEqual(result.tools,["study"]);
    assert.equal(result.priority,undefined);
    assert.equal(result.invitation,undefined);
    assert.equal(service.canStartBackground(),true);
  } finally {gate.resolve({})}
  await delay(0);
  assert.deepEqual(calls,["status"]);
});

test("P0 / T6 写入反馈、详情与帮助状态失联，无隐式重放或伪造确认",async t=>{
  for(const kind of ["outcome","detail","assist"]){
    const {host,send,service}=setup(t);
    const {session}=await send(list);
    assert.ok(session);
    const gate=Promise.withResolvers();
    let calls=0;
    host.feedback=async()=>{calls++;return gate.promise};
    const request=kind==="assist"?{action:"assist",event:"status",kind:"create"}:
      {action:kind,kind:"create",event:kind==="outcome"?"success":"active",session};
    try {
      const reply=await by(420,send(request));
      assert.equal(reply.recorded,false);
      assert.equal(reply.feedbackUnconfirmed,true);
      assert.equal(service.canStartBackground(),true);
    }finally{gate.resolve({enabled:true,changed:true,items:[]})}
    await delay(0);
    if(kind==="outcome")assert.equal((await send(request)).recorded,false);
    assert.equal(calls,1);
  }
});
test("P0 取消受阻的反馈读取立即返回，旧响应不得给新窗口授权",async t=>{
  const {host,send,service}=setup(t);
  const {session}=await send(list);
  const gate=Promise.withResolvers(),start=Promise.withResolvers();
  host.feedback=async()=>{start.resolve();return gate.promise};
  const result=send({action:"outcome",kind:"create",event:"success",session});
  const stopped=assert.rejects(result,/停止|过期|取消/);
  await start.promise;
  service.reset();
  try{await by(400,stopped)}finally{gate.resolve({enabled:true,changed:true,items:[]})}
});

test("T7 已发出的宿主调用失联只暂停，撤销本轮授权，不重放后续动作",async t=>{
  const {host,send,service}=setup(t);
  const taskId=randomUUID(),gate=Promise.withResolvers();
  const calls=[],journal=[];
  const cap={id:"host.useSoftware.report",op:"useSoftware",domain:"software",label:"转换",description:"测试",
    available:true,permission:"sandbox",input:"text",output:"text"};
  host.feedback=async req=>{journal.push(req.event);return {enabled:true,items:[]}};
  host.platform={
    inventory:async()=>[cap],load:async()=>({
      version:1,title:"格式转换",summary:"转换文本",
      fields:[{id:"a",label:"内容",type:"textarea",required:true}],
      steps:[{id:"one",op:cap.id,from:["a"],label:"转换"}],
      views:[{id:"v",label:"结果",type:"text",from:"one"}]
    }),
    run:async(_id,_values,context)=>{calls.push(context.signal);return gate.promise}
  };
  const call=(event,args)=>send({action:"platform",event,taskId,...args});
  const {design}=await call("load",{moduleId:randomUUID()});
  try{
    const stop=await by(1720,call("run",{inputs:{a:"x"},version:design.version}));
    assert.equal(stop.verified,false);
    assert.equal(stop.cycle.outcome,"stopped");
    assert.equal(stop.cycle.runId,undefined);
    assert.match(stop.error,/未确认/);
    assert.equal(calls.length,1);
    assert.equal(calls[0].aborted,true);
  }finally{gate.resolve("late")}
  await delay(0);
  assert.deepEqual(journal,[]);
  assert.equal(calls.length,1);
  assert.equal(service.canStartBackground(),true);
});

test("T6 可选记忆失联仍给本机执行留出首响，迟到记录不会开启记忆",async t=>{
  const {host,send,service}=setup(t);
  const slow=Promise.withResolvers(),called=[];
  host.feedback=async q=>{called.push(q.action);return slow.promise};
  try{
    const reply=await by(300,send(list));
    assert.equal(reply.verified,true);
    assert.equal(reply.serviceTurn.withinFirst,true);
    assert.equal(reply.session,"");
  }finally{slow.resolve({enabled:true,items:[]})}
  await delay(0);
  assert.deepEqual(called,["suggestions"]);
  assert.equal(service.canStartBackground(),true);
});

test("T7 宿主保存或删除失联不重试也不确认成功，真实确认单独计时",async t=>{
  const {host,send,service}=setup(t),taskId=randomUUID(),moduleId=randomUUID();
  const stalled=Promise.withResolvers(),signals=[];
  const stuck=async(_data,signal)=>{signals.push(signal);return stalled.promise};
  host.platform={save:stuck,forget:stuck};
  const call=(event,args)=>send({action:"platform",taskId,event,...args});
  const {design}=await call("design",{goal:"按行拆分"});
  try{
    await by(1840,Promise.all([
      assert.rejects(call("save",{version:design.version}),/未确认/),
      assert.rejects(call("forget",{taskId:randomUUID(),moduleId}),/未确认/)
    ]));
    assert.equal(signals.length,2);
    assert.ok(signals.every(s=>s.aborted));
    assert.equal(service.canStartBackground(),true);
  }finally{stalled.resolve({id:moduleId})}
  await delay(0);
  assert.equal(signals.length,2);
  host.platform.save=async(_design,signal,confirming)=>{
    const resume=confirming();
    await delay(1140);
    resume();
    assert.equal(signal.aborted,false);
    return {id:moduleId};
  };
  assert.equal((await call("save",{version:design.version})).moduleId,moduleId);
});

test("P0 取消等待中的保存确认，迟到同意不得保存",async t=>{
  const {host,send,service}=setup(t),taskId=randomUUID();
  const stall=Promise.withResolvers(),started=Promise.withResolvers();
  let writes=0;
  host.platform={save:async(_design,signal,confirming)=>{
    const resume=confirming();
    started.resolve();
    try{await stall.promise}finally{resume()}
    signal.throwIfAborted();writes++;
    return {id:randomUUID()};
  }};
  const call=(event,args)=>send({action:"platform",taskId,event,...args});
  const {design}=await call("design",{goal:"按行拆分"});
  const stopped=assert.rejects(call("save",{version:design.version}),/过期|停止|abort/i);
  try{
    await by(250,started.promise);
    await call("leave");
    await by(400,stopped);
  }finally{stall.resolve()}
  await delay(0);
  assert.equal(writes,0);
  assert.equal(service.canStartBackground(),true);
});

test("TP0 帮助暂停本地立即生效，宿主失联或旧恢复回执不能恢复提示",async t=>{
  const {host,send}=setup(t);
  const deferred=Promise.withResolvers();
  const ok={enabled:true,changed:true,items:[],assistance:{level:0,paused:false,persistent:true,actions:{}}};
  const call=event=>send({action:"assist",kind:"media",event,...(event==="start"?{topic:"first"}:{})});
  host.feedback=async q=>q.event==="pause"?deferred.promise:ok;
  const paused=call("pause");
  assert.equal((await call("start")).mode,"silent");
  const stop=await by(400,paused);
  assert.equal(stop.feedbackUnconfirmed,true);
  assert.equal((await call("start")).mode,"silent");
  assert.equal((await call("status")).paused,true);
  deferred.resolve(ok);
  await delay(2);
  assert.equal((await call("start")).mode,"silent");
  assert.equal((await call("resume")).paused,false);
  assert.ok((await call("start")).offer);
  const resume=Promise.withResolvers();
  host.feedback=async q=>q.event==="resume"?resume.promise:
    q.event==="pause"?{...ok,assistance:{...ok.assistance,paused:true}}:ok;
  const old=call("resume");
  assert.equal((await call("pause")).paused,true);
  resume.resolve(ok);
  assert.equal((await old).ok,false);
  assert.equal((await call("start")).mode,"silent");
});
