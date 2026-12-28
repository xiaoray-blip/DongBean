"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],
  platform:"node",bundle:true,format:"cjs",external:["*?worker&inline"],write:false}).outputFiles[0].text;
function setup(t,probe) {
  const mod={exports:{}};
  new Function("module","require",bundle)(mod,require);
  const service=mod.exports.createServiceAgent(probe);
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

const pressure=()=>({idle:0,total:1,capacity:1024,free:0});
const forever=()=>new Promise(()=>{});
const {suites}=(()=>{
  const mod={exports:{}};
  const code=buildSync({entryPoints:[resolve(__dirname,"../src/lib/service/adaptive/assessment.ts")],
    platform:"node",bundle:true,format:"cjs",write:false}).outputFiles[0].text;
  new Function("module","require",code)(mod,require);
  return mod.exports;
})();
async function askSynthetic(_system,question){
  const {kind,phase}=JSON.parse(question);
  if(phase==="program")return JSON.stringify({prepare:[["trim","compact","unique"]],finish:["sort","number"]});
  const suite=suites[kind];
  if(!suite)return "{}";
  return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>[k,[suite[k].easy[1],suite[k].hard[1]]])));
}
const main={...list,rules:["trim","compact","unique","sort","number"]};
const ability={identity:"loopback-synthetic",source:"local",budget:2,
  ask:askSynthetic,current:async()=>true};
async function urgent(t){
  const {host,send}=setup(t,pressure);
  const taskId=randomUUID();
  host.feedback=async()=>({enabled:true,items:[],platform:{level:3,persistent:false,paused:false,actions:{}}});
  const begin=(event,x)=>send({action:"platform",taskId,event,...x});
  const {design}=await begin("design",{goal:"尽快逐行去重"});
  assert.ok(design);
  const call=()=>begin("run",{version:design.version,inputs:{[design.fields[0].id]:"b\na\nb"}});
  const first=await call();
  assert.ok(first.verified);
  return {call,host};
}
test("T6 / T7 高压紧急且已就绪的主结果不等待超预算的反馈写入",async t=>{
  const {call,host}=await urgent(t);
  let sent=0;
  host.feedback=()=>{sent++;return forever()};
  const result=await by(300,call());
  assert.equal(result.verified,true);
  assert.equal(Object.values(result.outputs)[0],"b\na");
  assert.equal(result.cycle.reused,1);
  assert.equal(result.cycle.journalIncomplete,true);
  assert.equal(sent,1);
  assert.equal(result.cycle.firstMs,50);
  assert.equal(result.cycle.firstWithinBudget,true,JSON.stringify(result.cycle));
  assert.equal(result.cycle.finishWithinBudget,true);
  assert.equal(result.suggestion,undefined);
});
test("T6 多个入口的方案报告共享一次查验窗口，不能逐个等待失联的通道",async t=>{
  const {host,send}=setup(t);
  host.assess=async()=>ability;
  await send(main);
  await send({action:"composeBoard",preset:"tree",operationId:randomUUID()});
  await send({action:"execute",kind:"study",text:"月球绕地球公转。月球反射太阳光。"});
  host.assess=forever;
  const reports=await by(245,send({action:"capabilities"}));
  assert.deepEqual(reports.reports,[]);
});
test("PREF 版本检查失败的同名通道仅供历史撤回，不进入当前首选或重启模型",async t=>{
  const {host,send}=setup(t);
  let current=true,asked=0;
  host.assess=async()=>({...ability,current:async()=>current,ask:async(...args)=>{asked++;return askSynthetic(...args)}});
  await send(main);
  const before=asked;
  assert.equal((await send({action:"capabilities"})).reports.length,1);
  current=false;
  const {reports}=await send({action:"capabilities"});
  assert.equal(reports.length,1);
  assert.equal(reports[0].allocation.historyOnly,true);
  assert.equal(reports[0].allocation.review,undefined);
  assert.equal(reports[0].allocation.feedbackId,undefined);
  const taskId=randomUUID(),call=(event,payload)=>send({action:"platform",event,taskId,...payload});
  const {design}=await call("design",{goal:"逐行去重"});
  const {cycle}=await call("run",{version:design.version,inputs:{[design.fields[0].id]:"b\na\nb"}});
  assert.equal(cycle.inventory.model,undefined);
  assert.equal(asked,before);
});
test("TP1 需要当前交互条件的设计在感知宿主失联时尽快停下，不读取材料和授权",async t=>{
  const {host,send}=setup(t,pressure);
  const calls=[];
  host.read=forever;
  host.assess=async()=>calls.push("assess");
  host.feedback=async()=>calls.push("feedback");
  const result=await by(285,send({action:"platform",taskId:randomUUID(),event:"design",goal:"逐行去重"}));
  assert.equal(result.ok,false);
  assert.equal(result.design,undefined);
  assert.match(result.error,/状态|上下文/);
  assert.deepEqual(calls,[]);
});
