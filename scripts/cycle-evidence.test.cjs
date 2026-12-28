"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const source=require("esbuild").buildSync({
  entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],bundle:true,write:false,
  target:"node22",platform:"node",format:"cjs",external:["*?worker&inline"]
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",source)(mod,require);
const {createServiceAgent}=mod.exports;

function fixture(t){
  const agent=createServiceAgent(),taskId=randomUUID(),journal=[],context=[];
  t.after(()=>agent.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async event=>{context.push(event);return {}},
    feedback:async event=>{
      journal.push(event);
      return {enabled:false,items:[],platform:{level:4,persistent:false,paused:false,actions:{}}};
    }};
  const send=(event,fields={})=>agent.handle({action:"platform",taskId,event,...fields},host);
  const design=async(goal="逐行去重")=>(await send("design",{goal})).design;
  const run=(d,value="3\n2\n1\n1",fields={})=>send("run",{version:d.version,inputs:{[d.fields[0].id]:value},...fields});
  const answer=(cycle,met=true)=>send(met?"satisfied":"unsatisfied",{version:cycle.version,runId:cycle.runId});
  return {agent,taskId,journal,context,host,send,design,run,answer};
}

test("目标、方案与用户评价独立关联，回执只能确认一次且不包含材料",async t=>{
  const f=fixture(t),d=await f.design(),marker="synthetic-evidence-marker";
  const result=await f.run(d,marker+"\n"+marker);
  const {cycle}=result,e=cycle.evaluation;
  assert.equal(result.taskId,f.taskId);
  assert.equal(e.origin,"design");
  assert.equal(e.goalVersion,d.version);
  assert.equal(e.attempt,1);
  assert.equal(e.material,"fields");
  assert.equal(e.expectedViews,d.views.length);
  assert.equal(e.deliveredViews,e.expectedViews);
  assert.equal(e.execution,"verified");
  assert.equal(e.feedback,"pending");
  assert.equal(e.attention,"observe");
  assert.equal(e.withinBudget,cycle.elapsedMs<=cycle.finishMs);
  assert.ok(e.goalAt<=e.startedAt&&e.startedAt<=e.evaluatedAt);
  assert.equal(e.answeredAt,undefined);
  assert.doesNotMatch(JSON.stringify([cycle,f.journal]),/synthetic-evidence-marker/);
  assert.doesNotMatch(JSON.stringify(f.journal),/goalVersion|runId|evaluatedAt|attention/);
  e.feedback="met";
  const copy=await f.send("complete",{version:d.version});
  assert.equal(copy.cycle.evaluation.feedback,"pending");
  copy.cycle.evaluation.deliveredViews=0;
  const confirmed=(await f.answer(cycle,false)).cycle;
  assert.equal(confirmed.evaluation.deliveredViews,e.expectedViews);
  assert.equal(confirmed.evaluation.execution,"verified");
  assert.equal(confirmed.evaluation.feedback,"unmet");
  assert.equal(confirmed.evaluation.attention,"adjust");
  assert.ok(confirmed.evaluation.answeredAt>=e.evaluatedAt);
  await assert.rejects(f.answer(cycle));
  assert.equal(f.journal.filter(item=>item.event==="failed").length,0);
  await assert.rejects(f.run(d,"x",{evaluation:e}));
  await assert.rejects(f.run(d,"x",{startedAt:0}));
});

test("新增建议步骤保留最初目标，修改目标另立版本，撤销仅恢复历史目标",async t=>{
  const f=fixture(t),d=await f.design(),first=await f.run(d);
  assert.ok(first.suggestion);
  const adopted=(await f.send("next",{version:d.version,suggestionId:first.suggestion.id})).design;
  const after=(await f.run(adopted)).cycle;
  assert.equal(after.evaluation.origin,"next");
  assert.equal(after.evaluation.goalVersion,d.version);
  assert.equal(after.evaluation.goalAt,first.cycle.evaluation.goalAt);
  assert.equal(after.evaluation.expectedViews,d.views.length);
  assert.ok(adopted.views.length>d.views.length);
  assert.equal(after.version,adopted.version);
  assert.notEqual(after.version,after.evaluation.goalVersion);
  await assert.rejects(f.answer(first.cycle));
  const changed=(await f.send("revise",{version:adopted.version,design:adopted})).design;
  const revision=(await f.run(changed)).cycle;
  assert.equal(revision.evaluation.origin,"revise");
  assert.equal(revision.evaluation.goalVersion,changed.version);
  assert.equal(revision.evaluation.expectedViews,changed.views.length);
  const restored=(await f.send("undo",{version:changed.version})).design;
  const undone=(await f.run(restored)).cycle;
  assert.equal(undone.evaluation.origin,"undo");
  assert.equal(undone.evaluation.goalVersion,d.version);
  assert.ok(undone.version>changed.version);
  await assert.rejects(f.answer(after));
  await assert.rejects(f.answer(revision));
});

