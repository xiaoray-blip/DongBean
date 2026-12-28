"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {setTimeout:delay}=require("node:timers/promises");
const {resolve}=require("node:path");
const {build}=require("./engine-build.cjs");
const gateway=build(resolve(__dirname,"../src/platform/engineGateway.ts"));
async function renderer(t,dispatch){
  const previous=globalThis.window;
  globalThis.window={dongBeanEngine:{dispatch}};
  t.after(()=>{if(previous===undefined)delete globalThis.window;else globalThis.window=previous});
  const mod={exports:{}};
  new Function("module","require",await gateway)(mod,require);
  return mod.exports;
}
const lost=()=>new Promise(()=>{});
async function by(ms,work){
  const stop=new AbortController();
  try{return await Promise.race([work,delay(ms,0,{signal:stop.signal}).then(()=>assert.fail("等待超过用例截止时间"))])}
  finally{stop.abort()}
}
test("P0 在停止回执丢失时独立发出撤权，限时说明未确认状态",async t=>{
  const calls=[];
  const api=await renderer(t,({op})=>{calls.push(op);return op==="stop"?lost():Promise.resolve({connected:false})});
  const pending=api.emergencyStopPlatform();
  await delay(0);
  assert.deepEqual(calls,["stop","revokeSession"]);
  assert.match(await by(1600,pending),/未能确认/);
});
test("P0 处理同步异常、无效回执及两项均成功，不把返回任意对象当成功",async t=>{
  let n=0,calls=[];
  const api=await renderer(t,({op})=>{
    calls.push(op);
    if(n===0&&op==="stop")throw Error("断开");
    return Promise.resolve(op==="stop"?{stopped:n!==1}:{connected:n===2});
  });
  for(;n<4;n++){
    calls=[];
    const message=await api.emergencyStopPlatform();
    assert.deepEqual(calls,["stop","revokeSession"]);
    if(n===3)assert.match(message,/已立即停止/);
    else assert.match(message,/未能确认/);
  }
});
test("只读建议和平台探测的 IPC 丢失也有上限，后台晚到不会重新投递",async t=>{
  const seen=[];
  const api=await renderer(t,request=>{seen.push(request.op);return lost()});
  const values=await by(2250,Promise.all([
    api.invokeBackendEngine("feedbackCenter",{action:"suggestions"}),
    api.invokeBackendEngine("serviceAgent",{action:"platform",event:"probe",taskId:"probe"}),
    api.invokeBackendEngine("recovery36")
  ]));
  assert.deepEqual(values,[null,null,null]);
  assert.deepEqual(seen,["feedbackCenter","serviceAgent","recovery36"]);
});
test("写入悬而未决时排队的调用到期后不再发送，撤权后旧结果不解锁旧队列",async t=>{
  const seen=[];
  let finish;
  const api=await renderer(t,async({op})=>{
    seen.push(op);
    if(op==="spaceWrite")return new Promise(resolve=>finish=resolve);
    return {ok:true};
  });
  const saved=api.invokeBackendEngine("spaceWrite");
  const after=api.invokeBackendEngine("spaceRead");
  assert.equal(await by(1800,after),null);
  assert.deepEqual(seen,["spaceWrite"]);
  finish({ok:true});
  assert.deepEqual(await saved,{ok:true});
  await delay(0);
  assert.deepEqual(seen,["spaceWrite"]);
  assert.deepEqual(await api.invokeBackendEngine("spaceRead"),{ok:true});
});

