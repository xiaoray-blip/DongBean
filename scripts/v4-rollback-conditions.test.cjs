"use strict";
// Real allocator, agent and service journal. All samples and route replies
// are synthetic. No desktop process, provider, user profile or model files.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const experience=require("../electron/serviceExperience.cjs");
const code=require("esbuild").buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
    'export {createServiceAgent} from "../serviceAgent";',
    'export {Allocator} from "./adaptive/allocator";',
    'export {makeServiceRecipe} from "./adaptive/programs";',
    'export {suites} from "./adaptive/assessment";'
  ].join("\n")},bundle:true,write:false,format:"cjs",platform:"node",external:["*?worker&inline"]
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","exports","require",code)(mod,mod.exports,require);
const {createServiceAgent,Allocator,makeServiceRecipe,suites}=mod.exports;
const rules=["trim","compact","unique","sort","number"];
const originalProgram={prepare:[["trim","compact"],["unique"]],finish:["sort","number"]};

function channel(program){
  const calls=[];
  const route={identity:"edition-a",source:"local",budget:2,current:async()=>true,
    ask:async(_,message)=>{
      const query=JSON.parse(message);
      calls.push(query);
      return JSON.stringify(query.phase==="program"?program():Object.fromEntries(
        ["prepare","finish"].map(k=>[k,[suites.create[k].easy[1],suites.create[k].hard[1]]])));
    }};
  const host={id:randomUUID,assess:async()=>route,blocked:()=>false,guard(){},sensitive:()=>false,
    read:async()=>({}),foreground:()=>true};
  return {calls,route,host};
}

test("X15、X16 同一组清单样例的工作量为 108、69、37，三次实际交付输出一致",()=>{
  const task=makeServiceRecipe({kind:"create",rules,text:" b  2\n a 1\nb 2"});
  assert.equal(task.key,"create-v2-31");
  const combined={prepare:[["trim","compact","unique"]],finish:["sort","number"]};
  for(const [program,work] of [[{},108],[originalProgram,69],[combined,37]]){
    assert.deepEqual(task.benchmark(program),{checks:3,quality:100,work});
    const result=task.execute(program);
    assert.equal(result.verified,true);
    assert.equal(result.result.output,"1. a 1\n2. b 2");
  }
});

test("X25 → X27 清单负反馈期间仅交工具，解除后先复验已交付的历史方案，再处理新输入",async t=>{
  t.mock.timers.enable({apis:["Date"],now:new Date(2025,0,3,23,59,58).getTime()});
  const {host,calls}=channel(()=>originalProgram);
  const journal=experience.create(),profile={signals:{rows:[]}};
  host.feedback=async req=>{
    experience.validate(req);
    const changed=req.action==="experience"&&journal.update(profile,req,Date.now(),20);
    return {...experience.suggested(profile,true,Date.now(),[]),changed};
  };
  const agent=createServiceAgent();
  t.after(()=>agent.reset());
  const run=(text=" x12\nx3\nx3")=>agent.handle({action:"execute",kind:"create",text,rules},host);
  const vote=(delivery,event)=>agent.handle({action:"outcome",kind:"create",event,session:delivery.session},host);
  async function review(){
    for(let i=0;i<200&&!agent.canStartBackground();i++)await delay(10);
    assert.ok(agent.canStartBackground());
  }
  const initial=await run();
  assert.equal(initial.allocation.mode,"model");
  assert.equal(initial.allocation.valueEvidence.workBenefit.toFixed(2),"3.61");
  for(let i=0;i<3;i++)await run();
  await review();
  const leading=await run();
  assert.equal(leading.allocation.review.result,"leading");
  assert.equal(leading.allocation.review.prepared,1);
  assert.equal(leading.allocation.candidateId,initial.allocation.candidateId);
  await review();
  const upgrade=await run();
  assert.equal(upgrade.allocation.mode,"hybrid");
  assert.equal(upgrade.allocation.valueEvidence.workBenefit.toFixed(2),"6.57");
  assert.equal(upgrade.allocation.review.result,"prepared");
  assert.equal(upgrade.allocation.review.prepared,2);
  assert.equal(upgrade.allocation.precomputed,"P4");
  assert.equal((await vote(upgrade,"failed")).recorded,true);
  const paused=await run();
  assert.equal(paused.allocation.mode,"tool");
  assert.equal(paused.allocation.precomputed,undefined);
  assert.equal((await vote(paused,"success")).recorded,false);
  // The real journal ignores positive evidence on the day of the rejection.
  // A new successful tool receipt just after midnight may lift that veto.
  t.mock.timers.tick(3000);
  const fresh=await run();
  assert.equal(fresh.allocation.mode,"tool");
  assert.equal((await vote(fresh,"success")).recorded,true);
  const restored=await run(" b  2\n a 1\nb 2");
  assert.equal(restored.result.output,"1. a 1\n2. b 2");
  assert.equal(restored.verified,true);
  assert.equal(restored.allocation.mode,"model");
  assert.equal(restored.allocation.valueEvidence.workBenefit.toFixed(2),"3.61");
  assert.equal(restored.allocation.calls,0);
  assert.equal(restored.allocation.precomputed,undefined);
  assert.match(restored.allocation.reason,/恢复/);
  assert.ok(restored.allocation.candidateId);
  assert.notEqual(restored.allocation.candidateId,initial.allocation.candidateId);
  assert.notEqual(restored.allocation.candidateId,upgrade.allocation.candidateId);
  assert.equal((await vote(upgrade,"failed")).recorded,false);
  assert.deepEqual(calls.map(c=>c.phase),["assessment","program"]);
});

