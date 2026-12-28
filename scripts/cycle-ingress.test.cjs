"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const path=require("node:path");
const {build}=require("./engine-build.cjs");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

test("统一事件只保留调度和版本属性，P0、轮询及预计算不争用前台名额",async()=>{
  const mod={exports:{}};
  const bundle=await build(path.resolve(__dirname,"../src/lib/service/cycle/ingress.ts"));
  new Function("module","require",bundle)(mod,require);
  const {eventOf,acquire}=mod.exports;
  const taskId=randomUUID(),marker="unregistered synthetic field";
  const module=(event,extra={})=>eventOf({action:"platform",event,taskId,version:6,inputs:{a:marker},...extra},2,false,12,34);
  const observed=module("run");
  assert.ok(Object.isFrozen(observed));
  assert.deepEqual(observed,{scope:"module",family:"platform",phase:"request",revision:6,
    entered:12,at:34,restricted:false,epoch:2});
  assert.equal(JSON.stringify(observed).includes(taskId),false);
  const scene=eventOf({action:"outcome",kind:"study",session:taskId},3,false,3,99);
  assert.equal(scene.scope,"scene");
  assert.equal(scene.phase,"evidence");
  assert.equal(module("leave",{quiet:true}).restricted,false);
  assert.equal(module("status",{quiet:true}).restricted,true);
  let active=0;
  const scheduler={enter(){active++;return ()=>active--}};
  for(const event of ["studyStop","discard","pause","leave","precompute","studyStatus"])
    assert.equal(acquire(module(event),scheduler),undefined);
  const first=acquire(scene,scheduler),second=acquire(observed,scheduler);
  assert.equal(active,2);first();second();assert.equal(active,0);
});

test("窗口切换私密再恢复时，旧场景的迟到答复不能跨代交付",async t=>{
  const agent=createServiceAgent(),started=Promise.withResolvers(),release=Promise.withResolvers();
  t.after(()=>agent.reset());
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,
    read:async()=>({}),feedback:async()=>{started.resolve();await release.promise;return {enabled:false,items:[]}}};
  const run=agent.handle({action:"execute",kind:"create",text:"sample a\nsample b",rules:["trim"]},host);
  const expired=assert.rejects(run,/服务已停止/);
  await started.promise;
  const quiet=await agent.handle({action:"platform",event:"catalog",quiet:true,taskId:randomUUID()},host);
  assert.equal(quiet.mode,"silent");
  release.resolve();
  await expired;
  assert.equal((await agent.handle({action:"platform",event:"catalog",taskId:randomUUID()},host)).ok,true);
});
