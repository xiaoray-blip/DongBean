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

const warm=event=>({action:"prepareBase",event});
function fixture(t){
  const ctx=setup(t),requests=[],pending=Promise.withResolvers(),ready=Promise.withResolvers();
  let allowed=true,live=true,visible=true;
  ctx.host.foreground=()=>visible;
  ctx.host.base={
    available:()=>true,
    confirm:async signal=>{requests.push("confirm");signal.throwIfAborted();return allowed},
    prepare:async signal=>{requests.push(signal);ready.resolve();return pending.promise},
    ready:()=>live
  };
  t.after(()=>pending.resolve(false));
  return {...ctx,requests,pending,ready,allow:b=>allowed=b,live:b=>live=b,front:b=>visible=b,
    call:event=>ctx.send(warm(event))};
}
test("R0 / OB 预热仅接受当前前台的一次独立确认，不接受输入、路径或来自 IPC 的授权",async t=>{
  const f=fixture(t);
  for(const fields of [{model:"x"},{text:"ignored"},{accepted:true},{event:"run"}])
    await assert.rejects(f.send({...warm("queue"),...fields}));
  for(const key of ["quiet","private","demo","restored"]){
    assert.equal((await f.send({...warm("queue"),[key]:true})).accepted,false);
  }
  f.front(false);
  assert.equal((await f.call("queue")).accepted,false);
  f.front(true);
  assert.deepEqual(f.requests,[]);
  f.allow(false);
  assert.equal((await f.call("queue")).accepted,false);
  assert.deepEqual(f.requests,["confirm"]);
  assert.equal(f.service.canStartBackground(),true);
});
test("TP3 / T4 空闲才准备，查询状态不打断作业，只有实测就绪且版本仍有效才能显示可用",async t=>{
  const f=fixture(t);
  assert.equal((await f.call("status")).state,"idle");
  assert.equal((await f.call("queue")).state,"queued");
  await by(500,f.ready.promise);
  assert.equal((await f.call("status")).state,"preparing");
  assert.equal(f.requests.at(-1).aborted,false);
  assert.equal(f.service.canStartBackground(),false);
  f.pending.resolve(true);
  await delay(10);
  assert.equal((await f.call("status")).state,"ready");
  assert.equal(f.service.canStartBackground(),true);
  f.live(false);
  assert.equal((await f.call("status")).state,"idle");
  f.live(true);
  assert.equal((await f.call("status")).state,"idle");
});
test("TP0 / TP1 用户停止、离开档案或前台工作到达时取消预热，拒收迟到的成功",async t=>{
  for(const event of ["stop","switch","foreground"]){
    const f=fixture(t);
    await f.call("queue");
    await by(500,f.ready.promise);
    if(event==="stop")await f.call("stop");
    if(event==="switch")f.service.reset();
    if(event==="foreground")assert.equal((await f.send(list)).verified,true);
    assert.equal(f.requests.at(-1).aborted,true);
    f.pending.resolve(true);
    await delay(5);
    assert.notEqual((await f.call("status")).state,"ready");
    assert.equal(f.service.canStartBackground(),true);
  }
});
test("P0 停止等待主进程确认，迟来的允许不会触发后台工作",async t=>{
  const f=fixture(t),decision=Promise.withResolvers();
  f.host.base.confirm=async()=>decision.promise;
  const pending=f.call("queue");
  await delay(1);
  await f.call("stop");
  try{assert.equal((await by(300,pending)).accepted,false)}finally{decision.resolve(true)}
  await delay(45);
  assert.deepEqual(f.requests,[]);
});
test("T7 短答遇到无响应后端，中止、释放前台、不接受迟到结果，下一轮独立",async t=>{
  const f=setup(t),pending=Promise.withResolvers();
  let held;
  try{
    await by(1650,assert.rejects(f.service.answer(signal=>{held=signal;return pending.promise},()=>{},false,"short"),/时限/));
    assert.equal(held.aborted,true);
    assert.equal(f.service.canStartBackground(),true);
    const answer=await f.service.answer(async()=>({response:"ok"}),()=>{},false);
    assert.equal(answer.response,"ok");
    assert.equal(answer.serviceTurn.outcome,"unknown");
  }finally{pending.resolve({response:"late"})}
});
