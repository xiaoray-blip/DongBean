"use strict";
// Offline only. Use the real allocator, a public synthetic exam, and a
// manually drained P4 queue. No provider, user material, timers or profiles.
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {build}=require("./engine-build.cjs");

async function load(name){
  const source=await build(resolve(__dirname,"../src/lib/service/adaptive",name+".ts"));
  const mod={exports:{}};
  new Function("module","require",source)(mod,require);
  return mod.exports;
}
let Allocator,suites;
before(async()=>{[{Allocator},{suites}]=await Promise.all(["allocator","assessment"].map(load))});

function fixture(){
  const jobs=new Map();
  const allocator=new Allocator({
    defer(key,priority,work){
      assert.equal(priority,4);
      jobs.set(key,work);
    },
    cancel(key){jobs.delete(key)}
  });
  const state={calls:0,executed:[],quality:{ab:74,a:65,b:65},work:{},
    offer:{prepare:"a",finish:"b"},denied:new Set()};
  const code=p=>(p.prepare??"")+(p.finish??"")||"tool";
  const recipe={key:"same-goal",instructions:"public exercise",
    trial(p){if(state.denied.has(code(p)))throw Error("invalid");return 4},
    benchmark(p){return {checks:4,quality:state.quality[code(p)]??50,work:state.work[code(p)]??10}},
    execute(p){state.executed.push(code(p));return code(p)}};
  const endpoint={identity:"model-a",source:"local",budget:2,current:async()=>true,
    ask:async(_,message)=>{
      state.calls++;
      if(JSON.parse(message).phase==="program")return JSON.stringify(state.offer);
      return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>{
        const question=suites.create[k];
        return [k,k===state.weak?[]:[question.easy[1],question.hard[1]]];
      })));
    }};
  const context={host:{assess:async()=>endpoint,blocked:()=>false},guard(){},restricted:()=>false};
  const run=()=>allocator.run("create",suites.create,recipe,context);
  async function review(){
    const job=jobs.get("compete:create");
    if(!job)return false;
    jobs.delete("compete:create");
    const before=[state.calls,state.executed.length];
    await job(new AbortController().signal);
    assert.deepEqual([state.calls,state.executed.length],before,"P4 不得请求模型或执行任务");
    return true;
  }
  async function round(){
    for(let n=0;n<3;n++)await run();
    assert.equal(await review(),true);
  }
  const vote=(result,id,event)=>{
    allocator.issued("create",id,result.allocation);
    allocator.outcome("create",id,event);
  };
  return {allocator,context,recipe,endpoint,state,run,vote,review,round};
}

for(const timing of ["排队中","复评后"]){
  test("X5、X17、X26 旧版每次都获好评，仍允许稳定更优的方案晋升 · "+timing,async()=>{
    const f=fixture();
    const original=await f.run();
    f.vote(original,"initial","keep");
    f.state.quality.a=98;
    for(let i=0;i<2;i++){
      const same=await f.run();
      assert.equal(same.allocation.candidateId,original.allocation.candidateId);
      if(timing==="排队中")f.vote(same,"use-"+i,"export");
      assert.equal(await f.review(),true,"有效好评不能饿死已到期的复评");
      if(timing==="复评后")f.vote(same,"use-"+i,"export");
    }
    const promoted=await f.run();
    assert.equal(promoted.value,"a");
    assert.notEqual(promoted.allocation.candidateId,original.allocation.candidateId);
    assert.deepEqual(promoted.allocation.steps[0].observed,{accepted:0,rejected:0});
    f.vote(promoted,"bad","failed");
    const restored=await f.run();
    assert.equal(restored.value,"ab");
    assert.equal(restored.allocation.steps[0].observed.accepted,3);
    assert.equal(f.state.calls,2);
  });
}

