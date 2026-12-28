"use strict";
// Offline synthetic routes, public rules and a manually drained P4 queue.
// All calls use the source under test. No desktop build or provider is needed.
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {build}=require("./engine-build.cjs");
async function load(name){
  const mod={exports:{}};
  new Function("module","require",await build(path.resolve(__dirname,"../src/lib/service/adaptive",name+".ts")))(mod,require);
  return mod.exports;
}
let Allocator,suites,makeServiceRecipe;
before(async()=>{
  [{Allocator},{suites},{makeServiceRecipe}]=await Promise.all(["allocator","assessment","programs"].map(load));
});

function fixture(source="local"){
  const jobs=new Map();
  const allocator=new Allocator({
    defer(key,priority,work){jobs.set(key,{priority,work})},
    cancel(key){jobs.delete(key)}
  });
  const sample={program:{prepare:"a",finish:"b"},quality:{ab:78,xy:92,a:64,b:62,x:69,y:68,ay:74,xb:71},
    asks:[],approvals:0,allow:true,live:true,actual:[],blocked:false,invalid:new Set()};
  const endpoint={identity:"one",source,budget:2,current:async()=>sample.live,
    authorize:async()=>{sample.approvals++;return sample.allow},
    ask:async(_,raw)=>{
      const request=JSON.parse(raw);
      sample.asks.push(request);
      if(request.phase==="program")return JSON.stringify(sample.program);
      const suite=suites.create;
      return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>
        [k,k===sample.weak?[]:[suite[k].easy[1],suite[k].hard[1]]])));
    }};
  const code=p=>(p.prepare??"")+(p.finish??"");
  const recipe={key:"private-rule",instructions:"fixed-public-goal",
    trial(p){if(sample.invalid.has(code(p)))throw Error("invalid");return 5},
    benchmark:p=>({checks:4,quality:sample.quality[code(p)]??60,work:10}),
    execute(p){sample.actual.push(code(p));return code(p)||"tool"}};
  const ctx={host:{blocked:()=>sample.blocked,assess:async()=>endpoint},restricted:()=>sample.blocked,guard(){}};
  const run=(task=recipe,extra={})=>allocator.run("create",suites.create,task,{...ctx,...extra});
  const again=async(n=3,task=recipe)=>{
    let result;
    for(let i=0;i<n;i++)result=await run(task);
    return result;
  };
  const take=(priority=4)=>{
    const key=(priority===4?"compete:":"warm:")+"create";
    const task=jobs.get(key);
    assert.equal(task?.priority,priority,key);
    jobs.delete(key);
    return (controller=new AbortController())=>task.work(controller.signal);
  };
  const vote=(result,id,event)=>{
    allocator.issued("create",id,result.allocation);
    allocator.outcome("create",id,event);
  };
  return {sample,allocator,endpoint,recipe,ctx,run,again,take,vote,jobs};
}

test("换模型从公开目标重新提案，新旧同场核验、两次胜出再升级，版间不转借成功记录",async()=>{
  const {sample,allocator,endpoint,run,again,take,vote}=fixture("cloud");
  const old=await run();
  vote(old,"old","keep");
  endpoint.identity="two";
  sample.program={prepare:"x",finish:"y"};
  const current=await run();
  assert.equal(current.value,"ab");
  assert.notEqual(current.allocation.candidateId,old.allocation.candidateId);
  assert.equal(current.allocation.reused,false);
  assert.equal(current.allocation.calls,2);
  assert.deepEqual(current.allocation.steps[0].observed,{accepted:0,rejected:0});
  assert.deepEqual(sample.asks[1],sample.asks[3]);
  assert.doesNotMatch(JSON.stringify(sample.asks),/private-rule|candidateId|votes|observed/);
  allocator.outcome("create","old","failed");
  await take()();
  assert.equal((await again()).value,"ab");
  await take()();
  const better=await run();
  assert.equal(better.value,"xy");
  assert.match(better.allocation.reason,/两轮/);
  assert.equal(sample.approvals,2);
  assert.equal(sample.asks.length,4);
  assert.deepEqual(sample.actual,["ab","ab","ab","ab","ab","xy"]);
  vote(better,"new","failed");
  sample.quality.x=97;
  const restored=await run();
  assert.equal(restored.value,"ab","a delivered predecessor beats an untried fallback");
  assert.match(restored.allocation.reason,/恢复/);
  assert.notEqual(restored.allocation.candidateId,current.allocation.candidateId);
  assert.equal(sample.asks.length,4);
});

