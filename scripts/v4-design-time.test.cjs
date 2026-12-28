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

function design(t){
  const {host,send}=setup(t);
  host.platform={};
  return {host,start:(extra={})=>send({action:"platform",event:"design",taskId:randomUUID(),goal:"按行拆分，再去重",...extra})};
}

test("R0/I1 交互状态必须有效，失败与静默均不能启动能力查询或模型提案",async t=>{
  const {host,start}=design(t);
  let called=0;
  host.platform={inventory:async()=>{called++;return []},run:async()=>assert.fail(),
    propose:async()=>{called++}};
  for(const state of [undefined,null,0,[],{quiet:true},{journey:{quiet:true}},"failure"]){
    host.read=async()=>{if(state==="failure")throw Error("offline");return state};
    const r=await start({allowLocalModel:true});
    assert.equal(r.mode,"silent");
    assert.equal(r.design,undefined);
  }
  assert.equal(called,0);
});

test("T6 设计预算覆盖目录和选中后的读取，已经掌握的有效上下文不因目录返回较晚而丢失",async t=>{
  const {host,start}=design(t);
  let now=0;
  t.mock.method(performance,"now",()=>now);
  host.platform={inventory:async()=>{now+=135;return []},run:async()=>assert.fail()};
  host.read=async()=>{now+=4;return {}};
  host.feedback=async()=>{now+=11;return {}};
  const r=await start({goal:"请本机模型按行拆分，再去重"});
  assert.ok(r.design);
  assert.equal(r.selection.elapsedMs,150);
  assert.equal(r.selection.withinFirst,true);
  assert.equal(r.selection.withinFinish,true);
});

test("D11 已有完整的长链规则候选也不为可选模型花尽 T7，明确质量优先另计",async t=>{
  const {host,start}=design(t);
  let now=0,launched=0;
  t.mock.method(performance,"now",()=>now);
  const goal="按行拆开、去掉首尾空格、转成大写、按自然顺序排列、去重，最后再编号";
  const candidate=(await start({goal})).design;
  assert.equal(candidate.steps.length,6);
  host.platform.propose=async()=>{now+=701;launched++;return structuredClone(candidate)};
  const r=await start({goal:"教我"+goal,allowLocalModel:true});
  assert.equal(r.selection.reason,"deadline");
  assert.equal(r.selection.source,"rules");
  assert.equal(r.selection.withinFirst,false);
  assert.equal(r.selection.withinFinish,true);
  const deep=await start({goal:"质量优先"+goal,allowLocalModel:true});
  assert.equal(deep.selection.source,"model");
  assert.equal(deep.selection.withinFirst,false);
  assert.equal(deep.selection.withinFinish,true);
  assert.equal(launched,2);
});

test("I10 提案不得在原生确认未结束时返回已同意，计入总墙钟且不重复发出",async t=>{
  const {host,start}=design(t);
  let now=0,resume,count=0;
  t.mock.method(performance,"now",()=>now);
  host.platform.propose=async(_goal,_caps,_signal,_hint,confirming)=>{
    count++;resume=confirming();now+=350;
    return ["local.split","local.unique"];
  };
  const r=await start({allowLocalModel:true});
  assert.equal(r.selection.source,"rules");
  assert.notEqual(r.selection.reason,"agreed");
  assert.equal(r.selection.confirmationMs,350);
  assert.equal(r.selection.elapsedMs,350);
  resume();
  assert.equal(count,1);
});

test("T6 查目录无响应时，在原始等待目标内结束，旧结果无权控制后续设计",async t=>{
  const {host,start}=design(t);
  const late=Promise.withResolvers();
  let held;
  host.platform={inventory:({signal})=>{held=signal;return late.promise},run:async()=>assert.fail()};
  const r=await by(570,start());
  assert.equal(r.ok,false);
  assert.match(r.error,/目录/);
  assert.equal(r.design,undefined);
  assert.equal(held.aborted,true);
  late.resolve([]);
  host.platform={};
  assert.ok((await start()).design);
});
