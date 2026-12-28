"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const path=require("node:path");
const out=buildSync({stdin:{contents:[
  'export {ServiceScheduler} from "./scheduler"',
  'export {BasePreparation} from "./basePreparation"',
  'export {TaskCycle} from "./decision"',
  'export {ResearchProgram} from "./lab/program"'
].join('\n'),resolveDir:path.resolve(__dirname,'../src/lib/service/cycle'),loader:'ts'},
  platform:"node",bundle:true,write:false,format:"cjs"}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",out)(mod,require);
const {ServiceScheduler,BasePreparation,TaskCycle,ResearchProgram}=mod.exports;
const settle=()=>new Promise(resolve=>setImmediate(resolve));

// The event loop cannot fire a timer while a JS call is computing or
// draining microtasks. Advance the monotonic clock without firing the alarm.
function blockedLoop(probe){
  const idle=new Set(),alarm=new Set();
  let now=performance.now();
  const scheduler=new ServiceScheduler({
    now:()=>now,
    idle(f){idle.add(f);return ()=>idle.delete(f)},
    after(_,f){alarm.add(f);return ()=>alarm.delete(f)}
  },probe);
  return {scheduler,alarm,idle,now:()=>now,spend:ms=>{now+=ms},
    start(){assert.equal(idle.size,1);const [f]=idle;idle.delete(f);f(4)}};
}

test("T8 预热返回前单调时间已到，即使计时器尚未触发也不能标记成就绪",async()=>{
  const flow=blockedLoop(),base=new BasePreparation(flow.scheduler);
  const access={guard(){},restricted:()=>false};
  const host={base:{confirm:async()=>true,available:()=>true,ready:()=>true,
    prepare:async()=>{flow.spend(30001);return true}},foreground:()=>true};
  assert.equal((await base.handle("queue",host,access)).accepted,true);
  flow.start();await settle();
  assert.equal((await base.handle("status",host,access)).state,"deferred");
  assert.equal(flow.alarm.size,0);
  assert.equal(flow.scheduler.canStartBackground(),true);
});

test("TP2 本轮纠正索引跨过排队和运行总时限，不能交给下一次决策",async()=>{
  const flow=blockedLoop(),cycle=new TaskCycle("fixture",flow.scheduler);
  const cap={id:"local.a",input:"text",output:"text",permission:"local"};
  const catalog=new Map([[cap.id,{capability:cap,run:async()=>""}]]);
  const d={steps:[{op:cap.id}]};
  const release=flow.scheduler.enter();
  cycle.prepare(d,catalog,()=>{flow.spend(2);return false},2);
  flow.spend(9999);
  release();flow.start();await settle();
  assert.equal(cycle.prepared(catalog),undefined);
  cycle.prepare(d,catalog,()=>false,2);
  flow.start();await settle();
  assert.ok(cycle.prepared(catalog) instanceof Map);
  cycle.reset();
});

test("T9 动态收紧后台运行时间，老回调不能取消同名新任务",async()=>{
  const flow=blockedLoop(()=>({idle:0,total:0,capacity:100,free:7.5}));
  const signals=[],wait=Promise.withResolvers(),run=[];
  let live;
  flow.scheduler.defer("work",3,async (signal,within)=>{
    signals.push(signal);live=within;
    await wait.promise;
    if(within())run.push("old");
  });
  flow.start();
  assert.equal(typeof live,"function");
  assert.equal(live(),true);
  // 50% pressure reduces this active P3 slice from 30 s to 15 s.
  flow.spend(14999);
  assert.equal(live(),true);
  flow.spend(1);
  assert.equal(live(),false);
  assert.equal(signals[0].aborted,true);
  flow.scheduler.defer("work",3,async(signal,within)=>{
    signals.push(signal);
    assert.equal(live(),false);
    if(within())run.push("new");
  });
  flow.start();wait.resolve();await settle();
  assert.deepEqual(run,["new"]);
  assert.equal(signals[1].aborted,false);
  assert.equal(flow.alarm.size,0);
});

test("TP4 研究运行中被新的前台需求打断，状态和未完成的验证一起作废",async()=>{
  const flow=blockedLoop(),lab=new ResearchProgram(flow.scheduler,"test",flow.now);
  let interrupt=false,release;
  const read=lab.start("intent",false,()=>{
    if(interrupt&&!release)release=flow.scheduler.enter();
    return true;
  });
  assert.equal(read.state,"running");
  interrupt=true;flow.start();await settle();
  assert.ok(release);
  const status=lab.status();
  assert.equal(status?.state,"stopped");
  assert.deepEqual(status.verified,[]);
  assert.equal(flow.alarm.size,0);
  release();
  assert.equal(flow.idle.size,0);
});
