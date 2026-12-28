"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const stub={exports:{}};
const bundle=buildSync({entryPoints:[path.resolve(__dirname,"../src/lib/humanCycle.ts")],
  bundle:true,platform:"node",format:"cjs",write:false});
new Function("module",bundle.outputFiles[0].text)(stub);
const {createHumanCycle}=stub.exports;
const monday=(hour,minute,add=0)=>+new Date(2026,11,21+add,hour,minute);
const schedule={days:[1],at:"23:45",minutes:30};
function session(){
  let now=monday(17,0);
  const clock=()=>now;
  const host=createHumanCycle(clock);
  const scene={current:"work",locked:[]};
  const state={world:{scene36:scene,boards:["work","other"].map(id=>({id,design:{canvas:"",cells:[{id:"notes"}]}})),resources:[]},shelf:{flows:[]}};
  const stage=(kind,preview,confirm)=>({kind,preview,confirm:()=>confirm(new AbortController().signal,{op:"confirm",token:"test"})});
  const send=(op,args={})=>host.route({op,...args},state,true,stage,()=>0,()=>{});
  const begin=(goal={aim:"rest",minutes:1})=>send("cyclePreview",{board:"work",...goal}).confirm();
  const keep=(trial,repeat)=>send("cycleDecide",{trial,decision:"keep",helped:true,repeat});
  return {clock,host,scene,state,send,begin,keep,set:v=>{now=v}};
}

test("only explicit approved local hours repeat, across midnight and after a local resume",async()=>{
  const {host,begin,keep,clock,set,state}=session();
  const a=await begin();
  assert.equal(a.evidence.quietUntil,clock()+60000);
  assert.equal(a.evidence.deferBackground,host.quiet());
  const supplied=structuredClone(schedule);
  const decision=keep(a.trial,supplied);
  assert.deepEqual(decision.preview.repeat,schedule);
  assert.equal(host.checkpoint(),undefined);
  supplied.days[0]=4;decision.preview.repeat.minutes=180;
  await decision.confirm();
  assert.deepEqual(host.status().retained[0].repeat,schedule);
  assert.equal(host.nextBoundary(),monday(17,1));
  set(monday(17,1));
  assert.equal(host.quiet(),false);
  assert.equal(host.nextBoundary(),monday(23,45));
  set(monday(23,45));
  assert.equal(host.status().quietUntil,monday(0,15,1));
  set(monday(0,14,1));
  const restored=createHumanCycle(clock);
  restored.resume(host.checkpoint(),state);
  assert.equal(restored.quiet(),true);
  assert.equal(restored.nextBoundary(),monday(0,15,1));
  set(monday(0,15,1));
  assert.equal(restored.quiet(),false);
  assert.equal(restored.nextBoundary(),monday(23,45,7));
});

test("scope, lock, stop, undo and forget control only approved occurrences",async()=>{
  const {host,scene,state,send,begin,keep,set}=session();
  await keep((await begin()).trial,schedule).confirm();
  set(monday(23,46));
  assert(host.quiet());
  scene.current="other";host.reconcile(state);assert(!host.quiet());assert.equal(host.nextBoundary(),undefined);
  scene.current="work";scene.locked=["work"];host.reconcile(state);assert(!host.quiet());
  scene.locked=[];host.reconcile(state);assert(host.quiet());
  send("cycleEnd");assert(!host.quiet());
  host.reconcile(state);assert(!host.quiet());
  set(monday(23,46,7));assert(host.quiet());
  host.clear();assert(!host.quiet());
  set(monday(23,46,14));assert(host.quiet());
  const scope={aim:"rest",board:"work"};
  await keep((await begin()).trial,{days:[4],at:"08:00",minutes:15}).confirm();
  set(monday(23,50,14));assert(!host.quiet());
  await send("cycleUndo",scope).confirm();
  assert(host.quiet());
  await send("cycleForget",scope).confirm();
  assert(!host.quiet());assert.equal(host.nextBoundary(),undefined);assert.equal(host.checkpoint(),undefined);
});

test("ordinary rest has no schedule; repeat requires rest, explicit keep and strict validation",async()=>{
  const {host,begin,keep,set,send,clock,state}=session();
  const a=await begin();
  for(const bad of [null,{...schedule,days:[]},{...schedule,days:[0,0]},{...schedule,days:[7]},{...schedule,days:[0.5]},
    {...schedule,at:"24:00"},{...schedule,minutes:0},{...schedule,minutes:241},{...schedule,grant:true}]){
    assert.throws(()=>keep(a.trial,bad));
  }
  assert.throws(()=>send("cycleDecide",{trial:a.trial,decision:"once",repeat:schedule}));
  await keep(a.trial).confirm();
  set(monday(23,46));assert(!host.quiet());assert.equal(host.nextBoundary(),undefined);
  const tamper=host.checkpoint();tamper.records[0].versions[0].repeat={...schedule,grant:true};
  assert.throws(()=>createHumanCycle(clock).resume(tamper,state));
  const layout=await begin({aim:"layout",mode:"cards"});
  assert.equal(layout.evidence.mode,host.layout("work"));
  assert.equal(layout.evidence.source,"grid");assert(layout.evidence.preserved);
  assert.equal(layout.evidence.cells,1);
  assert.throws(()=>keep(layout.trial,schedule));
  send("cycleDecide",{trial:layout.trial,decision:"reject"});
  assert.equal(host.layout("work"),undefined);
});

test("switching away during a temporary rest cannot quiet another workspace",async()=>{
  const {host,scene,state,begin,keep}=session();
  const a=await begin();
  const decision=keep(a.trial,schedule);
  scene.current="other";host.reconcile(state);
  assert(!host.quiet());
  await assert.rejects(decision.confirm());
  scene.current="work";host.reconcile(state);
  assert(!host.quiet());
  assert.equal(host.checkpoint(),undefined);
});