test("X13 至 X17 低质量的省时方案不能遮住另一个达标的高质量方案",async()=>{
  const f=fixture();
  const old=await f.run();
  Object.assign(f.state.quality,{a:73,b:79});
  f.state.work.a=1;
  await f.round();
  assert.equal((await f.run()).allocation.candidateId,old.allocation.candidateId);
  await f.round();
  assert.equal((await f.run()).value,"b");
  assert.equal(f.state.executed.includes("a"),false);
  assert.equal(f.state.calls,2);
});

test("X10、X21 模型未通过收尾题时只让已验证的本机收尾参与协同",async()=>{
  const f=fixture();
  f.state.weak="finish";
  f.state.quality.az=99;
  f.recipe.capability={revision:"z1",steps:[{stage:"finish",value:"z"}]};
  assert.equal((await f.run()).value,"a");
  await f.round();
  await f.round();
  const improved=await f.run();
  assert.equal(improved.value,"az");
  assert.deepEqual(improved.allocation.steps.map(s=>[s.mode,s.passed]),[["model",2],["tool",0]]);
  f.recipe.capability.steps=[];
  assert.equal((await f.run()).value,"a");
  assert.equal(f.state.executed.includes("ab"),false);
  assert.equal(f.state.calls,2);
});

test("X1、X7、X10 不同模型换代后，本机步骤也可搭配新模型的独立步骤",async()=>{
  const f=fixture();
  await f.run();
  f.endpoint.identity="model-b";
  f.state.offer={prepare:"x",finish:"y"};
  Object.assign(f.state.quality,{xy:81,x:66,y:64,az:75,xz:97});
  f.recipe.capability={revision:"z1",steps:[{stage:"finish",value:"z"}]};
  assert.equal((await f.run()).value,"ab");
  assert.equal(await f.review(),true);
  await f.round();
  const winner=await f.run();
  assert.equal(winner.value,"xz");
  assert.deepEqual(winner.allocation.steps.map(s=>s.mode),["model","tool"]);
  assert.equal(f.state.calls,4);
});

test("X21、V6 最后一次核对期间撤销调用预算，不能交付已缓存的模型方案",async()=>{
  const f=fixture();
  await f.run();
  f.endpoint.current=async()=>{f.endpoint.budget=0;return true};
  assert.equal((await f.run()).value,"tool");
  assert.equal(f.state.calls,2);
});

test("X21、V6 最后一次核对期间旧测验到期，不能沿用过期成绩",async t=>{
  t.mock.timers.enable({apis:["Date"],now:1000});
  const f=fixture();
  await f.run();
  f.endpoint.current=async()=>{t.mock.timers.tick(300001);return true};
  assert.equal((await f.run()).value,"tool");
  f.endpoint.current=async()=>true;
  const next=await f.run();
  assert.equal(next.allocation.calls,2);
  assert.equal(next.allocation.reused,false);
});

test("X12、X21 本机参数不能越过任务范围、样本核验或当前版本",async()=>{
  for(const cause of ["disabled","invalid","changed","withdrawn"]){
    const f=fixture();
    f.state.weak="finish";
    f.state.quality.az=99;
    f.recipe.capability={revision:"z1",steps:[{stage:"finish",value:"z"}]};
    await f.run();
    await f.round();
    await f.round();
    if(cause==="disabled")f.recipe.candidateStages=["prepare"];
    if(cause==="invalid")f.state.denied.add("az");
    if(cause==="changed")f.recipe.capability.revision="z2";
    if(cause==="withdrawn")f.recipe.capability.steps=[];
    assert.equal((await f.run()).value,"a",cause);
    assert.equal(f.state.executed.includes("az"),false,cause);
  }
});

test("X17、X21 连胜后新增好评足以抵消小幅优势时，最终复核保留原方案",async()=>{
  const f=fixture();
  await f.run();
  f.state.quality.a=75.5;
  await f.round();
  for(let i=0;i<2;i++)await f.run();
  const old=await f.run();
  assert.equal(await f.review(),true);
  f.vote(old,"praise","keep");
  const same=await f.run();
  assert.equal(same.value,"ab");
  assert.equal(same.allocation.candidateId,old.allocation.candidateId);
  assert.equal(same.allocation.steps[0].observed.accepted,1);
});

