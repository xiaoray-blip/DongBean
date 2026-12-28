"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

function scene(t){
  const agent=createServiceAgent(),taskId=randomUUID();
  t.after(()=>agent.reset());
  let reads=0;
  const host={id:randomUUID,sensitive:()=>false,guard(){},foreground:()=>true,blocked:()=>false,
    read:async()=>{reads++;return {}},feedback:async()=>{reads++;return {enabled:false,items:[]}}};
  const send=(event,args)=>agent.handle({action:"platform",event,taskId,...args},host);
  return {agent,host,send,reads:()=>reads};
}

test("R0 入口受限后，本轮后续读到已开放也不得读取上下文或生成设计",async t=>{
  const {host,send,reads}=scene(t);
  let checks=0;
  host.blocked=()=>++checks===1;
  const reply=await send("design",{goal:"逐行去重"});
  assert.equal(reads(),0);
  assert.equal(reply.mode,"silent");
  assert.equal(reply.design,undefined);
  assert.ok((await send("design",{goal:"逐行去重"})).design);
});

test("V6 目录读取跨过使用期时停止原指令，不能出具过期回执",async t=>{
  const {host,send,reads}=scene(t);
  let now=Date.now();
  t.mock.method(Date,"now",()=>now);
  const {design:d}=await send("design",{goal:"逐行去重"});
  const before=reads();
  host.platform={inventory:async()=>{now+=30*60000;return []},run(){assert.fail("不调用宿主工具")}};
  await assert.rejects(send("run",{version:d.version,inputs:{[d.fields[0].id]:"a\nb\na"}}),/过期/);
  assert.equal(reads(),before);
  delete host.platform;
  await assert.rejects(send("run",{version:d.version,inputs:{[d.fields[0].id]:"a\nb\na"}}));
  assert.ok((await send("design",{goal:"逐行去重"})).design.version>d.version);
});

test("T7 缓存前缀不启动过期宿主，独立纯分支仍能限时交付",async t=>{
  let now=0;
  t.mock.method(performance,"now",()=>now);
  t.mock.timers.enable({apis:["setTimeout"]});
  for(const mixed of [true,false]){
    const {agent,host,send,reads}=scene(t);
    const cap={id:"host.useSoftware.demo",op:"useSoftware",domain:"software",label:"示例",description:"合成测试",
      available:true,permission:"sandbox",input:"text",output:"text"};
    let calls=0,delay=0;
    host.platform={
      inventory:async()=>{now+=delay;return [cap]},
      load:async()=>({
        title:"前缀复用",summary:"先核验缓存，再决定是否启动下一步",version:1,
        fields:(mixed?["a"]:["a","b"]).map(id=>({id,label:id,type:"textarea",required:true})),
        steps:[{id:"one",label:"整理",op:"local.trim",from:["a"]},
          {id:"two",label:"转换",op:mixed?cap.id:"local.upper",from:[mixed?"one":"b"]}],
        views:["one","two"].map(from=>({id:"v_"+from,label:from,from,type:"text"}))
      }),
      run:async(_id,[text])=>{calls++;return text.toUpperCase()}
    };
    const {design:{version}}=await send("load",{moduleId:randomUUID()});
    const run=(b="x")=>send("run",{version,allowPartial:true,progressId:randomUUID(),
      inputs:mixed?{a:" abc "}:{a:" abc ",b}});
    assert.equal((await run()).verified,true);
    t.mock.timers.tick(32); // Run port preparation on the scheduler's idle turn.
    await Promise.resolve();
    const before=reads();
    // A port index alone cannot shorten the budget. Let the live binding
    // check spend the last 60 ms after the catalog returns, before step two.
    delay=1300;
    const readyAt=now+delay;
    host.foreground=()=>{if(now===readyAt)now+=61;return true};
    const stopped=await run("y");
    assert.equal(stopped.cycle.prepared,true);
    assert.equal(stopped.cycle.finishMs,1360);
    assert.equal(stopped.cycle.reused,1);
    assert.equal(calls,Number(mixed));
    assert.equal(stopped.cycle.outcome,"stopped");
    assert.equal(stopped.cycle.runId,undefined);
    assert.match(stopped.error,/剩余 1 步/);
    assert.deepEqual(stopped.outputs,mixed?undefined:{one:"abc"});
    assert.equal(reads(),before);
    delay=0;
    const retry=await run("y");
    assert.equal(retry.verified,true);
    assert.equal(retry.cycle.reused,1);
    assert.equal(calls,mixed?2:0);
    agent.reset();
  }
});

