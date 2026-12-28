"use strict";
// Bundled source in memory. The experiment itself receives no provider.
// The integration fixture has a synthetic provider for counting foreground
// calls and confirms that P4 never issues an additional call.
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {build}=require("./engine-build.cjs");
async function load(name){
  const mod={exports:{}};
  const file=path.resolve(__dirname,"../src/lib/service",name+".ts");
  new Function("module","require",await build(file))(mod,require);
  return mod.exports;
}
let lab,gate,Allocator,suites,programs,list;
before(async()=>{
  [lab,gate,{Allocator},{suites},programs,list]=await Promise.all(
    ["adaptive/lab","adaptive/labVerify","adaptive/allocator","adaptive/assessment","adaptive/programs","listTool"].map(load));
});

const full={prepare:[["trim","compact","unique"]],finish:["sort","number"]};
const rules=["trim","compact","unique","sort","number"];
function fixture(source="local"){
  const jobs=new Map(),state={calls:[],approvals:0,blocked:false,passes:[],program:full};
  const engine=new Allocator({
    defer(key,priority,work){assert.equal(priority,4);jobs.set(key,work)},
    cancel(key){jobs.delete(key)}
  });
  const endpoint={identity:"public-fixture",source,budget:source==="cloud"?2:3,
    authorize:async()=>{state.approvals++;return true},current:async()=>true,
    ask:async(_,raw)=>{
      const request=JSON.parse(raw);
      state.calls.push(request.phase);
      if(request.phase==="program")return JSON.stringify(state.program);
      const suite=suites.create;
      return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>
        [k,[suite[k].easy[1],suite[k].hard[1]]])));
    }};
  const ctx={host:{blocked:()=>state.blocked,assess:async()=>endpoint},guard(){},restricted:()=>state.blocked};
  const task=selected=>programs.makeServiceRecipe({kind:"create",rules:selected,text:" private7 \nprivate2\nprivate7"});
  const initial=task(rules.filter(k=>k!=="sort"));
  const run=(recipe=initial,opts={})=>engine.run("create",suites.create,{...recipe,
    execute(p,packAt){
      state.passes.push(packAt??0);
      if(packAt&&state.failPacked)throw Error("private7");
      return recipe.execute(p,packAt);
    }},{...ctx,...opts});
  async function repeat(n){
    let latest;
    for(let i=0;i<n;i++)latest=await run();
    return latest;
  }
  function take(){
    const work=jobs.get("compete:create");
    assert.ok(work,"missing P4 job");
    jobs.delete("compete:create");
    return (controller=new AbortController())=>work(controller.signal);
  }
  const reports=async()=>(await engine.reports(ctx))[0]?.allocation;
  const prime=async()=>{await repeat(4);await take()()};
  return {engine,state,endpoint,run,repeat,take,prime,reports,jobs,task};
}

test("独立留出组必须重新计算收益，保留无增益和调度超限证据",async()=>{
  const result=await lab.studySynthetic(new AbortController().signal);
  assert.deepEqual(result.policy,{packAt:1,completion:2,cadence:6});
  assert.equal(result.results.length,3);
  for(const entry of result.results){
    assert.equal(entry.status,"admitted");
    assert.ok(entry.trials.length<=3);
    const checked=gate.verify(entry.axis,result.policy[entry.axis]);
    assert.deepEqual(entry.control,checked);
    assert.ok(checked.before.cost>checked.after.cost);
    assert.equal(checked.after.failures,0);
  }
  const [pack,retries,schedule]=result.results;
  assert.ok(pack.trials.some(t=>t.status==="plateau"));
  assert.equal(pack.control.after.checks,150);
  assert.equal(pack.control.after.cost,0);
  assert.equal(retries.control.before.cost-retries.control.after.cost,2);
  assert.equal(schedule.control.after.maxGap,6);
  const failed=schedule.trials.find(t=>t.value===8);
  assert.equal(failed.status,"regression");
  assert.ok(failed.measurement.failures>0);
  for(const value of [8,0,NaN,"6",{}])assert.equal(gate.verify("cadence",value),undefined);
  assert.equal(gate.verify("completion",3),undefined);
  assert.equal(gate.verify("packAt",-1),undefined);
  assert.equal(gate.verify("unknown",1),undefined);
});

test("两套清单 runner 覆盖全部 31 种规则，写回不修改输入且保留独立核对",()=>{
  const lines=Array.from({length:256},(_,i)=>i%9===0?"  ":"  ABA　"+(i%17)+"\tβ  ");
  const prior=[...lines];
  for(let mask=1;mask<=31;mask++){
    const selected=list.decodeRecipe(mask);
    const p={};
    if(mask&7)p.prepare=[["right"],["left","compact"],["unique"]];
    if(mask&24)p.finish=full.finish;
    const normal={slots:0},packed={slots:0};
    const a=list.transform(lines,selected,programs.listProgram(p,selected,0,normal));
    const b=list.transform(lines,selected,programs.listProgram(p,selected,1,packed));
    assert.deepEqual(b,a);
    list.verifyRows(lines,selected,b);
    assert.deepEqual(lines,prior);
    if(mask&7)assert.ok(normal.slots>packed.slots);
    assert.equal(packed.slots,0);
  }
});