test("X10、H1 使用清单执行器核对同一输入的本机收尾与原结果",async()=>{
  const {makeServiceRecipe}=await load("programs");
  const f=fixture();
  f.state.weak="finish";
  f.state.offer={prepare:[["trim","compact","unique"]],finish:["sort","number"]};
  const list=makeServiceRecipe({kind:"create",rules:["trim","compact","unique","sort","number"],
    text:" b  2 \na 12\nb 2"});
  Object.assign(f.recipe,list);
  const first=await f.run();
  assert.equal(first.value.result.output,"1. a 12\n2. b 2");
  await f.round();
  const before=await f.run();
  assert.equal(before.allocation.candidateId,first.allocation.candidateId);
  assert.equal(await f.review(),true);
  const promoted=await f.run();
  assert.deepEqual(promoted.value,first.value);
  assert.equal(promoted.allocation.calls,0);
  assert.deepEqual(promoted.allocation.steps.map(s=>[s.mode,s.passed]),[["model",2],["tool",0]]);
  assert.match(promoted.allocation.reason,/两轮.*本机工具/);
  assert.equal(f.state.calls,2);
});

test("X13 未通过完整云端测验时，本机步骤不能代替授权或触发提案",async()=>{
  const f=fixture();
  f.endpoint.source="cloud";
  f.state.weak="finish";
  f.recipe.capability={revision:"z1",steps:[{stage:"finish",value:"z"}]};
  f.endpoint.authorize=async()=>false;
  assert.equal((await f.run()).value,"tool");
  assert.equal(f.state.calls,0);
  f.endpoint.authorize=async()=>true;
  assert.equal((await f.run()).value,"tool");
  assert.equal(await f.review(),false);
  assert.equal(f.state.calls,1);
});

test("TP3 调度器被 32 个高优先级任务占满时，预热不能报告已排队",async t=>{
  const {ServiceScheduler}=await load("../cycle/scheduler");
  const scheduler=new ServiceScheduler({now:()=>0,idle:()=>()=>{},after:()=>()=>{}});
  const a=new Allocator(scheduler),f=fixture();
  t.after(()=>{a.reset();scheduler.reset()});
  f.endpoint.source="builtin";
  for(let i=0;i<32;i++)assert.equal(scheduler.defer("p2-"+i,2,()=>{}),true);
  const run=()=>a.run("create",suites.create,f.recipe,f.context);
  const first=await run();
  assert.equal(first.value,"tool");
  assert.doesNotMatch(first.allocation.reason,/已排队/);
  assert.match(first.allocation.reason,/未安排/);
  assert.equal((await a.reports(f.context))[0].allocation.reason,first.allocation.reason);
  scheduler.cancel("p2-0");
  assert.match((await run()).allocation.reason,/已排队/);
  assert.equal(f.state.calls,0);
});

test("TP4 复评拒绝入队后保持到期状态，下一次使用重试，拒绝不算胜出",async()=>{
  const f=fixture();
  let attempts=0,job;
  const a=new Allocator({
    cancel(){job=undefined},
    defer(key,priority,work){
      assert.equal(key,"compete:create");
      assert.equal(priority,4);
      attempts++;
      if(attempts===1)return false;
      job=work;
      return true;
    }
  });
  const run=()=>a.run("create",suites.create,f.recipe,f.context);
  const first=await run();
  f.state.quality.a=98;
  await run();
  await run();
  assert.match((await run()).allocation.reason,/未安排后台复评/);
  assert.equal(attempts,1);
  await run();
  assert.equal(attempts,2);
  await job(new AbortController().signal);
  assert.equal((await run()).allocation.candidateId,first.allocation.candidateId);
  await job(new AbortController().signal);
  assert.equal((await run()).value,"a");
  assert.equal(f.state.calls,2);
});