test("P1 对话与画布的回执只对当次请求有效，取消或换代后禁止交付",async t=>{
  const {agent,host,reads}=scene(t);
  const late=Promise.withResolvers();
  const pending=agent.answer(()=>late.promise,host.guard,false);
  const failed=assert.rejects(pending,/已停止/);
  agent.resetFeedback();
  late.resolve({response:"synthetic late result"});
  await failed;
  const answer=await agent.answer(async()=>({response:"synthetic response",via:"correction"}),host.guard,false);
  assert.equal(answer.via,"correction");
  assert.equal(answer.serviceTurn.outcome,"unknown");
  assert.equal(JSON.stringify(answer.serviceTurn).includes("synthetic"),false);
  await assert.rejects(agent.answer(async()=>({response:"  "}),host.guard,true),/答复/);
  const send=(event,operationId,template=2)=>agent.handle({action:"canvas",event,template,operationId},host);
  await assert.rejects(send("begin",undefined,5));
  const first=(await send("begin")).operationId;
  const next=(await send("begin")).operationId;
  assert.equal((await send("finish",first)).ok,false);
  assert.equal((await send("finish",next,1)).ok,false);
  assert.equal((await send("finish",next)).ok,true);
  assert.equal((await send("finish",next)).ok,false);
  const third=(await send("begin")).operationId;
  assert.equal((await send("cancel",third)).ok,true);
  assert.equal((await send("finish",third)).ok,false);
  const fourth=(await send("begin")).operationId;
  agent.reset();
  assert.equal((await send("finish",fourth)).ok,false);
  assert.equal(reads(),0);
});

const {buildSync}=require("esbuild");
const src=buildSync({stdin:{resolveDir:require("node:path").resolve(__dirname,"../src/lib/service/cycle"),
  contents:'export {ResearchProgram} from "./lab/program";export {ServiceScheduler} from "./scheduler";export {ForegroundScenes} from "./foreground";'},
  external:["*?worker&inline"],platform:"node",bundle:true,format:"cjs",write:false});
