"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");

const source=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
    'export {PlatformService} from "./platform/platform";',
    'export {ExecutionWindow} from "./cycle/window";',
    'export {TaskCycle,decide} from "./cycle/decision";',
    'export {ForegroundScenes} from "./cycle/foreground";',
    'export {EvaluationState,bindGoal} from "./platform/evidence";',
    'export {ServiceScheduler} from "./cycle/scheduler";',
    'export {localTransforms} from "./platform/registry";',
    'export {bindExecution} from "./platform/execute";',
    'export {ResultCache} from "./cycle/cache";'
  ].join("\n")},
  bundle:true,platform:"node",format:"cjs",external:["*?worker&inline"],write:false
}).outputFiles[0].text;
const load=new Function("module","require","performance",source);

function scene(t){
  const clock={at:0,now(){return this.at}},mod={exports:{}};
  load(mod,require,clock);
  const lib=mod.exports,scheduler=new lib.ServiceScheduler();
  const engine=new lib.PlatformService(scheduler),stages=[],trace=[],journal=[];
  t.after(()=>{engine.reset();scheduler.reset()});
  const taskId=randomUUID();
  const step=(id,op,from)=>({id,label:id,op:"local."+op,from:[from]});
  const design={title:"两个分支",summary:"分别处理两份文本",version:1,
    fields:["a","b"].map(id=>({id,label:id,required:true,type:"textarea"})),
    steps:[step("rows","trim","a"),step("sorted","sort","rows"),step("single","upper","b")],
    views:["sorted","single"].map(from=>({id:"v_"+from,label:from,type:"list",from}))};
  const state={delay:0,ack:true,blocked:false};
  const inputs={a:"d\nb\na",b:"ok"};
  const host={id:randomUUID,guard(){},sensitive:()=>false,foreground:()=>true,blocked:()=>state.blocked,
    platform:{load:async()=>design,inventory:async()=>{clock.at+=state.delay;return []},
      run:()=>assert.fail("不调用外部工具")},
    progress(msg){stages.push(msg);return state.ack},
    feedback:async req=>{journal.push(req.event);return {}}};
  const send=(event,patch)=>engine.handle({taskId,action:"platform",event,...patch},host,
    {guard(){},restricted:()=>state.blocked});
  const open=async()=>{design.version=(await send("load",{moduleId:randomUUID()})).design.version;journal.length=0};
  const run=(patch={})=>send("run",{version:design.version,inputs,goal:"不用等",allowPartial:true,progressId:randomUUID(),...patch});
  return {...lib,scheduler,clock,engine,stages,trace,journal,design,inputs,host,state,taskId,open,run};
}

test("D2–D14 首次预算内先核验并推送最短独立分支，完整交付恢复用户定义的顺序",async t=>{
  const f=scene(t);
  await f.open();
  const result=await f.run();
  assert.equal(result.verified,true);
  assert.deepEqual(f.stages.map(s=>s.outputs),[{single:"OK"}]);
  assert.deepEqual(result.checks.map(x=>x.id),["rows","sorted","single"]);
  assert.deepEqual(Object.keys(result.outputs),["rows","sorted","single"]);
  assert.equal(result.outputs.sorted,"a\nb\nd");
  assert.equal(result.cycle.schedule,"branch");
  assert.equal(result.cycle.compared,2);
  assert.equal(result.cycle.firstResultKind,"stage");
  assert.equal(result.cycle.firstWithinBudget,true);
  assert.equal(result.cycle.evaluation.deliveredViews,2);
  assert.equal(result.cycle.outcome,"unknown");
});

test("D3–D5 原设计的可复用分支优先于更短的冷计算，未修改的全量命中不再比较",async t=>{
  const f=scene(t);
  await f.open();
  await f.run();
  f.stages.length=0;
  const delta=await f.run({inputs:{...f.inputs,b:"later"}});
  assert.equal(delta.cycle.matched,2);
  assert.equal(delta.cycle.reused,2);
  assert.deepEqual(f.stages.map(x=>x.outputs),[{sorted:"a\nb\nd"}]);
  assert.equal(delta.outputs.single,"LATER");
  assert.equal(delta.cycle.schedule,"declared");
  f.stages.length=0;
  const hit=await f.run({inputs:{...f.inputs,b:"later"}});
  assert.equal(hit.cycle.reused,3);
  assert.equal(hit.cycle.compared,1);
  assert.equal(hit.cycle.depth,"reuse");
  assert.equal(hit.cycle.firstResultKind,"complete");
  assert.deepEqual(f.stages,[]);
});