test("空闲合成实验不执行请求也不调用模型，发布副本与权限、重置隔离",async()=>{
  const f=fixture();
  const first=await f.repeat(4);
  assert.deepEqual(f.state.passes,[0,0,0,0]);
  assert.equal((await f.reports()).experiment,undefined);
  await f.take()();
  assert.equal(f.state.calls.length,2);
  assert.equal(f.state.passes.length,4);
  const report=await f.reports();
  assert.match(report.reason,/3\/3/);
  assert.doesNotMatch(JSON.stringify(report.experiment),/private7|private2|public-fixture/);
  report.experiment.policy.packAt=99;
  const next=await f.run();
  assert.deepEqual(next.value,first.value);
  assert.equal(f.state.passes.at(-1),1);
  assert.match(next.allocation.reason,/缓冲区/);
  f.state.blocked=true;
  assert.equal(await f.reports(),undefined);
  f.state.blocked=false;
  f.engine.reset();
  await f.run();
  assert.equal((await f.reports()).experiment,undefined);
  assert.equal(f.state.passes.at(-1),0);
});

test("实际服务首答只给一步时，本机补齐省去一次本地重试且输出不变",async()=>{
  for(const step of ["prepare","finish"]){
    const normal=fixture(),tuned=fixture();
    await normal.run();
    await tuned.prime();
    normal.state.program=tuned.state.program={[step]:full[step]};
    const before=await normal.run(normal.task(rules));
    const after=await tuned.run(tuned.task(rules));
    assert.deepEqual(after.value,before.value);
    assert.equal(before.allocation.calls,2);
    assert.equal(after.allocation.calls,1);
    assert.equal(after.allocation.avoidedRetry,true);
    assert.equal(after.allocation.mode,"hybrid");
    assert.equal(after.allocation.steps[step==="prepare"?0:1].mode,"model");
    assert.match(after.allocation.reason,/省去一次/);
  }
});

test("不合格首答、能力版本改变和云端路径不走重试捷径",async()=>{
  for(const change of ["invalid","revision","cloud"]){
    const f=fixture(change==="cloud"?"cloud":"local");
    await f.prime();
    const recipe=f.task(rules);
    f.state.program=change==="invalid"?{prepare:[["unknown"]]}:{prepare:full.prepare};
    if(change==="revision")recipe.capability.revision="another";
    const result=await f.run(recipe);
    assert.equal(result.allocation.avoidedRetry,undefined);
    assert.equal(result.allocation.calls,2);
    if(change==="cloud")assert.equal(f.state.approvals,2);
    if(change==="invalid")assert.equal(result.allocation.mode,"tool");
    if(change==="revision")assert.equal(f.state.passes.at(-1),0);
  }
});

test("两轮稳定后降低复评频率，模型偏好变化会立即唤醒",async()=>{
  const f=fixture();
  await f.prime();
  await f.repeat(3);
  await f.take()();
  await f.repeat(5);
  assert.equal(f.jobs.size,0);
  await f.run();
  assert.equal(f.jobs.size,1);
  await f.take()();
  await f.run(undefined,{preferReuse:true});
  assert.equal(f.jobs.size,1);
  assert.equal(f.state.calls.length,2);
});

test("新 runner 核验异常只重试原执行器，当前会话停用优化且不记录原始错误",async()=>{
  const f=fixture();
  await f.prime();
  f.state.failPacked=true;
  const result=await f.run();
  assert.equal(result.value.result.output,"1. private7\n2. private2");
  assert.deepEqual(f.state.passes.slice(-2),[1,0]);
  assert.equal((await f.reports()).experiment.packedDisabled,true);
  const count=f.state.passes.length;
  await f.run();
  assert.equal(f.state.passes.length,count+1);
  assert.equal(f.state.passes.at(-1),0);
  assert.equal(f.state.calls.length,2);
  assert.doesNotMatch(JSON.stringify((await f.reports()).experiment),/private7/);
});

test("P4 取消或重查通道失败不发布实验，后续空闲轮可继续",async()=>{
  const abandoned=new AbortController();
  abandoned.abort();
  assert.equal(await lab.studySynthetic(abandoned.signal),undefined);
  for(const change of ["cancel","route"]){
    const f=fixture();
    await f.repeat(4);
    const controller=new AbortController();
    let current=0;
    f.endpoint.current=async()=>++current===1||change!=="route";
    const pending=f.take()(controller);
    if(change==="cancel"){
      await new Promise(resolve=>setImmediate(resolve));
      controller.abort();
    }
    await pending;
    assert.equal((await f.reports()).experiment,undefined);
    f.endpoint.current=async()=>true;
    await f.run();
    await f.take()();
    assert.ok((await f.reports()).experiment);
  }
});
