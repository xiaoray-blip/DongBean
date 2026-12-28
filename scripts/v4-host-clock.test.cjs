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

async function scene(t,execute){
  const f=setup(t),taskId=randomUUID();
  const cap={id:"host.use.demo",op:"use",domain:"tools",label:"本地测试",description:"仅合成输入",
    available:true,input:"text",output:"text",permission:"sandbox"};
  const design={version:1,title:"检查",summary:"核对流程",fields:[{id:"i",label:"输入",type:"text",required:true}],
    steps:[{id:"a",op:cap.id,from:["i"],label:"合成操作"}],views:[{id:"v",type:"text",label:"输出",from:"a"}]};
  f.host.platform={inventory:async()=>[cap],load:async()=>design,run:async(id,[s],ctx)=>execute(ctx,s)};
  const call=(event,args={})=>f.send({action:"platform",event,taskId,...args});
  const {version}=(await call("load",{moduleId:randomUUID()})).design;
  return {...f,call,run:()=>call("run",{version,inputs:{i:"synthetic input"}})};
}

test("T6/T7 原生授权单独计时，保留墙钟和原计算额度，未注入第二次授权",async t=>{
  let now=0,calls=0;
  t.mock.method(performance,"now",()=>now);
  const f=await scene(t,async({signal,confirming},value)=>{
    now+=40;
    const done=confirming();
    now+=4120;
    done();
    assert.throws(()=>confirming(),/确认已失效/);
    now+=125;
    signal.throwIfAborted();
    calls++;
    return value;
  });
  const r=await f.run();
  assert.equal(r.verified,true);assert.equal(calls,1);
  assert.equal(r.cycle.finishMs,1080);
  assert.equal(r.cycle.confirmationMs,4120);
  assert.equal(r.cycle.elapsedMs,165);
  assert.equal(r.cycle.firstResultMs,165);
  assert.equal(r.cycle.wallMs,4285);
  assert.equal(r.cycle.wallFirstMs,4285);
  assert.equal(r.cycle.finishWithinBudget,true);
  assert.equal(r.cycle.wallFinishWithinBudget,false);
  assert.equal(r.cycle.wallFirstWithinBudget,false);
});

test("C4 确认不能为慢调用刷新 T7，超期后不重放",async t=>{
  let now=0,calls=0;
  t.mock.method(performance,"now",()=>now);
  const f=await scene(t,async({confirming},s)=>{
    now+=300;
    const finish=confirming();
    now+=3600;finish();
    now+=800;calls++;return s;
  });
  const r=await f.run();
  assert.equal(calls,1);assert.equal(r.ok,false);
  assert.equal(r.cycle.outcome,"stopped");assert.equal(r.cycle.confirmationMs,3600);
  assert.equal(r.cycle.elapsedMs,1100);assert.equal(r.cycle.wallMs,4700);
  assert.equal(r.outputs,undefined);assert.equal(r.cycle.finishWithinBudget,false);
  assert.match(r.error,/未确认/);
});

test("TP0 等待确认时仍能撤权，过期回调不能启动宿主或生成收据",async t=>{
  const opened=Promise.withResolvers(),answer=Promise.withResolvers();
  let calls=0;
  const f=await scene(t,async({confirming,signal},s)=>{
    if(!confirming)throw Error("确认通道缺失");
    const done=confirming();
    opened.resolve(signal);
    await answer.promise;
    done();signal.throwIfAborted();calls++;
    return s;
  });
  const job=f.run();
  const signal=await Promise.race([opened.promise,job]);
  assert.ok(signal instanceof AbortSignal);
  await f.call("leave");
  await assert.rejects(job,/过期|停止|取消/);
  assert.equal(signal.aborted,true);
  answer.resolve();await delay(5);assert.equal(calls,0);
});

test("C2 没有结束原生确认的宿主不能伪报成功，也不能无限拖住窗口",async t=>{
  const f=await scene(t,async({confirming},s)=>{confirming();return s});
  const reply=await f.run();
  assert.equal(reply.ok,false);assert.equal(reply.outputs,undefined);
  let now=0;
  t.mock.method(performance,"now",()=>now);
  const g=await scene(t,async({confirming},s)=>{const close=confirming();now+=120001;close();return s});
  const timeout=await g.run();
  assert.equal(timeout.ok,false);assert.equal(timeout.outputs,undefined);
  assert.equal(timeout.cycle.outcome,"stopped");
});