test("T6 目录晚到时仍在原 T7 内确认当前许可，授权分支继续推送且保留首响超期事实",async t=>{
  for(const changed of [false,true]){
    const f=scene(t);
    let paused=false;
    f.host.feedback=async req=>{
      f.journal.push(req.event);
      return {enabled:true,items:[],platform:{persistent:true,paused,level:4,actions:{}}};
    };
    await f.open();
    const a=await f.run({goal:undefined});
    assert.equal(a.verified,true);
    f.stages.length=f.journal.length=0;
    f.state.delay=480;
    paused=changed;
    const b=await f.run({goal:undefined,inputs:{...f.inputs,b:"next"}});
    assert.equal(b.verified,true);
    assert.equal(b.outputs.single,"NEXT");
    assert.equal(b.cycle.firstWithinBudget,false);
    assert.equal(b.cycle.finishWithinBudget,true);
    assert.equal(b.cycle.firstResultMs,480);
    assert.equal(f.journal[0],"read");
    if(changed){
      assert.equal(b.cycle.reused,0);
      assert.equal(b.cycle.evaluation,undefined);
      assert.deepEqual(f.stages,[]);
      assert.ok(f.journal.every(event=>event==="read"));
    }else{
      assert.equal(b.cycle.reused,2);
      assert.equal(b.cycle.firstResultKind,"stage");
      assert.equal(f.stages.length,1);
      assert.deepEqual(f.stages[0].outputs,{sorted:"a\nb\nd"});
    }
  }
});

test("D11→D13→D14 根据本轮已用时间预判尾段，首响到期前交接独立成果",async t=>{
  const f=scene(t);
  const catalog=f.localTransforms();
  for(const costly of [false,true])for(const [elapsed,stage] of [[10,false],[270,true]]){
    const base=f.design;
    // With a short b the scheduler moves upper first. A larger b keeps the
    // declared order, where sort is the first visible and independent leaf.
    const inputs=costly?{...f.inputs,b:"x".repeat(12001)}:f.inputs;
    const stages=[];
    const decision=f.decide(base,0,false,false,0);
    const adapter=catalog.get(costly?"local.sort":"local.upper"),verify=adapter.verify;
    adapter.verify=(...args)=>{f.clock.at=elapsed;return verify?.(...args)??true};
    try{
      const command=f.bindExecution(base,{action:"platform",event:"run",taskId:f.taskId,
        version:base.version,inputs,allowPartial:true,progressId:randomUUID()},catalog);
      const result=await command.run({signal:new AbortController().signal,guard(){},observed(){},
        window:decision.window,progress(part){stages.push(part);decision.sent()}});
      assert.equal(result.verified,true);
      assert.equal(stages.length,Number(stage));
      if(stage){
        const receipt=decision.receipt("unknown",0,new f.TaskCycle("test",f.scheduler));
        assert.equal(receipt.firstResultKind,"stage");
        assert.equal(receipt.firstWithinBudget,true);
        assert.equal(receipt.firstResultMs,elapsed);
        assert.deepEqual(stages[0].outputs,costly?{sorted:"a\nb\nd"}:{single:"OK"});
      }
    }finally{adapter.verify=verify;f.clock.at=0}
  }
});

test("CMD 先确定当前执行顺序再发指令，中间切换权限或暗换交付端都无效",async t=>{
  const f=scene(t),catalog=f.localTransforms();
  const req={action:"platform",event:"run",taskId:f.taskId,version:f.design.version,
    inputs:f.inputs,allowPartial:true,progressId:randomUUID()};
  const releases=[];
  const decision=f.decide(f.design,0,false,true,0);
  const hooks={signal:new AbortController().signal,guard(){},observed(){},
    window:decision.window,progress:view=>releases.push(view)};
  const prepared=f.bindExecution(f.design,req,catalog);
  const issued=prepared.issue(hooks);
  assert.equal(decision.window.report().schedule,"branch");
  assert.deepEqual(releases,[]);
  hooks.progress=()=>assert.fail("不可替换本轮的接收端");
  const completed=await issued.invoke();
  assert.equal(completed.verified,true);
  assert.equal(releases.length,1);
  await assert.rejects(issued.invoke());
  assert.throws(()=>prepared.issue(hooks));
  await assert.rejects(prepared.run(hooks));
  const run=f.bindExecution(f.design,req,catalog).issue(hooks);
  catalog.get("local.upper").capability.available=false;
  await assert.rejects(run.invoke());
  assert.equal(releases.length,1);
});