test("已解决后同方案保持静默，主动纠正后重新核对，未回答的新一轮保持未知",async t=>{
  const f=fixture(t),d=await f.design(),a=await f.run(d);
  const met=await f.answer(a.cycle);
  assert.equal(met.cycle.evaluation.attention,"quiet");
  const count=f.context.length;
  for(const event of ["status","inspect","inspect"]){
    const reply=await f.send(event);
    assert.equal(reply.suggestion,undefined);
  }
  const preview=await f.send("precompute",{version:d.version,inputs:{[d.fields[0].id]:"3\n1\n1"}});
  assert.equal(preview.accepted,false);
  const quiet=await f.run(d);
  assert.equal(quiet.suggestion,undefined);
  assert.equal(quiet.cycle.evaluation.attention,"quiet");
  assert.equal(quiet.cycle.evaluation.reason,"repeat");
  assert.equal(quiet.cycle.evaluation.attempt,2);
  assert.equal(quiet.cycle.outcome,"unknown");
  assert.equal(quiet.cycle.evaluation.feedback,"pending");
  assert.equal(f.context.length,count);
  assert.equal((await f.answer(quiet.cycle,false)).mode,"guide");
  const retry=await f.run(d);
  assert.equal(retry.cycle.depth,"deep");
  assert.equal(retry.cycle.evaluation.reason,"correction");
  assert.equal(retry.cycle.evaluation.attention,"observe");
  assert.ok(retry.suggestion);
  assert.equal(retry.cycle.evaluation.feedback,"pending");
  assert.equal((await f.answer(retry.cycle)).cycle.outcome,"met");
  const changed=(await f.send("revise",{version:d.version,goal:"再排序"})).design;
  assert.equal((await f.run(changed)).cycle.evaluation.attention,"observe");
});

test("部分交付只统计实际释放的视图，首次技术失败与用户主动纠正分开计数",async t=>{
  const f=fixture(t);
  f.host.platform={load:async()=>({
    version:1,title:"合成示例",summary:"独立结果",
    fields:[{id:"input",label:"材料",type:"textarea",required:true}],
    steps:[{id:"plain",op:"local.upper",label:"大写",from:["input"]},
      {id:"stats",op:"local.describe",label:"汇总",from:["input"]}],
    views:[{id:"letters",type:"text",label:"大写",from:"plain"},
      {id:"metrics",type:"metrics",label:"汇总",from:"stats"}]
  })};
  const d=(await f.send("load",{moduleId:randomUUID()})).design;
  const initial=await f.run(d,"1\n2");
  assert.equal(initial.cycle.evaluation.origin,"load");
  await f.answer(initial.cycle,false);
  const incomplete=await f.run(d,"bad",{allowPartial:true});
  assert.equal(incomplete.mode,"hint");
  assert.equal(incomplete.cycle.evaluation.execution,"partial");
  assert.equal(incomplete.cycle.evaluation.expectedViews,2);
  assert.equal(incomplete.cycle.evaluation.deliveredViews,1);
  assert.equal(incomplete.cycle.evaluation.feedback,"unavailable");
  assert.equal(incomplete.cycle.evaluation.attention,"retry");
  assert.equal(incomplete.cycle.runId,undefined);
  const failed=await f.run(d,"bad");
  assert.equal(failed.cycle.evaluation.deliveredViews,0);
  assert.equal(failed.cycle.evaluation.execution,"failed");
  assert.equal(failed.cycle.evaluation.feedback,"unavailable");
  assert.equal(failed.mode,"guide");
  const fixed=await f.run(d,"2\n3");
  assert.equal(fixed.cycle.evaluation.reason,"retry");
  assert.equal(fixed.cycle.evaluation.deliveredViews,2);
  assert.equal(fixed.cycle.evaluation.feedback,"pending");
  await f.answer(fixed.cycle);
  const relapse=await f.run(d,"bad");
  assert.equal(relapse.cycle.evaluation.attention,"retry");
  assert.equal((await f.run(d,"3\n4")).cycle.evaluation.attention,"observe");
});

test("被动查看不取消前台执行，暂停、撤权和离开清除可确认的证据",async t=>{
  const f=fixture(t),d=await f.design();
  const started=Promise.withResolvers(),release=Promise.withResolvers(),real=f.host.feedback;
  f.host.feedback=async req=>{
    if(req.event==="complete"){started.resolve();await release.promise}
    return real(req);
  };
  const pending=f.run(d);
  await started.promise;
  assert.equal((await f.send("inspect")).cycle,undefined);
  assert.equal((await f.send("status")).mode,"silent");
  release.resolve();
  const a=await pending;
  assert.equal(a.cycle.evaluation.attempt,1);
  await f.send("pause",{version:d.version});
  assert.equal((await f.send("inspect")).cycle,undefined);
  await assert.rejects(f.answer(a.cycle));
  const paused=await f.run(d);
  assert.equal(paused.cycle.evaluation,undefined);
  assert.equal(paused.cycle.runId,undefined);
  await f.send("resume",{version:d.version});
  const b=await f.run(d);
  assert.equal(b.cycle.evaluation.attempt,1);
  f.agent.resetFeedback();
  await assert.rejects(f.answer(b.cycle));
  const c=await f.run(d);
  await f.send("leave");
  await assert.rejects(f.answer(c.cycle));
});
