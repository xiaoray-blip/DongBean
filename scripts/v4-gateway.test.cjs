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
test("TP1 迟到的问答不阻塞独立计划、清单、工作模块与画布，均经过正式服务校验",async t=>{
  const {send}=setup(t),ask=Promise.withResolvers();
  const calls=[];
  const {invokeBackendEngine:call}=await renderer(t,({op,...request})=>{
    calls.push(op);
    return op==="ask"?ask.promise:send(request);
  });
  const old=call("ask");
  const taskId=randomUUID();
  const work=(event,rest)=>call("serviceAgent",{action:"platform",taskId,event,...rest});
  try{
    const [plan,made,module,canvas]=await by(420,Promise.all([
      call("serviceAgent",{action:"plan",kind:"create",text:"逐行去重"}),
      call("serviceAgent",list),work("design",{goal:"逐行去重"}),
      call("serviceAgent",{action:"canvas",event:"begin",template:1})
    ]));
    assert.equal(plan.kind,"create");
    assert.equal(made.result.output,"a\nb");
    assert.equal(made.verified,true);
    const {version,fields}=module.design;
    const run=await by(420,work("run",{version,inputs:{[fields[0].id]:"7\n7\n9"}}));
    assert.equal(Object.values(run.outputs).at(-1),"7\n9");
    assert.equal(run.verified,true);
    assert.equal((await by(190,call("serviceAgent",{action:"canvas",event:"finish",
      template:1,operationId:canvas.operationId}))).ok,true);
    assert.equal(calls.filter(op=>op==="ask").length,1);
  }finally{ask.resolve({response:"ok"});await old}
});
test("TP0 停止释放当前和排队的调用，新会话不继承挂起任务，旧回复不能到达",async t=>{
  const started=Promise.withResolvers(),wait=Promise.withResolvers(),received=[];
  const {invokeBackendEngine:call,cancelPlatformTasks:cancel}=await renderer(t,req=>{
    received.push(req.text);
    if(req.text==="first"){started.resolve();return wait.promise}
    return Promise.resolve(req.text);
  });
  const prior=call("ask",{text:"first"});
  await started.promise;
  const blocked=call("ask",{text:"blocked"});
  cancel();
  try{
    assert.deepEqual(await by(180,Promise.all([prior,blocked,call("ask",{text:"fresh"})])),[null,null,"fresh"]);
    assert.deepEqual(received,["first","fresh"]);
  }finally{wait.resolve("old");await Promise.all([prior,blocked])}
  assert.deepEqual(received,["first","fresh"]);
});
test("TP0 仅放弃当前界面的等待不会重发、抢占或解锁正在执行的引擎写入",async t=>{
  const first=Promise.withResolvers(),started=Promise.withResolvers(),received=[];
  const {invokeBackendEngine:call}=await renderer(t,req=>{
    received.push(req.op);
    if(req.op==="commit"){started.resolve();return first.promise}
    return Promise.resolve(req.op);
  });
  const controller=new AbortController();
  const work=call("commit",{},{signal:controller.signal});
  await started.promise;controller.abort();
  const queued=call("ask");
  try{assert.equal(await by(180,work),null);assert.deepEqual(received,["commit"])}
  finally{first.resolve("late")}
  assert.equal(await queued,"ask");
  assert.deepEqual(received,["commit","ask"]);
});