async function bus(t,dispatch){
  const {buildSync}=require("esbuild");
  const code=buildSync({entryPoints:[resolve(__dirname,"../src/space/bus36.tsx")],bundle:true,
    platform:"node",format:"cjs",write:false,external:["react","react/*","*?worker&inline"]}).outputFiles[0].text;
  const mod={exports:{}},effects=[],states=[],messages=[];
  const hooks={useCallback:f=>f,useRef:current=>({current}),useEffect:f=>effects.push(f),
    useState:value=>[value,v=>states.push(v)]};
  new Function("module","require",code)(mod,k=>k==="react"?hooks:require(k));
  let interrupt;
  const previous=globalThis.window;
  globalThis.window={addEventListener(){},removeEventListener(){},setTimeout,
    dongBeanEngine:{dispatch,onInterrupted(fn){interrupt=fn}}};
  const view=mod.exports.useBus36(message=>messages.push(message));
  const cleanup=effects.map(f=>f());
  t.after(()=>{
    try{for(const end of cleanup)end?.()}
    finally{if(previous===undefined)delete globalThis.window;else globalThis.window=previous}
  });
  return {view,states,messages,interrupt};
}
test("桌面队列停止不等旧 IPC，旧事务、旧问题和待发操作都立即退出",async t=>{
  const seen=[];
  let reply;
  const {view,states,messages}=await bus(t,async({op})=>{
    seen.push(op);
    if(op==="pending")return new Promise(resolve=>reply=resolve);
    if(op==="stop")return {stopped:true};
    if(op==="revokeSession")return {connected:false};
    return {ok:true};
  });
  const first=view.send("pending"),queued=view.send("saveLocal"),question=view.send("ask",{text:"unused"});
  const old=Promise.allSettled([first,queued,question]);
  await delay(4);
  await view.stop();
  const outcomes=await by(250,old);
  assert.ok(outcomes.every(r=>r.status==="rejected"));
  assert.deepEqual(await by(250,view.send("status")),{ok:true});
  assert.deepEqual(seen,["pending","stop","revokeSession","status"]);
  const count=states.length;
  reply({kind:"plan",token:"obsolete"});
  await delay(10);
  assert.equal(states.length,count);
  assert.match(messages.at(-1),/已停止/);
});
test("主进程主动中断也能使旧队列退出，未确认撤权时不报告成功",async t=>{
  const seen=[];
  const {view,interrupt,messages}=await bus(t,async({op})=>{
    seen.push(op);
    if(op==="old")return lost();
    if(op==="stop")throw Error("disconnected");
    if(op==="revokeSession")return {connected:false};
    return {ok:true};
  });
  const first=view.send("old");
  await delay(4);
  interrupt();
  await by(250,assert.rejects(first));
  assert.deepEqual(await by(250,view.send("status")),{ok:true});
  await assert.rejects(view.stop(),/未能确认/);
  assert.deepEqual(seen,["old","status","stop","revokeSession"]);
  assert.ok(!messages.some(s=>s.includes("已停止任务并撤销")));
});

test("用户确认、后台查询和短时控制分别使用各自的等待上限",async()=>{
  const m={exports:{}};
  new Function("module","require",await build(resolve(__dirname,"../src/platform/bridgeWait.ts")))(m,require);
  const limit=args=>m.exports.replyLimit("serviceAgent",args);
  for(const action of ["adaptiveOutcome","prepareBase"])
    assert.ok(limit({action,event:"queue"})>=120_000,action);
  for(const event of ["design","save","forget","studyTrain"])
    assert.ok(limit({action:"platform",event})>=120_000,event);
  assert.ok(limit({action:"platform",event:"studyStop"})<=1000);
  assert.ok(limit({action:"prepareBase",event:"status"})<2000);
  assert.ok(limit({action:"resources",apps:true,network:true})>=158_400);
});

test("T7 工作模块只给本版可能需要的原生确认预留时间，材料不能增改时限",async()=>{
  const m={exports:{}};
  new Function("module","require",await build(resolve(__dirname,"../src/platform/bridgeWait.ts")))(m,require);
  const {replyLimit,runPrompts}=m.exports;
  const run={action:"platform",event:"run",version:4};
  const design={version:4,steps:[{op:"local.split"},{op:"local.unique"}]};
  const wait=(req,d)=>replyLimit("serviceAgent",req,runPrompts(req,d));
  const short=wait(run,design);
  assert.equal(short,10_000);
  assert.equal(wait({...run,platformPrompts:12},design),short);
  const single={...design,steps:[...design.steps,{op:"host.read"}]};
  assert.equal(wait(run,single),short+120_000);
  assert.equal(wait(run,{...design,steps:[{op:"host.a"},{op:"host.a"},{op:"local.trim"}]}),short+240_000);
  assert.equal(wait(run,{...single,version:3}),short+12*120_000);
  assert.equal(wait(run),short+12*120_000);
  assert.equal(wait(run,{...design,steps:[]}),short+12*120_000);
  for(const value of [NaN,-1,13,Infinity,0.5,null])
    assert.equal(replyLimit("serviceAgent",run,value),short+12*120_000);
  assert.equal(wait({...run,event:"save"},design),short+120_000);
  for(const action of ["execute","composeBoard"])
    assert.ok(replyLimit("serviceAgent",{action})<=3_000);
});