test("V1、V2、V6 报告识别换模、换来源、离线或零预算后，工作模块不再读取旧测验标签",async()=>{
  const {benchmarkFor}=await load("../platform/admission");
  const design={steps:[{op:"local.trim"}]};
  for(const change of ["identity","source","missing","budget"]){
    const f=fixture();
    f.state.weak="finish";
    await f.run();
    const label=()=>benchmarkFor(design,kind=>f.allocator.benchmark(kind));
    assert.equal(label(),"rejected");
    const calls=f.state.calls;
    if(change==="identity")f.endpoint.identity="model-b";
    if(change==="source")f.endpoint.source="cloud";
    if(change==="missing")f.context.host.assess=async()=>undefined;
    if(change==="budget")f.endpoint.budget=0;
    assert.deepEqual(await f.allocator.reports(f.context),[],change);
    assert.equal(label(),undefined,change);
    assert.equal(f.state.calls,calls,"查看能力报告不得推理");
  }
});

test("V6 主动探测失效时撤销旧标签，恢复同一通道后仍尊重用户的撤回",async()=>{
  for(const cause of ["budget","missing","offline","current"]){
    const f=fixture();
    f.state.weak="finish";
    const first=await f.run();
    assert.equal(first.value,"a");
    assert.equal(f.allocator.benchmark("create"),"rejected");
    assert.equal(f.allocator.discard("create",first.allocation.candidateId),true);
    assert.equal((await f.run()).value,"tool");
    const calls=f.state.calls;
    if(cause==="budget")f.endpoint.budget=0;
    if(cause==="missing")delete f.context.host.assess;
    if(cause==="offline")f.context.host.assess=async()=>undefined;
    if(cause==="current")f.endpoint.current=async()=>false;
    assert.equal((await f.run()).value,"tool");
    assert.equal(f.allocator.benchmark("create"),undefined,cause);
    assert.equal(f.state.calls,calls);
    f.endpoint.budget=2;
    f.endpoint.current=async()=>true;
    f.context.host.assess=async()=>f.endpoint;
    assert.equal((await f.run()).value,"tool","恢复同一通道不能复活已撤回的参数");
    assert.equal(f.allocator.benchmark("create"),"rejected");
    f.state.offer={prepare:"x"};
    f.state.quality.x=90;
    assert.equal((await f.run()).value,"x","不同的合格方案仍可参选");
  }
});

test("X17、V6 复评确认通道失效后撤销机会标签，恢复通道仍须两次有效对照",async()=>{
  const f=fixture();
  await f.run();
  f.state.quality.a=98;
  await f.round();
  assert.equal(f.allocator.benchmark("create"),"opportunity");
  await f.run();
  f.endpoint.current=async()=>false;
  assert.equal(await f.review(),true);
  assert.equal(f.allocator.benchmark("create"),undefined);
  f.endpoint.current=async()=>true;
  assert.equal((await f.run()).value,"ab");
  assert.equal(await f.review(),true);
  assert.equal((await f.run()).value,"ab");
  assert.equal(await f.review(),true);
  assert.equal((await f.run()).value,"a");
  assert.equal(f.state.calls,2);
});

test("V6 被动报告的迟到回复不能清除较新请求已确认的标签",async()=>{
  const f=fixture();
  f.state.weak="finish";
  await f.run();
  const delayed=Promise.withResolvers();
  const old=f.allocator.reports({...f.context,host:{...f.context.host,assess:()=>delayed.promise}});
  await f.run();
  delayed.resolve({...f.endpoint,identity:"old"});
  assert.deepEqual(await old,[]);
  assert.equal(f.allocator.benchmark("create"),"rejected");
  assert.equal(f.state.calls,2);
});