test("新通道授权、评测、提案或旧方案核验失败时，历史不能绕过当前准入",async()=>{
  for(const change of ["denied","weak","invalid","old","source","rule"]){
    const {run,endpoint,sample,recipe}=fixture("cloud");
    assert.equal((await run()).value,"ab");
    endpoint.identity="changed";
    sample.program={prepare:"x",finish:"y"};
    if(change==="denied")sample.allow=false;
    if(change==="weak")sample.weak="finish";
    if(change==="invalid")sample.program={prepare:"unknown"};
    if(change==="old")sample.invalid.add("ab");
    if(change==="source")endpoint.source="local";
    const next=await run(change==="rule"?{...recipe,key:"different"}:recipe);
    const direct=["old","source","rule"].includes(change);
    assert.equal(next.value,direct?"xy":"tool",change);
    assert.equal(next.allocation.calls,change==="denied"?0:change==="weak"?1:2);
    assert.equal(sample.actual.filter(x=>x==="ab").length,1);
  }
});

test("缓存到期重新提案，候选优势不稳定时保持原方案",async t=>{
  t.mock.timers.enable({apis:["Date"],now:5000});
  const {run,again,sample,take}=fixture();
  await run();
  t.mock.timers.tick(300001);
  sample.program={prepare:"x",finish:"y"};
  assert.equal((await run()).value,"ab");
  await take()();
  await again();
  sample.quality.xy=78.1;
  await take()();
  sample.quality.xy=99;
  assert.equal((await run()).value,"ab");
  assert.equal(sample.asks.length,4);
});

test("本机能力变更触发工具协同，撤销步骤后立即退回有效的模型方案",async()=>{
  const {run,again,recipe,sample,take,jobs}=fixture();
  const first=await run();
  sample.quality.az=99;
  recipe.capability={revision:"native-1",steps:[{stage:"finish",value:"z"}]};
  assert.equal((await run()).allocation.candidateId,first.allocation.candidateId);
  await take()();
  assert.equal((await again()).value,"ab");
  await take()();
  const upgraded=await run();
  assert.equal(upgraded.value,"az");
  assert.equal(upgraded.allocation.mode,"hybrid");
  assert.deepEqual(upgraded.allocation.steps.map(s=>s.mode),["model","tool"]);
  assert.match(upgraded.allocation.reason,/本机工具/);
  recipe.capability={revision:"native-2",steps:[]};
  assert.equal((await run()).value,"ab");
  assert.equal(sample.asks.length,2);
  assert.equal(sample.actual.filter(x=>x==="az").length,1);
  assert.equal(jobs.size,0);
});

test("改变能力版本、限制步骤、撤权或验证失败都会否决已准备的本机步骤",async()=>{
  for(const change of ["revision","step","disabled","withdraw","invalid"]){
    const {run,recipe,again,take,sample}=fixture();
    sample.quality.az=96;
    recipe.capability={revision:"initial",steps:[{stage:"finish",value:"z"}]};
    assert.equal((await run()).value,"ab");
    for(let i=0;i<2;i++){await again();await take()()}
    if(change==="revision")recipe.capability.revision="different";
    if(change==="step")recipe.capability.steps=[];
    if(change==="disabled")recipe.candidateStages=["prepare"];
    if(change==="withdraw")sample.blocked=true;
    if(change==="invalid")sample.invalid.add("az");
    assert.equal((await run()).value,change==="disabled"?"a":change==="withdraw"?"tool":"ab",change);
    assert.equal(sample.actual.includes("az"),false);
  }
});

test("单一方案退化后允许独立重选，退化的组合不能因重新生成被自动复活",async()=>{
  const {run,recipe,sample,vote}=fixture();
  recipe.candidateStages=["prepare"];
  const old=await run();
  assert.equal(old.value,"a");
  vote(old,"one","failed");
  assert.equal((await run()).value,"tool");
  sample.program={prepare:"x"};
  const next=await run();
  assert.equal(next.value,"x");
  assert.match(next.allocation.reason,/重新生成/);
  assert.deepEqual(next.allocation.steps[0].observed,{accepted:0,rejected:0});
  assert.equal(sample.actual.filter(x=>x==="a").length,1);
});

