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

const source=()=>({action:"resources",kind:"compare",key:randomUUID(),text:"图表实例"});
function attach(host,collect){
  host.resources={collect,checkpoint:()=>1,reset(){}};
}

test("A2 受压下索引和偏好同时无响应，首轮仍给出经筛选的公开入口，过时索引无效",async t=>{
  const {host}=setup(t);
  const mod={exports:{}};
  new Function("module","require",bundle)(mod,require);
  const active=mod.exports.createServiceAgent(()=>({idle:0,total:9,capacity:8*1024**3,free:0}));
  t.after(()=>active.reset());
  const index=Promise.withResolvers();
  let signal;
  attach(host,(_,controller)=>{signal=controller;return index.promise});
  host.feedback=()=>new Promise(()=>{});
  const req=source();
  const reply=await by(760,active.handle(req,host));
  const actual=structuredClone(reply.items);
  assert.equal(signal.aborted,true);
  assert.equal(reply.serviceTurn.firstMs,90);
  assert.equal(reply.serviceTurn.withinFirst,true);
  assert.equal(reply.serviceTurn.withinFinish,true);
  assert.ok(actual.length&&actual.every(x=>x.source==="public"));
  index.resolve({index:[{title:"迟到",url:"https://example.com/"}]});
  await delay(10);
  assert.deepEqual(reply.items,actual);
  active.leaveResources(req.key);
});

test("A2 扩展查找前的目录结果能直接使用，不触发扫描、网络、模型或反馈记录",async t=>{
  const {send,service,host}=setup(t);
  let collected=0,assessed=0;
  attach(host,async()=>{collected++;return {}});
  host.assess=async()=>{assessed++};
  const base=source();
  const view=await send({...base,catalogOnly:true});
  assert.equal(view.preview,true);
  assert.equal(view.session,undefined);
  assert.equal(view.allocation,undefined);
  assert.equal(assessed,0);
  assert.equal(collected,0);
  assert.ok(view.items.length>1);
  assert.ok(view.items.every(x=>x.source==="public"&&x.preview&&new URL(x.url).protocol==="https:"));
  const excludeHosts=[new URL(view.items[0].url).hostname];
  const filtered=await send({...base,catalogOnly:true,excludeHosts});
  assert.ok(filtered.items.every(x=>!excludeHosts.includes(new URL(x.url).hostname)));
  assert.equal(service.activity().length,0);
  assert.equal(service.canStartBackground(),true);
  for(const flags of [{network:true},{apps:true},{networkConsent:true},{catalogOnly:"true"}])
    await assert.rejects(send({...base,catalogOnly:true,...flags}));
  const expanded=await send({...base,apps:true});
  assert.equal(expanded.ok,true);
  assert.equal(collected,1);
  assert.ok(expanded.items.every(x=>!x.preview));
  await assert.rejects(send({action:"resourceOutcome",session:expanded.session,id:view.items[0].id,event:"keep"}));
  service.leaveResources(base.key);
});

test("A2 安静状态或授权状态未知均不能显示目录，取消等待解除前台占用",async t=>{
  const {send,host,service}=setup(t);
  let calls=0;
  const hold=Promise.withResolvers();
  host.read=()=>hold.promise;
  attach(host,async()=>{calls++;return {}});
  await assert.rejects(by(220,send({...source(),catalogOnly:true})),/到期|不可用/);
  assert.equal(service.canStartBackground(),true);
  const req={...source(),catalogOnly:true};
  const pending=send(req);
  service.leaveResources(req.key);
  await assert.rejects(pending);
  hold.resolve({});
  assert.equal(calls,0);
});

test("A2 仅原生授权可独立计时，撤销不延后，应用扫描失联无法占用整段用户确认时间",async t=>{
  const {send,host,service}=setup(t);
  let attempts=0;
  let gate=Promise.withResolvers();
  attach(host,(_plan,signal,confirming)=>{
    attempts++;
    assert.equal(typeof confirming,"function");
    const finish=confirming();
    gate.resolve({signal,finish});
    return new Promise(()=>{});
  });
  const req={...source(),network:true};
  const pending=send(req);
  const state=await by(280,gate.promise);
  service.leaveResources(req.key);
  await assert.rejects(pending);
  assert.equal(state.signal.aborted,true);
  state.finish();
  assert.equal(attempts,1);
  assert.equal(service.canStartBackground(),true);
});

test("R0 资源读取异常不作为明示许可，静默、缺项、拒绝、丢失宿主均不查找",async t=>{
  const {send,host}=setup(t);
  let calls=0;
  attach(host,async()=>{calls++;return {}});
  for(const unavailable of [()=>({quiet:true}),()=>null,()=>{throw Error("unavailable")},()=>[]]){
    for(const op of ["status","needContext","spaceRead"]){
      host.read=async action=>action===op?unavailable():{};
      await assert.rejects(send({...source(),catalogOnly:true}));
      await assert.rejects(send({...source(),network:true,apps:true}));
    }
  }
  assert.equal(calls,0);
});

test("A2 应用扫描没有确认额度，卡住时只保留公开结果，不隐藏原始超时",async t=>{
  let now=0,token;
  t.mock.method(performance,"now",()=>now);
  const {send,host,service}=setup(t);
  attach(host,async(_plan,signal,confirming)=>{
    assert.equal(confirming,undefined);
    now+=19_000;
    token=signal;
    return {apps:[{id:"late",label:"迟到",kinds:["data"]}]};
  });
  const req={...source(),apps:true};
  const reply=await send(req);
  assert.ok(token.aborted);
  assert.equal(reply.networkError,"timeout");
  assert.ok(reply.items.length&&reply.items.every(item=>item.source==="public"));
  assert.equal(reply.serviceTurn.withinFirst,false);
  assert.equal(reply.serviceTurn.withinFinish,false);
  assert.equal(reply.serviceTurn.elapsedMs,19_000);
  service.leaveResources(req.key);
});

test("A2 桌面桥无回执或同步迟到，回收本次租约一次，不复用对话框预算",async t=>{
  const compiled=buildSync({entryPoints:[resolve(__dirname,"../src/lib/service/resourceTiming.ts")],bundle:true,
    platform:"node",format:"cjs",write:false}).outputFiles[0].text;
  const mod={exports:{}};
  new Function("module","require",compiled)(mod,require);
  const {resourceLease,bridgeCeiling}=mod.exports;
  assert.equal(bridgeCeiling(false,false),1000);
  assert.equal(bridgeCeiling(true,false),19_000);
  assert.equal(bridgeCeiling(true,true),158_400);
  const end=new AbortController(),removed=[];
  const {call,leave}=resourceLease(end.signal,async key=>removed.push(key));
  let token,attempts=0;
  const late=Promise.withResolvers();
  const answer=await by(300,call("sample",10,async signal=>{attempts++;token=signal;return late.promise}));
  assert.equal(answer,null);
  assert.ok(token.aborted);
  late.resolve({ok:true});
  await leave("sample");
  assert.deepEqual(removed,["sample"]);
  assert.equal(attempts,1);
  let now=1;
  t.mock.method(performance,"now",()=>now);
  assert.equal(await call("second",100,async()=>{now+=110;return "late"}),null);
  const pending=call("third",1_000,async()=>new Promise(()=>{}));
  end.abort();
  assert.equal(await by(150,pending),null);
  await leave("third");
  assert.deepEqual(removed,["sample","second","third"]);
});
