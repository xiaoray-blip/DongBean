"use strict";
// Offline engine tests. The provider supplies only public, synthetic programs.
// Drain P4 explicitly so the tests exercise cancellation without wall-clock races.
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {build}=require("./engine-build.cjs");
async function load(name){
  const mod={exports:{}};
  const source=await build(path.resolve(__dirname,"../src/lib/service/adaptive",name+".ts"));
  new Function("module","require",source)(mod,require);
  return mod.exports;
}
let Allocator,suites,services,board,plan,resources;
before(async()=>{
  [{Allocator},{suites},services,board,plan,resources]=await Promise.all(
    ["allocator","assessment","programs","geometry","plan","resources"].map(load));
});

function harness(source="local",scheduler){
  const jobs=new Map();
  const allocator=new Allocator(scheduler??{
    defer(key,priority,work){
      assert.equal(priority,4);
      jobs.set(key,work);
    },
    cancel(key){jobs.delete(key)}
  });
  const state={allow:true,blocked:false,approvals:0,calls:0,executions:0,checks:0,
    scores:{both:85,prepare:75,finish:65,tool:60},program:{prepare:"a",finish:"b"}};
  const mode=p=>p.prepare?p.finish?"both":"prepare":p.finish?"finish":"tool";
  const recipe={key:"synthetic-v1",instructions:"public",
    trial(p){
      if(mode(p)===state.invalid)throw Error("invalid combination");
      return 3;
    },
    benchmark(p){
      state.checks++;
      return {checks:3,quality:state.scores[mode(p)],work:12};
    },
    execute(p){
      state.executions++;
      if(mode(p)===state.fails)throw Error("actual execution failed");
      return mode(p);
    }};
  const endpoint={identity:"revision-a",source,budget:2,
    authorize:async()=>{state.approvals++;return state.allow},
    current:async()=>state.allow,
    ask:async(_,input)=>{
      const msg=JSON.parse(input);
      assert.doesNotMatch(input,/synthetic-v1|private material/);
      state.calls++;
      if(msg.phase==="program")return JSON.stringify(state.program);
      const suite=state.suite??suites.create;
      return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>[k,[suite[k].easy[1],suite[k].hard[1]]])));
    }};
  const host={assess:async()=>endpoint,blocked:()=>state.blocked};
  const context={host,guard(){},restricted:()=>state.blocked};
  const run=(ctx={},task=recipe)=>allocator.run("create",suites.create,task,{...context,...ctx});
  const take=(key="compete:create")=>{
    const job=jobs.get(key);
    assert.ok(job,"expected queued review");
    jobs.delete(key);
    return (signal=new AbortController().signal)=>job(signal);
  };
  const repeat=async(n=3,ctx={})=>{
    let result;
    for(let i=0;i<n;i++)result=await run(ctx);
    return result;
  };
  return {allocator,state,jobs,endpoint,context,recipe,run,take,repeat};
}

test("前台复用不等待 P4，不执行任务材料，不追加云端确认或推理",async()=>{
  const {state,run,repeat,take,jobs,allocator,context}=harness("cloud");
  const old=await run();
  state.scores.prepare=99;
  assert.equal((await repeat()).value,"both");
  const count=state.checks;
  await take()();
  assert.ok(state.checks>count);
  assert.equal(allocator.benchmark("create"),"opportunity");
  assert.equal(state.executions,4);
  assert.equal((await allocator.reports(context))[0].allocation.candidateId,old.allocation.candidateId);
  assert.equal((await repeat()).value,"both","one win must not change the incumbent");
  await take()();
  const changed=await run();
  assert.equal(changed.value,"prepare");
  assert.notEqual(changed.allocation.candidateId,old.allocation.candidateId);
  assert.match(changed.allocation.reason,/两轮/);
  assert.equal(changed.allocation.calls,0);
  assert.equal(old.allocation.mode,"model");
  assert.equal(state.calls,2);
  assert.equal(state.approvals,1);
  assert.equal(jobs.size,0);
});

test("按活跃时间及偏好变化重评，平局和不稳定优势保留原方案",async t=>{
  t.mock.timers.enable({apis:["Date"],now:5000});
  const {state,run,take,jobs}=harness();
  const before=await run();
  t.mock.timers.tick(60_001);
  await run();
  state.scores.prepare=85.1;
  await take()();
  assert.equal(jobs.size,0);
  await run({preferReuse:true});
  state.scores.prepare=99;
  await take()();
  t.mock.timers.tick(60_001);
  await run({preferReuse:true});
  state.scores.prepare=85;
  await take()();
  state.scores.prepare=99;
  assert.equal((await run({preferReuse:true})).allocation.candidateId,before.allocation.candidateId);
  assert.equal(state.calls,2);
});