test("撤回只约束原通道和原规则，换回原模型仍然生效",async()=>{
  const {run,allocator,endpoint,recipe}=fixture();
  const first=await run();
  assert.ok(allocator.discard("create",first.allocation.candidateId));
  endpoint.identity="two";
  assert.equal((await run()).value,"ab");
  endpoint.identity="one";
  assert.equal((await run()).value,"tool");
  assert.equal((await run({...recipe,key:"other"})).value,"ab");
  allocator.reset();
  assert.equal((await run()).value,"ab");
});

test("内置模型换版必须先重新预热，抢占后的迟到结果不能安装旧版本",async()=>{
  const {run,take,sample,endpoint,allocator,ctx}=fixture("builtin");
  assert.equal((await run()).value,"tool");
  await take(3)();
  assert.equal((await run()).value,"ab");
  endpoint.identity="two";
  sample.program={prepare:"x",finish:"y"};
  assert.equal((await run()).value,"tool");
  const old=take(3);
  allocator.supersede("create");
  await old();
  assert.equal(sample.asks.length,2);
  assert.equal((await run()).value,"tool");
  await take(3)();
  assert.equal((await run()).value,"ab");
  assert.equal(sample.asks.length,4);
  assert.equal((await allocator.reports(ctx))[0].allocation.reused,true);
});

test("真实清单用本机单遍清理和模型编号生成新组合，输出保持精确一致",async()=>{
  const {sample,run,take,again}=fixture();
  const req={kind:"create",rules:["trim","compact","unique","sort","number"],text:" b  2 \na 12\nb 2"};
  sample.program={prepare:[["trim","compact"],["unique"]],finish:["sort","number"]};
  const recipe=makeServiceRecipe(req);
  const original=await run(recipe);
  assert.equal(original.value.result.output,"1. a 12\n2. b 2");
  for(let round=0;round<2;round++){
    await again(3,recipe);
    await take()();
  }
  const improved=await run(recipe);
  assert.deepEqual(improved.value,original.value);
  assert.equal(improved.allocation.mode,"hybrid");
  assert.deepEqual(improved.allocation.steps.map(s=>s.mode),["tool","model"]);
  assert.equal(sample.asks.length,2);
});

test("长期好评的额外权重有上限，可靠的新能力仍可在比较中胜出",async()=>{
  const {run,again,recipe,sample,take,vote}=fixture();
  for(let i=0;i<12;i++)vote(await run(),"ok-"+i,"keep");
  sample.quality.az=84;
  recipe.capability={revision:"current",steps:[{stage:"finish",value:"z"}]};
  await run();
  await take()();
  await again();
  await take()();
  const better=await run();
  assert.equal(better.value,"az");
  assert.equal(better.allocation.steps[0].observed.accepted,0);
  assert.equal(sample.asks.length,2);
});

test("同一通道一个规则触发能力复测，其他规则使用新成绩独立重建",async()=>{
  const {run,recipe,allocator,sample}=fixture();
  const second={...recipe,key:"second"};
  const first=await run();
  const last=await run(second);
  assert.equal(last.allocation.calls,1);
  assert.ok(allocator.discard("create",last.allocation.candidateId));
  sample.program={prepare:"x",finish:"y"};
  assert.equal((await run(second)).allocation.calls,2);
  const renewed=await run();
  assert.equal(renewed.value,"ab");
  assert.equal(renewed.allocation.calls,1);
  assert.notEqual(renewed.allocation.candidateId,first.allocation.candidateId);
  assert.equal(sample.asks.length,6);
});

test("当前规则只要求一步时，另一项测验缺失不会阻断已达标步骤",async()=>{
  const {run,recipe,sample}=fixture("cloud");
  recipe.activeStages=["prepare"];
  sample.weak="finish";
  const result=await run();
  assert.equal(result.value,"a");
  assert.equal(result.allocation.calls,2);
});