test("D13 禁止拆分、没有进度凭据或只剩依赖链时按原顺序执行",async t=>{
  for(const patch of [{allowPartial:false,progressId:undefined},{progressId:undefined},{}]){
    const f=scene(t);
    if(!Object.keys(patch).length){
      f.design.steps[2].from=["sorted"];f.design.fields.pop();delete f.inputs.b;
    }
    await f.open();
    const result=await f.run(patch);
    assert.equal(result.verified,true);
    assert.equal(result.cycle.firstResultKind,"complete");
    assert.equal(result.cycle.schedule,"declared");
    assert.equal(result.cycle.compared,1);
    assert.deepEqual(f.stages,[]);
  }
});

test("T6 宿主拒收阶段副本时以最终结果计时，无成功凭据时不冒充交付",async t=>{
  const f=scene(t);await f.open();
  f.state.ack=false;
  const result=await f.run();
  assert.equal(f.stages.length,1);
  assert.equal(result.cycle.firstResultKind,"complete");
  assert.equal(result.cycle.firstResultMs,result.cycle.elapsedMs);
  f.state.delay=20000;
  const stopped=await f.run({inputs:{a:"other",b:"changed"}});
  assert.equal(stopped.cycle.firstResultMs,undefined);
  assert.equal(stopped.cycle.runId,undefined);
});

test("T7 目录查询耗尽本轮完成预算时不启动任何新步骤，不产生失败反馈",async t=>{
  const f=scene(t);await f.open();
  f.state.delay=20000;
  const stopped=await f.run();
  assert.equal(stopped.ok,false);
  assert.equal(stopped.cycle.outcome,"stopped");
  assert.equal(stopped.cycle.evaluation.deliveredViews,0);
  assert.equal(stopped.cycle.finishWithinBudget,false);
  assert.match(stopped.error,/剩余 3 步/);
  assert.equal(stopped.outputs,undefined);
  assert.deepEqual(f.journal,[]);
  assert.deepEqual(f.stages,[]);
  f.state.delay=0;
  const retry=await f.run();
  assert.equal(retry.cycle.reused,0);
  assert.equal(retry.cycle.evaluation.reason,"retry");
});

test("T6、T7 比较原始单调时间，恰好达标与晚到四分之一毫秒可区分",async t=>{
  const f=scene(t),cycle=new f.TaskCycle("demo",f.scheduler);
  const decide=()=>f.decide(f.design,0,false,false,0);
  const {firstMs,finishMs}=decide().receipt("unknown",0,cycle);
  for(const over of [0,0.25]){
    const d=decide();
    f.clock.at=firstMs+over;
    d.sent();
    f.clock.at=finishMs+over;
    const receipt=d.receipt("unknown",0,cycle);
    assert.equal(receipt.firstWithinBudget,!over);
    assert.equal(receipt.finishWithinBudget,!over);
    assert.equal(receipt.elapsedMs,finishMs);
    const evaluated=new f.EvaluationState("load").evaluate(f.bindGoal(f.design),{},Date.now(),receipt,"verified");
    assert.equal(evaluated.withinBudget,!over);
    f.clock.at=0;
    const answer=new f.ForegroundScenes(f.scheduler);
    const result=await answer.answer(async()=>{f.clock.at=330+over;return {response:"ok"}},()=>{},1,false);
    assert.equal(result.serviceTurn.withinFirst,!over);
    f.clock.at=0;
  }
});

test("V6 推送阶段结果后立即撤权，后续分支、完成凭据与日志均停止",async t=>{
  const f=scene(t);await f.open();
  f.host.progress=()=>{f.state.blocked=true;return true};
  await assert.rejects(f.run(),/过期/);
  assert.deepEqual(f.journal,[]);
});
