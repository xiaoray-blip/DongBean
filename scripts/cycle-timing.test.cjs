"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {randomUUID}=require("node:crypto");
const {buildSync}=require("esbuild");

const source=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib"),contents:[
    'export {createServiceAgent} from "./serviceAgent";',
    'export {TaskCycle} from "./service/cycle/decision";',
    'export {ServiceScheduler} from "./service/cycle/scheduler";',
    'export {DeviceLoad} from "./service/cycle/device";'
  ].join("\n")},
  platform:"node",format:"cjs",bundle:true,write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const evaluate=new Function("module","require","performance",source);
function fixture(){
  let now=0;
  const idle=new Set(),timers=new Map(),mod={exports:{}};
  const clock={now:()=>now,
    idle(callback){idle.add(callback);return ()=>idle.delete(callback)},
    after(ms,callback){timers.set(callback,now+ms);return ()=>timers.delete(callback)}};
  evaluate(mod,require,clock);
  const sample={capacity:100,free:30,idle:100,total:200};
  const scheduler=new mod.exports.ServiceScheduler(clock,()=>({...sample}));
  function tick(ms){
    now+=ms;
    for(const [callback,due] of timers)if(due<=now){timers.delete(callback);callback()}
  }
  async function turn(){
    assert.equal(idle.size,1);
    const [next]=idle;
    idle.delete(next);
    next(8);
    await Promise.resolve();
  }
  return {...mod.exports,scheduler,sample,idle,timers,tick,turn};
}

test("仅读取汇总值，限制采样频率，跨长空档和重置不沿用旧 CPU 负载",()=>{
  const {DeviceLoad,sample}=fixture();
  let count=0;
  const device=new DeviceLoad(()=>{count++;return sample});
  assert.equal(device.read(0),0);
  sample.total+=100;
  sample.idle+=1;
  assert.equal(device.read(499),0);
  assert.equal(count,1);
  assert.equal(device.read(500),1);
  sample.total+=100;
  assert.equal(device.read(6000),0);
  sample.total+=100;
  assert.equal(device.read(6500),1);
  device.reset();
  assert.equal(device.read(6501),0);
  sample.free=1;
  assert.equal(device.read(7001),1);
  assert.equal(new DeviceLoad(()=>{throw Error("计数器不可用")}).read(0),0);
  assert.equal(new DeviceLoad(()=>({idle:Infinity,total:0,free:NaN,capacity:0})).read(0),0);
});

test("中度压力仅推迟 P4，高压同时推迟 P3，P2、前台与停止不排队",async()=>{
  const {scheduler,sample,turn,tick,idle,timers}=fixture(),ran=[];
  sample.free=6;
  for(const priority of [4,3])scheduler.defer("p"+priority,priority,()=>ran.push(priority));
  await turn();
  await turn();
  assert.deepEqual(ran,[3]);
  assert.equal(idle.size,0);
  assert.equal(timers.size,1);
  sample.free=1;
  tick(500);
  scheduler.defer("another",3,()=>ran.push(3));
  await turn();
  assert.deepEqual(ran,[3]);
  scheduler.defer("retry",2,()=>ran.push(2));
  assert.equal(timers.size,0);
  await turn();
  await turn();
  assert.deepEqual(ran,[3,2]);
  const release=scheduler.enter();
  assert.equal(timers.size+idle.size,0);
  sample.free=30;
  tick(500);
  release();
  await turn();
  assert.deepEqual(ran,[3,2,3]);
  scheduler.cancel("p4");
  assert.equal(idle.size+timers.size,0);
});

test("异步预计算运行中升压会中止，迟到答复不能发布或清除新任务",async()=>{
  const {scheduler,sample,turn,tick,timers}=fixture();
  const pending=Promise.withResolvers(),done=[];
  let active;
  scheduler.defer("stale",3,async signal=>{
    active=signal;
    await pending.promise;
    if(!signal.aborted)done.push("stale");
  });
  await turn();
  tick(500);
  assert.equal(active.aborted,false);
  sample.free=1;
  tick(500);
  assert.equal(active.aborted,true);
  scheduler.defer("foreground-help",2,()=>done.push("current"));
  pending.resolve();
  await turn();
  assert.deepEqual(done,["current"]);
  assert.equal(timers.size,0);
});