// One public goal has a delivered predecessor (ab), an upgraded native
// combination (az), and untried alternatives. New assessments may propose xy.
async function pending(t){
  const state={program:{prepare:"a",finish:"b"},invalid:new Set(),fault:new Set(),
    quality:{ab:78,a:64,b:62,az:92,xy:89,x:74,y:73},actual:[]};
  const channelState=channel(()=>state.program);
  const {host}=channelState;
  const jobs=new Map();
  const allocator=new Allocator({
    defer(key,priority,work){jobs.set(key,{priority,work});return true},
    cancel(key){jobs.delete(key)}
  });
  t.after(()=>allocator.reset());
  const context={host,restricted:host.blocked,guard:host.guard};
  const name=p=>(p.prepare??"")+(p.finish??"")||"tool";
  const task={key:"main",instructions:"public goal",
    trial(p){if(state.invalid.has(name(p)))throw Error("invalid");return 3},
    benchmark:p=>({checks:3,quality:state.quality[name(p)]??60,work:10}),
    execute(p){
      state.actual.push(name(p));
      if(state.fault.has(name(p)))throw Error("execution failed");
      return name(p);
    }};
  const run=(recipe=task,extra={})=>allocator.run("create",suites.create,recipe,{...context,...extra});
  async function turn(){
    const job=jobs.get("compete:create");
    assert.equal(job?.priority,4);
    jobs.delete("compete:create");
    await job.work(new AbortController().signal);
  }
  const original=await run();
  assert.equal(original.value,"ab");
  task.capability={revision:"local-1",steps:[{stage:"finish",value:"z"}]};
  for(let i=0;i<2;i++){
    assert.equal((await run()).value,"ab");
    await turn();
  }
  const upgraded=await run();
  assert.equal(upgraded.value,"az");
  const receipt=randomUUID();
  assert.ok(allocator.issued("create",receipt,upgraded.allocation)>0);
  assert.equal(allocator.outcome("create",receipt,"failed"),true);
  assert.equal((await run(task,{negative:true})).value,"tool");
  assert.equal(jobs.size,0);
  state.program={prepare:"x",finish:"y"};
  state.actual.length=0;
  return {...channelState,state,allocator,context,task,run,turn,receipt};
}

test("X7、V7 另一规则触发通道复测，待回退的历史方案也须按新测验独立提案",async t=>{
  const f=await pending(t);
  const other={...f.task,key:"other"};
  const first=await f.run(other);
  assert.equal(first.value,"xy");
  assert.equal(f.allocator.discard("create",first.allocation.candidateId),true);
  f.state.program={prepare:"a",finish:"b"};
  assert.equal((await f.run(other)).allocation.calls,2);
  f.state.program={prepare:"x",finish:"y"};
  const next=await f.run();
  assert.equal(next.value,"xy");
  assert.equal(next.allocation.calls,1);
  assert.equal(next.allocation.reused,false);
  assert.deepEqual(next.allocation.steps[0].observed,{accepted:0,rejected:0});
});

test("X7、V4 换目标后独立评测相同参数，保留用户对本通道和规则的明确撤回",async t=>{
  const f=await pending(t);
  f.task.instructions="second public goal";
  f.state.program={prepare:"a",finish:"z"};
  const revised=await f.run();
  assert.equal(revised.value,"az");
  assert.equal(revised.allocation.calls,1);
  assert.equal(revised.allocation.reused,false);
  assert.deepEqual(revised.allocation.steps[0].observed,{accepted:0,rejected:0});
  assert.equal(f.calls.at(-1).instructions,f.task.instructions);
  assert.equal(f.allocator.discard("create",revised.allocation.candidateId),true);
  f.task.instructions="third public goal";
  const withdrawn=await f.run();
  assert.equal(withdrawn.value,"tool");
  assert.equal(f.calls.at(-1).instructions,f.task.instructions);
  assert.deepEqual(f.state.actual,["az","tool"]);
});