test("分版本回执不转借反馈，连续退化恢复有效历史，迟到回执不能改写新选择",async()=>{
  const {allocator,state,run,take,repeat,context}=harness();
  const old=await run();
  const vote=(result,id,event)=>{
    allocator.issued("create",id,result.allocation);
    allocator.outcome("create",id,event);
  };
  vote(old,"old","export");
  assert.equal(old.allocation.steps[0].observed.accepted,0,"delivered objects stay immutable");
  state.scores.prepare=100;
  await run();
  await take()();
  await repeat();
  await take()();
  const first=await run();
  assert.equal(first.value,"prepare");
  assert.deepEqual(first.allocation.steps[0].observed,{accepted:0,rejected:0});
  vote(first,"first","keep");
  const next=await run();
  allocator.issued("create","new",next.allocation);
  vote(old,"late","failed");
  allocator.outcome("create","new","export");
  assert.equal((await allocator.reports(context))[0].allocation.steps[0].observed.accepted,2);
  vote(await run(),"failure-1","failed");
  const last=await run();
  assert.equal(last.value,"prepare");
  vote(last,"failure-2","failed");
  const restored=await run();
  assert.equal(restored.value,"both");
  assert.match(restored.allocation.reason,/恢复/);
  assert.deepEqual(restored.allocation.steps[0].observed,{accepted:1,rejected:0});
  assert.notEqual(restored.allocation.candidateId,old.allocation.candidateId);
  assert.equal(state.calls,2);
});

test("最后一次核验仍能否决已准备的升级，执行失败不产生额外推理",async()=>{
  for(const field of ["invalid","fails"]){
    const {state,run,repeat,take}=harness();
    const original=await run();
    state.scores.prepare=99;
    for(let round=0;round<2;round++){
      await repeat();
      await take()();
    }
    state[field]="prepare";
    const safe=await run();
    assert.equal(safe.allocation.candidateId,original.allocation.candidateId);
    assert.equal(safe.value,"both");
    assert.equal(state.calls,2);
  }
});

test("撤回、重置、暂停、撤权、换版本及过期任务不能发布后台结果",async()=>{
  for(const change of ["discard","reset","blocked","abort","route","budget","supersede","access"]){
    const {allocator,state,endpoint,repeat,take,context}=harness();
    const controller=new AbortController();
    let access=true;
    const last=await repeat(4,{reviewAllowed:()=>access});
    const stale=take();
    const before=state.checks;
    if(change==="discard")assert.equal(allocator.discard("create",last.allocation.candidateId),true);
    if(change==="reset")allocator.reset();
    if(change==="blocked")state.blocked=true;
    if(change==="abort")controller.abort();
    if(change==="route")endpoint.identity="revision-b";
    if(change==="budget")endpoint.budget=0;
    if(change==="supersede")allocator.supersede("create");
    if(change==="access")access=false;
    await stale(controller.signal);
    assert.equal(state.checks,before,change);
    if(["discard","reset","blocked","route"].includes(change))assert.deepEqual(await allocator.reports(context),[]);
    assert.equal(state.calls,2);
  }
});

test("过期通道发现结果不会覆盖当前版本，拒绝或无授权时只用工具",async()=>{
  const {state,allocator,context,endpoint,run,jobs}=harness("cloud");
  let finish;
  const pending=run({host:{...context.host,assess:()=>new Promise(ok=>{finish=ok})}});
  const next=await run();
  finish({...endpoint,identity:"superseded"});
  assert.equal((await pending).value,"tool");
  assert.equal((await run()).allocation.candidateId,next.allocation.candidateId);
  assert.equal((await run({negative:true})).value,"tool");
  assert.equal((await run({restricted:()=>true})).value,"tool");
  assert.equal(state.calls,2);
  assert.equal(state.approvals,1);
  allocator.reset();
  state.allow=false;
  assert.equal((await run()).value,"tool");
  assert.equal(state.calls,2);
  assert.equal(jobs.size,0);
});