test("排队时限包括前台占用时间，同名替换不会被旧截止时间取消",async()=>{
  const {scheduler,turn,tick,timers,idle}=fixture(),ran=[];
  const release=scheduler.enter();
  scheduler.defer("preview",3,()=>ran.push("stale"),20);
  scheduler.defer("preview",3,()=>ran.push("fresh"),100);
  scheduler.defer("expired",3,()=>ran.push("expired"),30);
  assert.equal(timers.size,2);
  tick(31);
  assert.equal(timers.size,1);
  release();
  await turn();
  assert.deepEqual(ran,["fresh"]);
  assert.equal(timers.size+idle.size,0);
});

test("实际分级改变比较范围，已用时间、输入大小和用户明确意图影响是否值得再试",()=>{
  const {TaskCycle,scheduler,tick}=fixture();
  const cycle=new TaskCycle("unit",scheduler);
  const decide=(steps,reuse=0,goal="")=>cycle.decide({steps:Array(steps)},0,false,false,0,0,goal).optional(reuse);
  const cases=[decide(1,1),decide(1),decide(2),decide(6)];
  const edges=Array.from({length:24},()=>({priority:5,text:"x",goal:"experience",cap:{permission:"local"}}));
  assert.deepEqual(cases.map(c=>c.select(edges).length),[5,9,10,10]);
  const mixed=edges.map((e,i)=>i%3?{...e,cap:{permission:"sandbox"}}:e);
  assert.deepEqual(cases.map(c=>c.select(mixed).length),[7,12,18,24]);
  const costly={...edges[0],priority:2,text:"x".repeat(12000)};
  assert.deepEqual(cases[1].select([costly]),[]);
  const requested={...costly,goal:"immediate"};
  assert.deepEqual(cases[1].select([requested]),[requested]);
  assert.deepEqual(decide(1,0,"质量优先").select([costly]),[costly]);
  tick(69);
  assert.deepEqual(cases[1].select([requested]),[]);
});

test("本次等待选择可以覆盖目标偏好，既不续时也不改变下一次执行",()=>{
  const {TaskCycle,scheduler}=fixture();
  const d={version:2,steps:[{}]},cycle=new TaskCycle("scope",scheduler,"不用等，先给结果");
  const plan=goal=>cycle.decide(d,0,false,false,0,0,goal);
  assert.equal(plan().optional(0).ms,0);
  const patient=plan("不赶时间，可以多等一会");
  assert.ok(patient.optional(0).ms>plan("速度优先").optional(0).ms);
  assert.equal(patient.receipt("unknown",0,cycle).depth,"deep");
  assert.equal(plan().optional(0).ms,0);
  assert.equal(plan("我不愿意多等").optional(0).ms,0);
  assert.equal(plan("质量优先").optional(0,{paused:true}).ms,0);
});

test("可信工厂压缩首次和完成预算，运行偏好只影响可选建议，仍核验原结果并等待确认",async t=>{
  async function run(free,goal){
    const {createServiceAgent,sample}=fixture();
    let calls=0,reads=0;
    const journal=[],taskId=randomUUID();
    const agent=createServiceAgent(()=>{calls++;return {...sample,free}});
    t.after(()=>agent.reset());
    const host={id:randomUUID,blocked:()=>false,guard(){},sensitive:()=>false,foreground:()=>true,
      read:async()=>{reads++;return {}},
      feedback:async req=>{
        journal.push(req.event);
        return {enabled:true,items:[],platform:{level:4,paused:false,persistent:true,actions:{}}};
      }};
    const send=(event,args)=>agent.handle({action:"platform",taskId,event,...args},host);
    const {design}=await send("design",{goal:"逐行排序"});
    journal.length=reads=0;
    const version=design.version,inputs={[design.fields[0].id]:"B\nA\nA"};
    await assert.rejects(send("run",{version,inputs,load:0}));
    const result=await send("run",{version,inputs,goal});
    assert.equal(result.verified,true);
    assert.deepEqual(Object.values(result.outputs),["A\nA\nB"]);
    assert.ok(result.checks.every(check=>check.verified));
    assert.equal(result.cycle.outcome,"unknown");
    assert.equal(calls,1);
    assert.doesNotMatch(JSON.stringify(result.cycle),/capacity|free|idle|total|pressure/);
    if(goal==="无需等待"){
      assert.equal(reads,0);
      assert.deepEqual(journal,["complete"]);
      assert.equal(result.suggestion,undefined);
    }else assert.ok(reads>0);
    const confirmed=await send("satisfied",{version,runId:result.cycle.runId});
    assert.equal(confirmed.cycle.outcome,"met");
    return result.cycle;
  }
  const idle=await run(30,""),busy=await run(1,""),quick=await run(30,"无需等待");
  assert.ok(busy.firstMs<idle.firstMs&&busy.finishMs<idle.finishMs);
  assert.ok(quick.firstMs<idle.firstMs);
});