test("V6、X27 撤回后遇到分类负反馈仍保留重新测验要求，历史回执不可再投票",async t=>{
  const f=await pending(t);
  f.state.quality.a=97;
  const restored=await f.run();
  assert.equal(restored.value,"ab");
  assert.equal(restored.allocation.calls,0);
  assert.equal(f.allocator.outcome("create",f.receipt,"keep"),undefined);
  assert.equal(f.allocator.discard("create",restored.allocation.candidateId),true);
  assert.equal((await f.run(f.task,{negative:true})).value,"tool");
  const next=await f.run();
  assert.equal(next.value,"xy");
  assert.equal(next.allocation.calls,2);
  assert.deepEqual(f.calls.map(c=>c.phase),["assessment","program","assessment","program"]);
});

test("X27、H1 历史样例失配、步骤缩减或真实执行失败时核验备选，无合格项交工具",async t=>{
  for(const cause of ["trial","mask","execution","none"]){
    const f=await pending(t);
    if(cause==="trial")f.state.invalid.add("ab");
    if(cause==="mask")f.task.candidateStages=["prepare"];
    if(cause==="execution")f.state.fault.add("ab");
    if(cause==="none")f.state.invalid=new Set(["ab","a","b"]);
    const result=await f.run();
    assert.equal(result.value,cause==="none"?"tool":"a",cause);
    assert.equal(result.allocation.calls,0);
    assert.deepEqual(f.state.actual,cause==="execution"?["ab","a"]:[result.value]);
    if(cause==="execution")assert.equal(result.allocation.execution.candidateFailures,1);
    if(cause==="none"){
      assert.equal(result.allocation.candidateId,undefined);
      const next=await f.run();
      assert.equal(next.value,"xy");
      assert.equal(next.allocation.calls,1);
    }
  }
});

test("V1、V2、V6 换版、撤权、过期、遗忘与重置都不能把待恢复的方案变成首选",async t=>{
  t.mock.timers.enable({apis:["Date"],now:10000});
  for(const cause of ["edition","revoked","expired","forgotten","reset"]){
    const f=await pending(t);
    if(cause==="edition")f.route.identity="edition-b";
    if(cause==="revoked"){
      f.route.budget=0;
      assert.equal((await f.run()).value,"tool");
      assert.equal(f.calls.length,2);
      f.route.budget=2;
    }
    if(cause==="expired")t.mock.timers.tick(300001);
    if(cause==="forgotten")f.allocator.outcome("create",undefined,"forget");
    if(cause==="reset")f.allocator.reset();
    const next=await f.run();
    assert.equal(next.value,"xy",cause);
    assert.equal(next.allocation.calls,2,cause);
    assert.equal(next.allocation.reused,false);
    assert.equal(next.allocation.precomputed,undefined);
    assert.ok(!f.state.actual.includes("ab")&&!f.state.actual.includes("az"));
    assert.equal(f.allocator.outcome("create",f.receipt,"failed"),undefined);
  }
});

test("X27 → X6 已回退的任务允许换版模型再次挑战，连续两轮胜出后才重装",async t=>{
  const f=await pending(t);
  assert.equal((await f.run()).value,"ab");
  f.route.identity="edition-b";
  f.state.program={prepare:"a",finish:"z"};
  const renewed=await f.run();
  assert.equal(renewed.value,"ab");
  assert.equal(renewed.allocation.calls,2);
  await f.turn();
  const report=async()=>(await f.allocator.reports(f.context))[0].allocation;
  assert.equal((await report()).review.result,"leading");
  assert.equal((await f.run()).value,"ab");
  await f.turn();
  assert.equal((await report()).review.result,"prepared");
  const upgraded=await f.run();
  assert.equal(upgraded.value,"az");
  assert.equal(upgraded.allocation.mode,"model");
  assert.equal(upgraded.allocation.calls,0);
  assert.deepEqual(upgraded.allocation.steps[0].observed,{accepted:0,rejected:0});
  assert.deepEqual(f.state.actual,["ab","ab","ab","az"]);
  assert.equal(f.calls.length,4);
});

test("X27 → X6 同通道成功恢复后立刻排空闲对照，退化组合不得靠重组复活",async t=>{
  const f=await pending(t);
  f.state.quality.az=99;
  f.state.quality.a=97;
  assert.equal((await f.run()).value,"ab");
  await f.turn();
  const report=async()=>(await f.allocator.reports(f.context))[0].allocation;
  assert.equal((await report()).review.result,"leading");
  assert.equal((await f.run()).value,"ab");
  await f.turn();
  assert.equal((await report()).review.result,"prepared");
  const selected=await f.run();
  assert.equal(selected.value,"a");
  assert.equal(selected.allocation.mode,"hybrid");
  assert.equal(selected.allocation.calls,0);
  assert.deepEqual(f.state.actual,["ab","ab","a"]);
  assert.equal(f.calls.length,2);
});