test("六条真实路径均能调度独立复评，复评不调用 execute 或传递业务数据",async()=>{
  const list={kind:"create",text:" private material\n b 2\nb 2",rules:["trim","compact","unique","sort","number"]};
  const study={kind:"study",text:"月球围绕地球公转。月面存在环形山。\n月球反射太阳光。"};
  const compare={kind:"compare",left:"项目,数值\n甲,7\n乙,4",right:"项目,数值\n甲,7\n丙,3"};
  const pool=new Map(["reference","reference","guide","data","data","example"].map((type,order)=>[
    String(order),{order,bucket:"data/public/"+type,base:7,exact:false,fit:false,
      item:{source:"public",title:"private material",detail:"",reason:""}}
  ]));
  const cases=[
    ["create",suites.create,services.makeServiceRecipe(list),
      {prepare:[["trim","compact","unique"]],finish:["sort","number"]}],
    ["study",suites.study,services.makeServiceRecipe(study),
      {prepare:{unique:"seen",heading:"first"},finish:{prefer:"first",length:3}}],
    ["compare",suites.compare,services.makeServiceRecipe(compare),
      {prepare:{chunk:32},finish:["equal","different","review"]}],
    ["board",suites.board,board.makeBoardRecipe({preset:"tree"}),
      {prepare:{palette:["#FFFFFF","#654321"],heights:[1,1.1]},finish:{scale:1.1,mirror:true,offset:[0]}}],
    ["plan",plan.suite,plan.makePlanRecipe({text:"请研读讲义"}),
      {prepare:{read:["研读","通读","精读"],audit:["比照","核验","对照"],play:["试听","重听","复听"],draw:["勾勒","描绘","绘制"]},
       finish:{read:"study",audit:"compare",play:"media",draw:"board"}}],
    ["resources",resources.suite,resources.makeResourceRecipe(pool,{}),
      {prepare:{read:["guide","reference","practice"],build:["example","tool","guide"],
        audit:["data","example","tool"],play:["media","practice","guide"]},finish:3}]
  ];
  for(const [kind,suite,recipe,program] of cases){
    const {state,allocator,context,take}=harness();
    state.suite=suite;
    state.program=program;
    let count=0;
    const task={...recipe,execute:p=>{count++;return recipe.execute(p)}};
    const run=()=>allocator.run(kind,suite,task,context);
    const first=await run();
    assert.notEqual(first.allocation.mode,"tool",kind);
    for(let i=0;i<3;i++)assert.deepEqual((await run()).value,first.value,kind);
    await take("compete:"+kind)();
    assert.equal(count,4,kind);
    assert.equal(state.calls,2,kind);
    assert.equal((await run()).allocation.candidateId,first.allocation.candidateId,kind);
  }
});

test("同一预算内的两种独立单步提议可被本地重组，重组仍需两次胜出",async()=>{
  const {endpoint,state,run,repeat,take}=harness();
  endpoint.budget=3;
  const ask=endpoint.ask;
  endpoint.ask=async(...args)=>{
    state.program=state.calls===2?{finish:"b"}:{prepare:"a"};
    return ask(...args);
  };
  assert.equal((await run()).value,"prepare");
  for(let round=0;round<2;round++){
    assert.equal((await repeat()).value,"prepare");
    await take()();
  }
  assert.equal((await run()).value,"both");
  assert.equal(state.calls,3);
});

test("迟到的受限请求不能取消新任务，撤回在同一模型评测过期后仍有效",async t=>{
  t.mock.timers.enable({apis:["Date"],now:5000});
  const {allocator,state,take,run,repeat}=harness();
  const current=await repeat(4);
  const late=await run({restricted:()=>true});
  assert.equal(late.value,"tool");
  const before=state.checks;
  await take()();
  assert.ok(state.checks>before);
  assert.equal(allocator.discard("create",current.allocation.candidateId),true);
  t.mock.timers.tick(5*60_000+1);
  assert.equal((await run()).value,"tool");
});

test("探测异常或暂时不可用只回工具，同一模型恢复后仍尊重撤回",async()=>{
  for(const method of ["discard","unkeep"]){
    const {allocator,run,context,state}=harness();
    const selected=await run();
    if(method==="discard")assert.ok(allocator.discard("create",selected.allocation.candidateId));
    else{
      allocator.issued("create","first",selected.allocation);
      allocator.outcome("create","first","unkeep");
    }
    for(const assess of [async()=>{throw Error("offline")},async()=>undefined]){
      const fallback=await run({host:{...context.host,assess}});
      assert.equal(fallback.value,"tool");
      assert.equal(fallback.allocation.calls,0);
      assert.equal(fallback.allocation.source,"none");
    }
    assert.equal((await run()).value,"tool",method);
    state.program={prepare:"replacement",finish:"b"};
    assert.equal((await run()).value,"both","a distinct, verified solution is still eligible");
  }
});