const mod={exports:{}};
new Function("module","require",src.outputFiles[0].text)(mod,require);
const {ResearchProgram,ServiceScheduler,ForegroundScenes}=mod.exports;
function timing(t){
  const idle=new Set(),timers=new Set();
  let now=0;
  const clock={now:()=>now,idle(fn){idle.add(fn);return ()=>idle.delete(fn)},
    after(ms,fn){const timer={due:ms+now,fn};timers.add(timer);return ()=>timers.delete(timer)}};
  const scheduler=new ServiceScheduler(clock);
  t.after(()=>scheduler.reset());
  return {scheduler,idle,clock,advance(ms){
    now+=ms;
    for(const item of [...timers])if(item.due<=now){timers.delete(item);item.fn()}
  }};
}
test("调度器在最后一个对话或画布完成之前不给后台任务分配空闲轮次",async t=>{
  const {scheduler,idle}=timing(t),scenes=new ForegroundScenes(scheduler);
  t.after(()=>scenes.reset());
  const gate=Promise.withResolvers();
  const waiting=scenes.answer(()=>gate.promise,()=>{},1,false);
  const canvas=(event,operationId)=>scenes.canvas({action:"canvas",event,template:1,operationId},
    {entered:performance.now(),epoch:1},{restricted:()=>false},{id:randomUUID,foreground:()=>true});
  const {operationId}=canvas("begin");
  scheduler.defer("research",4,()=>{});
  assert.equal(idle.size,0);
  gate.resolve({response:"demo"});
  await waiting;
  assert.equal(idle.size,0);
  canvas("finish",operationId);
  assert.equal(idle.size,1);
});
test("P4 未获排队名额或被高优先级挤出时立即停止，不报告在运行，不记录为研究失败",t=>{
  const {scheduler,clock,advance}=timing(t);
  const lab=new ResearchProgram(scheduler,"study",clock.now);
  const start=()=>lab.start("exact",false,()=>true);
  for(let i=0;i<32;i++)scheduler.defer("prepare"+i,3,()=>{});
  assert.equal(start().state,"stopped");
  scheduler.cancel("prepare0");
  assert.equal(start().state,"running");
  scheduler.defer("repair",2,()=>{});
  assert.equal(lab.status().state,"stopped");
  assert.deepEqual(lab.status().findings,[]);
  assert.equal(lab.status().remaining,9);
  scheduler.cancel("repair");
  assert.equal(start().state,"running");
  advance(12000);
  assert.equal(lab.status().state,"expired");
});

test("I2–I5 在执行器启动前辨认全量命中、差异与冷启动，正式核验独立计数",async t=>{
  const {host,send}=scene(t);
  host.platform={load:async()=>({
    title:"明细",summary:"独立处理两份输入",version:1,
    fields:["a","b"].map(id=>({id,label:id,required:true,type:"textarea"})),
    steps:[{id:"one",label:"去重",op:"local.unique",from:["a"]},{id:"two",label:"大写",op:"local.upper",from:["b"]}],
    views:["one","two"].map(from=>({id:"v"+from,type:"list",label:from,from}))
  })};
  const {design:{version}}=await send("load",{moduleId:randomUUID()});
  const run=async (b)=>send("run",{version,inputs:{a:"a\na",b}});
  const fresh=await run("new"),hit=await run("new"),delta=await run("next");
  assert.equal(fresh.cycle.selection,"compute");
  assert.equal(hit.cycle.selection,"reuse");
  assert.equal(delta.cycle.selection,"delta");
  assert.deepEqual([fresh,hit,delta].map(r=>r.cycle.matched),[0,2,1]);
  assert.deepEqual([fresh,hit,delta].map(r=>r.cycle.reused),[0,2,1]);
  assert.equal(delta.outputs.two,"NEXT");
  assert.equal(hit.cycle.depth,"reuse");
  assert.equal(delta.cycle.depth,"light");
  for(const {cycle} of [fresh,hit,delta]){
    assert.equal(cycle.firstResultMs,cycle.elapsedMs);
    assert.equal(cycle.firstResultKind,"complete");
    assert.ok(typeof cycle.firstWithinBudget==="boolean");
    assert.equal(cycle.evaluation.deliveredViews,2);
  }
});

test("H1 非数值文本指定为图表时不能被当成已交付的有效图表",async t=>{
  const {host,send}=scene(t);
  const {design:d}=await send("design",{goal:"逐行去重"});
  d.views[0].type="chart";
  const {design}=await send("revise",{design:d,version:d.version});
  const answer=await send("run",{version:design.version,inputs:{[d.fields[0].id]:"abc\ndef"}});
  assert.equal(answer.verified,false);
  assert.equal(answer.ok,false);
  assert.match(answer.error,/图表/);
  assert.equal(answer.cycle.runId,undefined);
  assert.equal(answer.cycle.firstResultMs,undefined);
  assert.equal(answer.cycle.evaluation.deliveredViews,0);
  assert.equal(answer.cycle.evaluation.feedback,"unavailable");
  assert.equal(answer.outputs,undefined);
});
