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

const {build}=require("./engine-build.cjs");
async function renderer(t,dispatch){
  const previous=globalThis.window;
  globalThis.window={dongBeanEngine:{dispatch}};
  t.after(()=>{if(previous===undefined)delete globalThis.window;else globalThis.window=previous});
  const mod={exports:{}};
  new Function("module","require",await build(resolve(__dirname,"../src/platform/engineGateway.ts")))(mod,require);
  return mod.exports;
}

test("TP1 宿主同步返回挤过计时器时，问答排队时间仍计入总等待，拒收迟到答复且不重放",async t=>{
  const seen=[];
  let at=0;
  const {invokeBackendEngine:call}=await renderer(t,({op})=>{
    seen.push(op);
    if(op==="ask"){at+=210_400;return Promise.resolve({response:"late"})}
    return Promise.resolve({ok:true});
  });
  t.mock.method(performance,"now",()=>at);
  const result=call("ask",{text:"synthetic delay"},{reportQuestionStop:true});
  at+=150;
  await assert.rejects(result,error=>error?.causeCode==="host");
  assert.deepEqual(await call("settings"),{ok:true});
  assert.deepEqual(seen,["ask","settings"]);
});

test("P0 仅本轮随机回执能停止问答，后一个问题和其他场景不受影响",async t=>{
  const {service,send}=setup(t);
  const id=randomUUID(),wrong=randomUUID(),response=Promise.withResolvers();
  const taskId=randomUUID(),call=(event,payload)=>send({action:"platform",event,taskId,...payload});
  const {design:d}=await call("design",{goal:"逐行去重"});
  let active;
  const question=service.answer(signal=>{active=signal;return response.promise},()=>{},false,"conversation",id);
  try{
    assert.equal(service.cancelAnswer(wrong),false);
    assert.equal(active.aborted,false);
    const expired=assert.rejects(question,/停止/);
    assert.equal(service.cancelAnswer(id),true);
    assert.equal(service.cancelAnswer(id),false);
    await by(150,expired);assert.equal(active.aborted,true);
    assert.equal(service.activity().some(r=>r.scene==="ask"),false);
    const run=await call("run",{version:d.version,inputs:{[d.fields[0].id]:"a\na"}});
    assert.equal(run.verified,true);
    const second=service.answer(async signal=>{
      assert.equal(service.cancelAnswer(id),false);
      assert.equal(signal.aborted,false);return {response:"second"};
    },()=>{},false,"conversation",wrong);
    assert.equal((await second).response,"second");
    assert.equal(service.cancelAnswer(wrong),false);
    await assert.rejects(service.answer(async()=>({response:"replayed"}),()=>{},false,"conversation",id),/失效/);
    assert.equal(JSON.stringify(service.activity()).includes(id),false);
  }finally{response.resolve({response:"late"});await question.catch(()=>{})}
});

test("TP1 问答排队过期即释放等待，原提交完成后也不发送过期问题",async t=>{
  const started=Promise.withResolvers(),write=Promise.withResolvers(),received=[];
  const {invokeBackendEngine:call}=await renderer(t,req=>{
    received.push(req.op);
    if(req.op==="commit"){started.resolve();return write.promise}
    return Promise.resolve({response:"answer"});
  });
  const pending=call("commit");
  await started.promise;
  const stale=call("ask",{text:"synthetic old"});
  const next=call("settings");
  try{
    assert.equal(await by(760,stale),null);
    assert.deepEqual(received,["commit"]);
  }finally{write.resolve({ok:true});await Promise.all([pending,stale,next])}
  assert.deepEqual(received,["commit","settings"]);
  assert.equal((await call("ask",{text:"fresh"})).response,"answer");
});

test("TP0 取消问答经过专用回执，只发一次取消，释放旧问答的等待",async t=>{
  const old=Promise.withResolvers(),started=Promise.withResolvers(),messages=[];
  const {invokeBackendEngine:call}=await renderer(t,r=>{
    messages.push(r);
    if(r.op==="ask"&&r.text==="old"){started.resolve(r);return old.promise}
    return Promise.resolve(r.op==="cancelAnswer"?{cancelled:true}:{response:"fresh"});
  });
  const a=new AbortController();
  const first=call("ask",{text:"old"},{signal:a.signal});
  const sent=await started.promise;
  a.abort();
  try{
    assert.equal(await by(160,first),null);
    assert.match(sent.answerId,/^[0-9a-f-]{36}$/);
    assert.deepEqual(messages[1],{op:"cancelAnswer",answerId:sent.answerId});
    assert.equal((await by(200,call("ask",{text:"next"}))).response,"fresh");
    assert.notEqual(messages[2].answerId,sent.answerId);
  }finally{old.resolve({response:"obsolete"});await first}
  assert.equal(messages.filter(r=>r.op==="cancelAnswer").length,1);
});

test("TP0 未确认停止不能越过仍在运行的问答启动队列写入",async t=>{
  const old=Promise.withResolvers(),started=Promise.withResolvers(),messages=[];
  const {invokeBackendEngine:call}=await renderer(t,r=>{
    messages.push(r.op);
    if(r.op==="ask"){started.resolve();return old.promise}
    return Promise.resolve({cancelled:false});
  });
  const a=new AbortController(),first=call("ask",{text:"test"},{signal:a.signal});
  await started.promise;a.abort();
  const write=call("commit");
  try{
    await by(160,first);await delay(12);
    assert.deepEqual(messages,["ask","cancelAnswer"]);
  }finally{old.resolve({response:"old"});await write}
  assert.deepEqual(messages,["ask","cancelAnswer","commit"]);
});