// Hold a deliberately uncooperative provider in one phase. A replacement must
// finish before the old promise resolves, with its own proposal and receipt.
function hold(endpoint,phase){
  const started=Promise.withResolvers(),answer=Promise.withResolvers();
  const ask=endpoint.ask;
  endpoint.ask=async(system,input,signal)=>{
    if(JSON.parse(input).phase!==phase)return ask(system,input,signal);
    endpoint.ask=ask;
    started.resolve(signal);
    return answer.promise;
  };
  return {started:started.promise,finish:answer.resolve};
}

test("显式换代立即中止各阶段，新请求不继承旧评测或方案",{timeout:2000},async()=>{
  for(const source of ["local","cloud"])for(const phase of ["assessment","program"]){
    const {allocator,run,endpoint,context}=harness(source);
    const slow=hold(endpoint,phase);
    const old=run();
    const signal=await slow.started;
    allocator.supersede("create");
    assert.equal(signal.aborted,true,source+" "+phase);
    assert.equal((await old).value,"tool");
    const fresh=await run();
    assert.equal(fresh.value,"both");
    assert.equal(fresh.allocation.calls,phase==="assessment"?2:1);
    slow.finish("{}");
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal((await allocator.reports(context))[0].allocation.candidateId,fresh.allocation.candidateId);
    assert.equal((await run()).allocation.calls,0);
  }
});

test("同规则可移交一次本机公开能力评测，换规则或换通道则中断",{timeout:2000},async()=>{
  for(const change of ["same","rule","route"]){
    const {run,endpoint,recipe,context,state}=harness();
    const slow=hold(endpoint,"assessment");
    const old=run();
    const signal=await slow.started;
    const host=change==="route"?{...context.host,assess:async()=>({...endpoint,identity:"revision-b"})}:context.host;
    const newer=run({host},change==="rule"?{...recipe,key:"other"}:recipe);
    assert.equal((await old).value,"tool");
    if(change==="same"){
      assert.equal(signal.aborted,false);
      slow.finish(JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>
        [k,[suites.create[k].easy[1],suites.create[k].hard[1]]]))));
    }
    assert.equal((await newer).value,"both");
    assert.equal(signal.aborted,change!=="same");
    assert.equal(state.calls,change==="same"?1:2);
    slow.finish("{}");
  }
});

test("P1 占用时内置评测等待，抢占后立即停机，下一次 P3 仍可完成",{timeout:2000},async()=>{
  const {ServiceScheduler}=await load("../cycle/scheduler");
  for(const phase of ["assessment","program"]){
    const idle=new Set();
    const scheduler=new ServiceScheduler({
      now:()=>0,idle(callback){idle.add(callback);return ()=>idle.delete(callback)},after:()=>()=>{}
    });
    const turn=()=>{
      assert.equal(idle.size,1);
      const [next]=idle;
      idle.delete(next);
      next(8);
    };
    const {run,endpoint,state,allocator,context}=harness("builtin",scheduler);
    const slow=hold(endpoint,phase);
    const release=scheduler.enter();
    assert.equal((await run()).value,"tool");
    assert.equal(idle.size,0);
    assert.equal(state.calls,0);
    release();
    turn();
    const signal=await slow.started;
    const resume=scheduler.enter();
    assert.equal(signal.aborted,true);
    assert.equal((await run()).value,"tool");
    assert.equal(idle.size,0);
    resume();
    turn();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(state.calls,2);
    assert.equal((await allocator.reports(context))[0].allocation.steps[0].passed,2);
    assert.equal((await run()).value,"both");
    slow.finish("{}");
    assert.equal((await run()).allocation.calls,0);
    assert.equal(state.calls,2);
  }
});

test("仅传递当前合成评测方向，重置后不沿用旧结论",async()=>{
  const {allocator,run,endpoint}=harness();
  assert.equal(allocator.benchmark("create"),undefined);
  endpoint.ask=async()=>JSON.stringify({prepare:[false,false],finish:[false,false]});
  await run();
  assert.equal(allocator.benchmark("create"),"rejected");
  assert.equal(allocator.benchmark("study"),undefined);
  allocator.reset();
  assert.equal(allocator.benchmark("create"),undefined);
});
