"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const code=require("esbuild").buildSync({stdin:{resolveDir:resolve(__dirname,"../src"),contents:[
  'export {moduleIntent,moduleFollowup,moduleControl} from "./platform/generated/intent";',
  'export {createServiceAgent} from "./lib/serviceAgent";'
].join("\n")},bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const app={exports:{}};
new Function("module","require",code)(app,require);
const {createServiceAgent,moduleIntent,moduleControl,moduleFollowup}=app.exports;

function scene(t){
  const service=createServiceAgent(),taskId=randomUUID(),proposals=[];
  t.after(()=>service.reset());
  const host={id:randomUUID,foreground:()=>true,guard(){},blocked:()=>false,sensitive:()=>false,read:async()=>({}),
    feedback:async()=>({enabled:false,items:[],platform:{paused:false,level:3,persistent:false,actions:{}}}),
    platform:{propose:async()=>{proposals.push(1)}}};
  const send=(event,fields)=>service.handle({action:"platform",taskId,event,...fields},host);
  return {send,proposals};
}

test("否定等待不等于否定本轮操作，探测、规划和运行共用明确的即时意图",async t=>{
  const {send,proposals}=scene(t);
  for(const lead of ["不用等","请别等","无需等待","不要等待","别让我等","我不想等","不愿意多等"]){
    const goal=lead+"，按行拆分";
    assert.equal(moduleControl(goal),undefined);
    assert.equal(moduleIntent(goal),"probe",goal);
    assert.equal((await send("probe",{goal})).accepted,true,goal);
    const reply=await send("design",{goal,allowLocalModel:true});
    assert.equal(reply.selection.reason,"immediate",goal);
    assert.equal(reply.selection.firstMs,165,goal);
    assert.equal(reply.selection.finishMs,540,goal);
    assert.deepEqual(reply.design.steps.map(s=>s.op),["local.split"]);
    const {version,fields}=reply.design;
    const run=await send("run",{version,inputs:{[fields[0].id]:"A\nB\nA"}});
    assert.equal(run.cycle.firstMs,165);
    assert.equal(run.cycle.finishMs,540);
    assert.equal(run.verified,true);
    assert.equal(run.suggestion,undefined);
    assert.deepEqual(Object.values(run.outputs),["A\nB\nA"]);
  }
  assert.deepEqual(proposals,[]);
  assert.equal(moduleFollowup("不用等，追加编号"),true);
  const goal="请立即给我结果，逐行去重";
  assert.equal((await send("probe",{goal})).accepted,false);

});

test("等待前缀不能覆盖拒绝、疑问、延后、缺失步骤或既有确认",async t=>{
  const {send,proposals}=scene(t);
  const base=await send("design",{goal:"按行拆分"});
  const {version}=base.design;
  for(const goal of ["不用等","不用等，先不要排序","无需等待，停止运行","别等，取消本次任务",
    "请不用等，按行拆分吗？","别等，如何按行拆分","不用等，我想知道逐行去重","不用等，可不可以按行拆分",
    "不用等，明天按行拆分","不用等，暂停帮助"]){
    assert.equal(moduleIntent(goal),undefined,goal);
    assert.equal(moduleFollowup(goal),false,goal);
    assert.equal((await send("probe",{goal})).accepted,false,goal);
    assert.equal((await send("revise",{goal,version})).design,undefined,goal);
  }
  const incomplete=await send("revise",{version,goal:"不用等，追加编号，再翻译成英文"});
  assert.ok(incomplete.clarify);
  assert.equal(incomplete.design,undefined);
  const check=await send("run",{version,inputs:{f1:"a\na"}});
  assert.equal(check.cycle.firstMs,330);
  assert.deepEqual(Object.values(check.outputs),["a\na"]);
  assert.equal(moduleIntent("不要等我确认就逐行去重"),undefined);
  assert.equal(moduleControl("暂停帮助"),"pause");
  const pending=await send("design",{goal:"无需等待，按行拆分，再设置提醒",allowLocalModel:true});
  assert.deepEqual(pending.design.steps.map(step=>step.op),["local.split"]);
  assert.deepEqual(pending.handoff.map(item=>item.op),["agenda"]);
  const local=await send("run",{version:pending.design.version,inputs:{f1:"A\nB"}});
  assert.equal(local.verified,true);
  assert.deepEqual(Object.values(local.outputs),["A\nB"]);
  assert.deepEqual(local.handoff.map(item=>item.op),["agenda"]);
  assert.deepEqual(proposals,[]);
});
