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

test("U2 / R5 / CMD 服务入口固定原始意图，异步等待时调用者改写命令不影响执行",async t=>{
  const f=setup(t);
  const wait=Promise.withResolvers(),started=Promise.withResolvers();
  f.host.feedback=async()=>{started.resolve();return wait.promise};
  const request={...list,rules:["unique"],text:"Z\nA\nZ"};
  const pending=f.send(request);
  await started.promise;
  request.text="changed";request.rules[0]="number";request.kind="study";
  wait.resolve({enabled:false,items:[]});
  const result=await pending;
  assert.equal(result.kind,"create");
  assert.equal(result.result.output,"Z\nA");
});

test("U6 / R0–R7 真实宿主操作持有前台占用，只关联获准的类别，切换档案不接收迟到结果",async t=>{
  const {service,send}=setup(t);
  const bound=()=>{},allowed=()=>false;
  const entry=Promise.withResolvers(),late=Promise.withResolvers();
  let count=0;
  const r=service.application("readFiles",async signal=>{count++;entry.resolve(signal);return late.promise},bound,allowed);
  const rejected=assert.rejects(r,/停止|过期|abort/i);
  const saved=await by(400,entry.promise);
  assert.equal(service.canStartBackground(),false);
  service.reset();
  assert.equal(saved.aborted,true);
  try{await by(250,rejected)}finally{late.resolve("never-record-this")}
  assert.equal(service.canStartBackground(),true);
  assert.equal(count,1);
  assert.deepEqual(service.activity(),[]);
  await assert.rejects(service.application("arbitrary",async()=>count++,bound,allowed));
  assert.equal(count,1);
  await assert.rejects(service.application("native",async()=>count++,bound,()=>true));
  assert.equal(count,1);
  const result=await service.application("readFiles",async()=>({file:"synthetic-secret"}),bound,allowed);
  assert.equal(result.file,"synthetic-secret");
  const row=service.activity().at(-1);
  assert.equal(row.family,"readFiles");
  assert.equal(row.scope,"scene");
  assert.equal(row.phase,"request");
  assert.equal(row.outcome,"unknown");
  assert.equal(row.action,"resources");
  assert.equal(row.execution,"observed");
  assert.equal(JSON.stringify(service.activity()).includes("synthetic-secret"),false);
  await assert.rejects(send({action:"native",event:"readFiles"}));
});

test("S / E / K / W / T 按任务关联正式交付、使用与反馈，停止后不再自动介入",async t=>{
  const f=setup(t);
  const result=await f.send({...list,assist:true,text:"synthetic-content\nB\nB"});
  const latest=()=>f.service.activity().find(row=>row.scene==="create");
  const a=latest();
  assert.equal(a.execution,"verified");
  assert.equal(a.outcome,"unknown");
  assert.equal(a.attention,"observe");
  assert.equal(a.action,"task");
  assert.equal(a.experience,"unknown");
  assert.equal(a.gap,"none");
  assert.ok(a.firstMs>0&&a.finishMs>a.firstMs&&a.elapsedMs>=0);
  const report=session=>f.send({action:"outcome",kind:"create",session,event:"keep"});
  assert.equal((await report(randomUUID())).recorded,false);
  assert.deepEqual(latest(),a);
  assert.equal((await report(result.session)).recorded,true);
  const b=latest();
  assert.equal(b.goal,a.goal);
  assert.equal(b.attention,"quiet");
  assert.equal(b.outcome,"unknown");
  assert.equal(b.experience,"kept");
  const muted=await f.send({action:"assist",kind:"create",assistId:result.assistId,event:"inspect"});
  assert.equal(muted.mode,"silent");
  assert.equal(muted.offer,undefined);
  const next=await f.send({...list,text:"Z\nX\nX"});
  assert.notEqual(latest().goal,b.goal);
  assert.equal(latest().attention,"observe");
  assert.equal((await report(result.session)).recorded,false);
  assert.equal((await f.send({action:"outcome",kind:"create",session:next.session,event:"failed"})).recorded,true);
  assert.equal(latest().experience,"difficulty");
  assert.equal(latest().attention,"adjust");
  assert.equal(latest().gap,"reported");
  const trace=JSON.stringify(f.service.activity());
  assert.doesNotMatch(trace,/synthetic-content|"text"|session|assistId/);
  assert.equal(trace.includes(result.session),false);
});

test("U3 / N1 / N2 / M / L 工作模块原目标与执行版本相互关联，真正的确认才变更满意状态",async t=>{
  const {service,send}=setup(t),taskId=randomUUID();
  const call=(event,attrs={})=>send({action:"platform",event,taskId,...attrs});
  const d=await call("design",{goal:"按行拆分"});
  const latest=()=>service.activity().find(r=>r.scene==="module");
  const a=latest(),id=d.design.fields[0].id,version=d.design.version;
  assert.equal(a.intent,"new");assert.equal(a.revision,version);
  const run=()=>call("run",{version,inputs:{[id]:"synthetic-content\nb"}});
  const r=await run();
  assert.equal(latest().goal,a.goal);
  assert.equal(latest().intent,"resume");
  assert.equal(latest().action,"task");
  assert.equal(latest().execution,"verified");
  assert.equal(latest().outcome,"unknown");
  await call("unsatisfied",{version,runId:r.cycle.runId});
  assert.equal(latest().outcome,"unmet");
  assert.equal(latest().attention,"adjust");
  const again=await run();
  assert.equal(latest().goal,a.goal);
  await call("satisfied",{version,runId:again.cycle.runId});
  assert.equal(latest().attention,"quiet");
  assert.equal(latest().outcome,"met");
  assert.doesNotMatch(JSON.stringify(latest()),/synthetic-content|按行拆分/);
  assert.equal(JSON.stringify(latest()).includes(taskId),false);
  await call("leave");
  assert.equal(latest(),undefined);
});
test("R0 / V2 受限、敏感和过期请求不留下会话记录，不能在请求上伪造审查状态",async t=>{
  const {service,host,send}=setup(t);
  host.sensitive=()=>true;
  await send(list);
  assert.deepEqual(service.activity(),[]);
  host.sensitive=()=>false;
  await send(list);
  const first=service.activity();
  assert.equal(first.length,1);
  first[0].outcome="met";
  assert.equal(service.activity()[0].outcome,"unknown");
  await assert.rejects(send({...list,goal:3,activity:{outcome:"met"}}));
  await service.answer(async()=>({response:"local"}),()=>{},false);
  assert.equal(service.activity().at(-1).scene,"ask");
  await send({...list,private:true});
  assert.deepEqual(service.activity(),[]);
  await service.answer(async()=>({response:"local"}),()=>{},true);
  assert.deepEqual(service.activity(),[]);
});
