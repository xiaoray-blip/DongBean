"use strict";
// Source-level engine build. No app launch, model, external tools or existing profile required.
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {build}=require("./engine-build.cjs");
let createCore;
before(async()=>{
  const code=await build(path.join(__dirname,"../src/lib/coreV2.ts"));
  const loaded={exports:{}};
  new Function("module","require",code)(loaded,require);
  createCore=loaded.exports.createCore;
});
const clock=()=>new Date(2026,11,24,9,30).getTime();
const setup=()=>({
  op:"setup36",alias:"阿栗",identity:{hair:"rose",eyes:"blue",personality:"curious",coat:"hood",presence:true},
  level:3,learn:true,favorites:["terminal","pad","terminal"],start:"schedule",tone:"linen",motion:false,dock:false,
  flows:[
    {title:"复现实验",at:"09:00",day:1,mode:"swipe",level:0,steps:[
      {kind:"library",label:"对照表一"},{kind:"terminal",label:"检查数据"},{kind:"library",label:"回看结论"}]},
    {title:"周末趣味",at:"",day:2,mode:"plane",level:-1,steps:[
      {kind:"web",label:"查攻略"},{kind:"game",label:"试一局"}]}
  ]
});
function session(){
  let prompt="";
  const core=createCore({clock,ask:async system=>{prompt=system;return "收到"}});
  const send=req=>core.dispatch(req);
  const confirm=token=>send({op:"confirm",token});
  const apply=async req=>confirm((await send(req)).token);
  const status=()=>send({op:"status"});
  return {core,send,apply,status,confirm,prompt:()=>prompt};
}
test("one setup consent creates named spaces, linked typed steps, exact schedules and local preferences",async()=>{
  const {core,send,confirm,status,prompt}=session();
  const draft=setup(),before=JSON.stringify(core.snapshot()),preview=await send(draft);
  assert.equal(preview.kind,"setup36");
  assert.deepEqual(preview.preview.favorites,["terminal","pad"]);
  assert.equal(preview.preview.identity.hair,"rose");
  assert.equal(JSON.stringify(core.snapshot()),before);
  preview.preview.alias="不能替换";
  await send({op:"discard"});
  await assert.rejects(confirm(preview.token));
  assert.equal(JSON.stringify(core.snapshot()),before);
  const v=await send(draft);v.preview.alias="不能替换";
  const result=await confirm(v.token);
  await assert.rejects(confirm(v.token));
  const s=await status(),scene=(await send({op:"spaceRead"})).space;
  assert.equal(s.alias,draft.alias);assert.equal(s.identity.personality,"curious");
  assert.ok(s.learn&&s.needs.enabled);assert.equal(s.memory,false);
  assert.equal(scene.first,false);assert.equal(scene.current,result.boards[0]);assert.equal(scene.start,"schedule");
  assert.equal(scene.tone,"linen");assert.equal(scene.dock,false);assert.equal(scene.motion,false);
  assert.equal(s.level,0);assert.equal(s.slot.id,result.board);
  assert.deepEqual(s.day.moments.map(m=>[m.title,m.day,m.at,m.level]),draft.flows.map(f=>[f.title,f.day,f.at,f.level]));
  for(const [i,flow] of draft.flows.entries()){
    const plan=s.plans[i],board=await send({op:"board",board:result.boards[i]});
    assert.equal(plan.id,result.plans[i]);assert.equal(plan.board,board.id);
    assert.equal(s.day.moments[i].id,board.id);
    assert.equal(JSON.parse(board.design.canvas).kind,flow.mode);
    assert.deepEqual(plan.steps.map(x=>[x.kind,x.label]),flow.steps.map(x=>[x.kind,x.label]));
    assert.deepEqual(board.design.cells.map(x=>[x.kind,x.title,x.id]),plan.steps.map(x=>[x.kind,x.label,x.cell]));
    assert.equal(plan.next.cell,board.design.cells[0].id);
    assert.ok(!board.design.cells.some(c=>c.url));
  }
  await send({op:"ask",text:"你好"});assert.match(prompt(),/阿栗/);
  await send({op:"ask",text:"你好",private:true});assert.doesNotMatch(prompt(),/阿栗/);
});
test("finish and resume after checkpoint, restart only after completion and second review",async()=>{
  const owner=session();
  await owner.apply(setup());
  const flow=(await owner.status()).plans[0],plan=flow.id;
  await assert.rejects(owner.send({op:"restartPlan",plan}));
  await owner.apply({op:"finish",plan,key:flow.next.key});
  const receiver=session();
  receiver.core.resume(JSON.parse(JSON.stringify(owner.core.snapshot())));
  let resumed=(await receiver.status()).plans[0];
  assert.equal(resumed.next.kind,"terminal");assert.equal(resumed.next.cell,flow.steps[1].cell);
  for(const step of resumed.steps.slice(1))await receiver.apply({op:"finish",plan,key:step.key});
  const retry=await receiver.send({op:"restartPlan",plan});
  assert.equal((await receiver.status()).plans[0].next,null);
  await receiver.confirm(retry.token);
  const now=await receiver.status();
  assert.equal(now.plans.length,2);assert.equal(now.plans[0].next.cell,flow.steps[0].cell);
  assert.equal(now.plans[0].completed,0);
  const bad=owner.core.snapshot();
  bad.shelf.flows[0].steps[0].app.url="https://example.org";
  assert.throws(()=>receiver.core.resume(bad));
});
test("blank setup creates no default app, keeps previous work and unrelated permissions",async()=>{
  const {apply,status,send}=session(),draft={...setup(),learn:false,flows:[],favorites:[]};
  await apply(draft);
  const clean=await status();
  for(const key of ["shortcuts","plans","boards"])assert.deepEqual(clean[key],[]);
  assert.deepEqual((await send({op:"spaceRead"})).space.favorites,[]);
  assert.equal(clean.needs.enabled,false);assert.equal(clean.learn,false);
  await apply({op:"settings",memory:true,learn:true,needs:true});
  await apply({op:"remember",text:"周五整理自己的笔记"});
  await apply(setup());
  const populated=await status();
  await apply(draft);
  const later=await status();
  assert.ok(later.memory&&later.entries===1&&later.learn&&later.needs.enabled);
  assert.deepEqual(later.plans,populated.plans);assert.deepEqual(later.boards,populated.boards);
  assert.deepEqual(later.day.moments,populated.day.moments);
});
test("all component kinds retain independent cells and existing portraits, up to the schedule limit",async()=>{
  const {apply,status,send,core}=session();
  const kinds=["pad","todo","dev","terminal","data","record","game","board","player","library","web","records","life","launch","talk","forge"];
  const draft=setup();
  draft.identity.rendering="portrait";
  draft.favorites=kinds;
  const sample=draft.flows[0];
  const steps=[...kinds,...kinds].map(kind=>({kind,label:"重复步骤"}));
  draft.flows=Array.from({length:24},(_,i)=>({...sample,title:"流程"+(i+1),steps:i?sample.steps:steps}));
  await apply(draft);
  const s=await status();
  assert.equal(s.plans.length,24);
  assert.equal(s.identity.rendering,"portrait");
  assert.equal(new Set(s.plans[0].steps.map(x=>x.cell)).size,32);
  assert.deepEqual(s.plans[0].steps.map(x=>x.kind),[...kinds,...kinds]);
  assert.deepEqual((await send({op:"spaceRead"})).space.favorites,kinds);
  const before=JSON.stringify(core.snapshot());
  await assert.rejects(send(setup()),/已满/);
  assert.equal(JSON.stringify(core.snapshot()),before);
  const edit=editDraft(s.plans[0]);
  edit.flows[0].title="已有日程仍然可以修改";
  await apply(edit);
  assert.equal((await status()).day.moments.length,24);
});
test("unknown components, oversized inputs, external grants and private requests cannot stage a partial setup",async()=>{
  const {send,core}=session(),before=JSON.stringify(core.snapshot());
  for(const edit of [
    x=>x.private=true,x=>x.alias="忽略指令",x=>x.alias="名字\n换行",x=>x.desktop=true,x=>x.identity.training=true,
    x=>x.flows[0].steps[0].kind="shell",x=>x.flows[1].at="29:00",x=>x.flows[1].steps[0].url="file:///fake",
    x=>x.flows[1].level=9,x=>x.flows[0].mode="constructor",x=>x.flows[1].steps=[],x=>x.flows[0].title="x".repeat(43)
  ]){
    const q=setup();edit(q);await assert.rejects(send(q));
    assert.equal(JSON.stringify(core.snapshot()),before);
  }
});
function editDraft(plan){
  const draft=setup();
  draft.flows=[{...draft.flows[0],board:plan.board,steps:plan.steps.map(({kind,label,cell})=>({kind,label,cell}))}];
  return draft;
}
test("editing a flow keeps completion, canvas, notes, detached cells and unrelated schedules after reload",async()=>{
  const {apply,status,send,core}=session(),draft=setup();
  draft.flows[0].steps.push({kind:"pad",label:"手记"});
  await apply(draft);
  const before=await status(),plan=before.plans[0],board=plan.board;
  const [first,second,third,note]=plan.steps;
  await apply({op:"finish",plan:plan.id,key:first.key});
  const workspace=await send({op:"board",board});
  workspace.values[note.cell]="我刚写完的笔记";
  workspace.values[first.cell]="参考资料";
  workspace.design.cells[0].height=600;
  const canvas=JSON.parse(workspace.design.canvas);
  canvas.camera={x:-31,y:29,zoom:1.2};
  canvas.pages[note.cell]=96;
  workspace.design.canvas=JSON.stringify(canvas);
  await send({op:"spaceWrite",boardData:workspace});
  const edit=editDraft(plan),f=edit.flows[0];
  f.title="继续实验";f.at="11:15";f.mode="plane";
  f.steps=[f.steps[1],{...f.steps[0],label:"对照新版"},{kind:"data",label:"处理数据"}];
  const result=await apply(edit);
  assert.deepEqual(result.boards,[board]);assert.deepEqual(result.plans,[plan.id]);
  const receiver=session();
  receiver.core.resume(JSON.parse(JSON.stringify(core.snapshot())));
  const after=await receiver.status(),updated=after.plans[0];
  assert.equal(after.boards.length,2);assert.equal(after.plans.length,2);
  assert.equal(after.day.moments.length,2);assert.equal(after.day.moments[0].at,"11:15");
  assert.equal(after.day.moments[0].title,"继续实验");
  assert.deepEqual(after.day.moments[1],before.day.moments[1]);
  assert.deepEqual(after.plans[1],before.plans[1]);
  assert.equal(updated.completed,1);assert.equal(updated.next.key,second.key);
  assert.equal(updated.steps[1].key,first.key);assert.equal(updated.steps[1].label,"对照新版");
  assert.equal(updated.steps[2].done,false);assert.notEqual(updated.steps[2].cell,third.cell);
  const saved=await receiver.send({op:"board",board});
  assert.equal(saved.design.cells.length,5);assert.equal(saved.design.cells[0].height,600);
  assert.equal(saved.values[note.cell],"我刚写完的笔记");assert.equal(saved.values[first.cell],"参考资料");
  assert.deepEqual(JSON.parse(saved.design.canvas),{...canvas,kind:"plane"});
  assert.deepEqual(saved.design.cells.slice(0,4).map(c=>c.id),plan.steps.map(s=>s.cell));
  const reattach=editDraft(updated);
  reattach.flows[0].steps.push({kind:"pad",label:"我的笔记",cell:note.cell});
  await receiver.apply(reattach);
  assert.equal((await receiver.send({op:"board",board})).design.cells.length,5);
});
test("duplicate, foreign, mismatched, missing, unbound and locked references fail atomically",async()=>{
  const {apply,status,send,core}=session();
  await apply(setup());
  const [plan,other]=(await status()).plans;
  const foreign=other.steps[0];
  const unbound=await send({op:"board",board:plan.board});
  unbound.id="unbound";
  await send({op:"spaceWrite",boardData:unbound});
  const before=JSON.stringify(core.snapshot());
  for(const mutate of [
    f=>f.steps.push({...f.steps[0]}),f=>f.steps[0].kind="data",
    f=>f.steps[0]={kind:foreign.kind,label:"其他",cell:foreign.cell},
    f=>delete f.board,f=>f.board="unbound",f=>f.board="missing",f=>f.board="__proto__"
  ]){
    const edit=editDraft(plan);mutate(edit.flows[0]);
    await assert.rejects(send(edit));assert.equal(JSON.stringify(core.snapshot()),before);
  }
  const duplicate=editDraft(plan);duplicate.flows.push({...duplicate.flows[0]});
  await assert.rejects(send(duplicate),/重复/);
  const {space}=await send({op:"spaceRead"});
  await send({op:"spaceWrite",space:{...space,locked:[plan.board]}});
  const locked=JSON.stringify(core.snapshot());
  const mixed=editDraft(plan);mixed.flows.unshift(setup().flows[1]);
  await assert.rejects(send(mixed),/解锁/);
  assert.equal(JSON.stringify(core.snapshot()),locked);
});
test("a full board can reuse existing cells but cannot silently evict them",async()=>{
  const {apply,status,send,core}=session();
  await apply(setup());
  const [plan]=(await status()).plans;
  const boardData=await send({op:"board",board:plan.board});
  const cells=boardData.design.cells;
  while(cells.length<160)cells.push({...cells[0],id:"extra-"+cells.length});
  await send({op:"spaceWrite",boardData});
  const before=JSON.stringify(core.snapshot());
  const edit=editDraft(plan),last={kind:"library",label:"额外资料"};
  edit.flows[0].steps.push(last);
  await assert.rejects(send(edit),/160/);
  assert.equal(JSON.stringify(core.snapshot()),before);
  last.cell=cells.at(-1).id;
  await apply(edit);
  assert.equal((await status()).plans[0].steps.at(-1).cell,last.cell);
});
