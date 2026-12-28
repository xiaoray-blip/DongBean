"use strict";
// Production TypeScript in one offline bundle so validator identity, the
// allocator and the agent use the same module instances as the desktop build.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const {setTimeout:delay}=require("node:timers/promises");
const source=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service/adaptive"),loader:"ts",contents:[
    ...["assessment","allocator","programs","geometry","selection","proposal"].map(name=>'export * from "./'+name+'";'),
    'export * as planning from "./plan";','export * as resources from "./resources";',
    'export {createServiceAgent} from "../../serviceAgent";'
  ].join("\n")},bundle:true,platform:"node",format:"cjs",external:["*?worker&inline"],write:false
}).outputFiles[0].text;
function bundle(clock=performance){
  const mod={exports:{}};
  new Function("module","require","performance",source)(mod,require,clock);
  return mod.exports;
}
const api=bundle();
const rules=["trim","compact","unique","sort","number"];
const list=text=>({kind:"create",rules,text});
const fused={prepare:[["trim","compact","unique"]],finish:["sort","number"]};
function harness(kind="create",provider="local",lib=api){
  const suite=lib.suites[kind]??(kind==="plan"?lib.planning:lib.resources).suite;
  const jobs=new Map(),calls=[];
  const allocator=new lib.Allocator({
    defer(key,priority,run){jobs.set(priority,{key,run});return true},
    cancel(key){for(const [order,j] of jobs)if(j.key===key)jobs.delete(order)}
  });
  const state={approved:true,blocked:false,current:true,program:fused,authorizations:0};
  const endpoint={source:provider,identity:"fixture-v1",budget:2,
    authorize:async()=>{state.authorizations++;return state.approved},
    current:async()=>state.current,
    ask:async(system,input)=>{
      assert.doesNotMatch(system+input,/secret|private|candidateId|observed|votes|scope|fixtures-only/);
      const request=JSON.parse(input);
      calls.push(request);
      const questions=state.suite??suite;
      return JSON.stringify(request.phase==="program"?state.program:Object.fromEntries(["prepare","finish"].map(k=>
        [k,[questions[k].easy[1],questions[k].hard[1]]])));
    }};
  const host={id:randomUUID,blocked:()=>state.blocked,guard(){},sensitive:()=>false,foreground:()=>true,
    assess:async()=>endpoint,read:async()=>({}),feedback:async()=>({enabled:false,items:[]})};
  const ctx={host,guard:host.guard,restricted:host.blocked};
  const run=(task,extra={})=>allocator.run(kind,state.suite??suite,task,{...ctx,...extra});
  const turn=async(priority=4,signal=new AbortController().signal)=>{
    const job=jobs.get(priority);
    assert.ok(job,"expected P"+priority);
    jobs.delete(priority);
    const count=calls.length;
    await job.run(signal);
    if(priority===4)assert.equal(calls.length,count,"review must not call the provider");
  };
  const report=async()=>(await allocator.reports(ctx))[0]?.allocation;
  return {allocator,state,suite,jobs,endpoint,host,run,turn,report,calls};
}
function pool(text){
  return new Map(["reference","reference","guide","data","data","example"].map((type,order)=>[String(order),{
    order,bucket:"data/public/"+type,base:7,exact:false,fit:false,
    item:{source:"public",title:text,detail:"",reason:""}
  }]));
}

test("O5–O9 六类正式配方空闲预编译，交付只使用本次材料及核验器",async()=>{
  const cases=[
    ["create",fused,
      n=>api.makeServiceRecipe(list("secret"+n+"\n a 1\na 1"))],
    ["study",{prepare:{unique:"seen",heading:"first"},finish:{prefer:"first",length:3}},
      n=>api.makeServiceRecipe({kind:"study",text:"月球围绕地球公转。\nWater changes state. secret"+n})],
    ["compare",{prepare:{chunk:32},finish:["equal","different","review"]},
      n=>api.makeServiceRecipe({kind:"compare",left:"项目,数值\nsecret,7\n乙,4",right:"项目,数值\nsecret,"+n+"\n丙,3"})],
    ["plan",{prepare:{read:["研读","通读","精读"],audit:["比照","核验","对照"],play:["试听","重听","复听"],draw:["勾勒","描绘","绘制"]},
      finish:{read:"study",audit:"compare",play:"media",draw:"board"}},
      n=>api.planning.makePlanRecipe({text:n?"请精读课文":"阅读资料"})],
    ["resources",{prepare:{read:["guide","reference","practice"],build:["example","tool","guide"],
      audit:["data","example","tool"],play:["media","practice","guide"]},finish:3},
      n=>api.resources.makeResourceRecipe(pool("secret"+n),{})],
    ["board",{prepare:{palette:["#FFFFFF","#654321"],heights:[1,1.1]},finish:{scale:1.1,mirror:true,offset:[0]}},
      n=>api.makeBoardRecipe({preset:n?"bridge":"tree"})]
  ];
  for(const [kind,program,recipe] of cases){
    const f=harness(kind,"builtin");
    f.state.program=program;
    const initial=recipe(0),next=recipe(1);
    let executed=0,compiled=0,consumed=0;
    assert.equal(initial.compile,next.compile);
    const compile=(p,packAt)=>{compiled++;return initial.compile(p,packAt)};
    const first=await f.run({...initial,compile,
      execute(...args){executed++;return initial.execute(...args)}});
    assert.equal(first.allocation.mode,"tool",kind);
    assert.equal(f.calls.length,0);
    await f.turn(3);
    assert.deepEqual([f.calls.length,compiled,executed],[2,1,1],kind);
    const result=await f.run({...next,compile,execute(p,packAt,artifact){
      assert.ok(artifact,kind);
      consumed++;
      const output=next.execute(p,packAt,artifact);
      assert.deepEqual(output,next.execute(p,packAt),kind);
      return output;
    }});
    assert.equal(consumed,1);
    assert.equal(result.allocation.precomputed,"P3");
    assert.equal(result.allocation.calls,0);
    assert.doesNotMatch(JSON.stringify(await f.report()),/secret|fixture-v1/);
    const expected=structuredClone(result.value);
    if(kind==="board"){
      result.value[0].position[0]=999;
      const same=await f.run({...next,compile});
      assert.equal(same.allocation.precomputed,"P3");
      assert.deepEqual(same.value,expected);
      const custom=api.makeBoardRecipe({preset:"custom",recipe:{shapes:["cone","box"],style:"row"}});
      const changed=await f.run(custom);
      assert.equal(changed.allocation.precomputed,undefined);
      assert.deepEqual(changed.value.map(x=>x.shape),["cone","box"]);
    }
    const replaced=await f.run(next);
    assert.equal(replaced.allocation.precomputed,undefined,"replacement implementation needs a new preparation");
    assert.deepEqual(replaced.value,expected);
  }
});

test("P3 真实服务入口提前准备、重用及隐私重置，不复用旧输入",async t=>{
  const agent=api.createServiceAgent(),f=harness("create","builtin");
  t.after(()=>agent.reset());
  const run=text=>agent.handle({...list(text),action:"execute"},f.host);
  assert.equal((await run("secret3\nsecret2")).allocation.mode,"tool");
  for(let i=0;i<100&&!agent.canStartBackground();i++)await delay(10);
  const result=await run(" a  2 \na 2\nb 1");
  assert.equal(result.allocation.precomputed,"P3");
  assert.equal(result.result.output,"1. a 2\n2. b 1");
  assert.equal(f.calls.length,2);
  f.state.blocked=true;
  assert.equal((await run("x")).allocation.source,"none");
  f.state.blocked=false;
  assert.equal((await run("y")).allocation.precomputed,undefined);
  assert.equal(f.calls.length,2);
});

function contest(provider="local",lib=api){
  const f=harness("create",provider,lib);
  const code=p=>(p.prepare??"")+(p.finish??"")||"tool";
  const quality={tool:50,ab:75,a:65,b:62,xy:84,x:68,y:69,ay:95,xb:76,az:82,xz:87,wb:80,wy:88};
  const denied=new Set(),fails=new Set(),actual=[];
  f.state.program={prepare:"a",finish:"b"};
  const task={key:"fixtures-only",instructions:"public-v1",
    trial(p){if(denied.has(code(p)))throw Error("synthetic failure");return 3},
    benchmark:p=>({checks:4,quality:quality[code(p)]??50,work:10}),
    execute(p){const id=code(p);actual.push(id);if(fails.has(id))throw Error("failed execution");return id}};
  return {...f,quality,task,denied,fails,actual};
}

test("X7–X27 满载候选池保留四类同场对照，重组连胜复核才切换，退化后恢复",async()=>{
  const f=contest("cloud");
  const original=await f.run(f.task);
  f.endpoint.identity="fixture-v2";
  f.state.program={prepare:"x",finish:"y"};
  f.task.capability={revision:"both-1",steps:[{stage:"prepare",value:"w"},{stage:"finish",value:"z"}]};
  f.denied.add("xb");
  const before=await f.run(f.task);
  assert.equal(before.value,"ab");
  assert.notEqual(before.allocation.candidateId,original.allocation.candidateId);
  assert.deepEqual(f.calls[1],f.calls[3]);
  await f.turn();
  const evidence=(await f.report()).review;
  assert.deepEqual(evidence.families.sort(),["hybrid","incumbent","model","workflow"]);
  assert.equal(evidence.inspected,8);
  assert.equal(evidence.qualified,7);
  assert.equal(evidence.result,"leading");
  assert.equal((await f.run(f.task)).value,"ab");
  await f.turn();
  const promoted=await f.run(f.task);
  assert.equal(promoted.value,"ay");
  assert.equal(promoted.allocation.review.result,"prepared");
  assert.equal(promoted.allocation.valueEvidence.qualityGain,45);
  assert.deepEqual(f.actual,["ab","ab","ab","ay"]);
  f.allocator.issued("create","active",promoted.allocation);
  f.allocator.outcome("create","active","failed");
  const restored=await f.run(f.task);
  assert.equal(restored.value,"ab");
  assert.match(restored.allocation.reason,/恢复/);
  assert.equal(f.calls.length,4);
  assert.equal(f.state.authorizations,2);
});

test("X19 质量略低但工作量更少的组合仅保留作合格备选",async()=>{
  const f=contest();
  f.task.capability={revision:"native-1",steps:[{stage:"finish",value:"z"}]};
  f.quality.az=74;
  const measure=f.task.benchmark;
  f.task.benchmark=p=>({...measure(p),work:p.finish==="z"?1:10});
  for(let i=0;i<4;i++)assert.equal((await f.run(f.task)).value,"ab");
  await f.turn();
  assert.equal((await f.report()).review.result,"conditional");
  assert.equal((await f.run(f.task)).value,"ab");
  f.fails.add("ab");
  assert.equal((await f.run(f.task)).value,"az");
  assert.equal(f.calls.length,2);
});

test("V1、V4–V7 同键公开目标变化须重建，不跨用测验和撤回许可",async()=>{
  const f=contest();
  const old=await f.run(f.task);
  f.task.instructions="public-v2";
  f.state.program={prepare:"x",finish:"y"};
  const revised=await f.run(f.task);
  assert.equal(revised.value,"xy");
  assert.equal(revised.allocation.calls,1);
  assert.notEqual(revised.allocation.candidateId,old.allocation.candidateId);
  assert.equal(f.calls.at(-1).instructions,"public-v2");
  assert.equal(f.allocator.discard("create",revised.allocation.candidateId),true);
  f.task.instructions="public-v3";
  assert.equal((await f.run(f.task)).value,"tool","an edited spec cannot revive a withdrawn mapping");
  f.state.suite=structuredClone(f.suite);
  f.state.suite.finish.easy=["公开改版",["new"]];
  f.state.program={prepare:"a",finish:"b"};
  const renewed=await f.run(f.task);
  assert.equal(renewed.allocation.calls,2);
  assert.equal(f.calls.at(-2).finish[0],"公开改版");
  assert.equal(renewed.value,"ab");
});

test("X17 同版本的本机参数集有变化，上一轮领先不能沿用",async()=>{
  const f=contest();
  f.task.capability={revision:"native-1",steps:[{stage:"finish",value:"z"}]};
  for(let i=0;i<4;i++)await f.run(f.task);
  await f.turn();
  assert.equal((await f.report()).review.result,"leading");
  f.task.capability.steps.push({stage:"prepare",value:"w"});
  assert.equal((await f.run(f.task)).value,"ab");
  await f.turn();
  assert.equal((await f.report()).review.result,"leading");
  assert.equal((await f.run(f.task)).value,"ab");
  await f.turn();
  assert.equal((await f.run(f.task)).value,"az");
  f.task.capability.steps.shift();
  assert.equal((await f.run(f.task)).value,"ab");
  assert.equal(f.calls.length,2);
});

test("X12、X13 候选掩码不能激活未请求步骤，独立验证不得被伪造的联合标记绕过",async()=>{
  const f=contest();
  assert.equal((await f.run({...f.task,candidateStages:[]})).value,"tool");
  assert.equal(f.calls.length,0);
  f.task.activeStages=["prepare"];
  f.task.candidateStages=["prepare","finish"];
  assert.equal((await f.run(f.task)).value,"a");
  const blocked=()=>{throw Error("rejected")};
  blocked.measure=f.task.benchmark;
  assert.equal((await f.run({...f.task,trial:blocked})).value,"tool");
  assert.deepEqual(f.actual,["tool","a","tool"]);
});

test("V1 尚未交付的预热提案不得沿用另一规则触发的新版测验",async()=>{
  const f=contest("builtin");
  const first={...f.task,key:"first"},second={...f.task,key:"second"};
  await f.run(second);
  await f.turn(3);
  const old=await f.run(second);
  assert.equal(old.value,"ab");
  await f.run(first);
  await f.turn(3);
  assert.equal(f.allocator.discard("create",old.allocation.candidateId),true);
  f.state.program={prepare:"x",finish:"y"};
  await f.run(second);
  await f.turn(3);
  assert.equal((await f.run(first)).value,"tool");
  await f.turn(3);
  assert.equal((await f.run(first)).value,"xy");
  assert.deepEqual(f.calls.map(c=>c.phase),["assessment","program","program","assessment","program","program"]);
});

test("V2 复评许可中断后清空连胜和预计算，原交付记录仍可撤回",async()=>{
  const f=contest();
  let allowed=true;
  const run=()=>f.run(f.task,{reviewAllowed:()=>allowed});
  for(let i=0;i<4;i++)await run();
  f.quality.a=95;
  await f.turn();
  assert.equal(f.allocator.benchmark("create"),"opportunity");
  const old=await run();
  allowed=false;
  await f.turn();
  assert.equal(f.allocator.benchmark("create"),undefined);
  const report=await f.report();
  assert.equal(report.review,undefined);
  assert.equal(report.candidateId,old.allocation.candidateId);
  allowed=true;
  assert.equal((await run()).value,"ab");
  await f.turn();
  assert.equal((await f.report()).review.result,"leading");
  assert.equal((await run()).value,"ab");
  assert.equal(f.allocator.discard("create",report.candidateId),true);
});

test("O8、V6 预编译中撤权丢弃准备成果，恢复后重新检查",async()=>{
  const f=harness("create","builtin"),task=api.makeServiceRecipe(list("secret1\nsecret2"));
  const first=await f.run({...task,compile(...args){
    f.state.current=false;
    return task.compile(...args);
  }});
  assert.equal(first.allocation.mode,"tool");
  await f.turn(3);
  assert.equal(f.allocator.benchmark("create"),undefined);
  f.state.current=true;
  const fresh=await f.run(task);
  assert.equal(fresh.allocation.precomputed,undefined);
  assert.equal(fresh.allocation.mode,"tool");
  await f.turn(3);
  const actual=await f.run(task);
  assert.equal(actual.allocation.precomputed,"P3");
  assert.equal(actual.value.result.output,"1. secret1\n2. secret2");
});

test("X20、X21、V6 正式清单两轮领先后预编译，变更时撤销对应版本",async()=>{
  const f=harness();
  f.state.program={prepare:[["trim","compact"],["unique"]],finish:fused.finish};
  const task=api.makeServiceRecipe(list("secret2\n a 1 \na 1"));
  for(let i=0;i<4;i++)await f.run(task);
  await f.turn();
  assert.equal((await f.report()).review.prepared,1);
  assert.equal((await f.run(task)).allocation.precomputed,"P4");
  await f.turn();
  const report=await f.report();
  assert.equal(report.review.prepared,2);
  report.review.prepared=50;
  assert.equal((await f.report()).review.prepared,2,"reports must not mutate the index");
  const promoted=await f.run(api.makeServiceRecipe(list("x12\n x2 \nx2")));
  assert.equal(promoted.value.result.output,"1. x2\n2. x12");
  assert.equal(promoted.allocation.mode,"hybrid");
  assert.equal(promoted.allocation.precomputed,"P4");
  assert.match(promoted.allocation.reason,/两轮/);
  task.capability.steps=[];
  const restored=await f.run(task);
  assert.equal(restored.allocation.mode,"model");
  assert.equal(restored.value.result.output,"1. a 1\n2. secret2");
  assert.equal(f.calls.length,2);
  f.state.current=false;
  assert.equal((await f.run(task)).allocation.mode,"tool");
  f.state.current=true;
  assert.equal((await f.run(task)).allocation.precomputed,undefined);
});

test("V7 预计算异常只重试本机纯执行，不重复授权、模型或回执",async()=>{
  const f=harness("compare","builtin");
  f.state.program={prepare:{chunk:32},finish:["equal","different","review"]};
  const task=api.makeServiceRecipe({kind:"compare",left:"项目,数值\n甲,7",right:"项目,数值\n甲,3"});
  await f.run(task);
  await f.turn(3);
  const used=[];
  const result=await f.run({...task,execute(program,packAt,ready){
    used.push(!!ready);
    if(ready)throw Error("discard synthetic cache");
    return task.execute(program,packAt);
  }});
  assert.deepEqual(used,[true,false]);
  assert.equal(result.value.result.changed,1);
  assert.equal(result.allocation.precomputed,undefined);
  assert.equal(f.calls.length,2);
});

test("TP3、TP4 同步试算跨过预算或中途撤回，后续候选停止且无发布",async()=>{
  for(const reason of ["cancel","clock","route"]){
    const clock={ms:0,now(){return this.ms}};
    const f=contest("local",bundle(clock));
    const controller=new AbortController();
    let idle=false,checks=0,routeChecks=0;
    const base=f.task.benchmark;
    f.task.benchmark=p=>{
      if(idle&&++checks===2){
        if(reason==="cancel")controller.abort();
        if(reason==="clock")clock.ms+=60_001;
      }
      return base(p);
    };
    for(let i=0;i<4;i++)await f.run(f.task);
    f.endpoint.current=async()=>++routeChecks===1||reason!=="route";
    f.quality.a=99;
    idle=true;
    await f.turn(4,controller.signal);
    if(reason!=="route")assert.equal(checks,2,reason);
    assert.equal((await f.report())?.review,undefined);
    assert.equal(f.allocator.benchmark("create"),undefined);
    assert.equal(f.calls.length,2);
  }
});

test("TP1 同步验收越过首次预算后不启动备用步骤，迟到的授权无效",async()=>{
  const clock={ms:0,now(){return this.ms}};
  const lib=bundle(clock),f=contest("local",lib);
  await f.run(f.task);
  const original=f.task.trial;
  const result=await f.run({...f.task,trial:p=>{clock.ms=301;return original(p)}},{deadline:300});
  assert.equal(result.value,"tool");
  assert.deepEqual(f.actual,["ab","tool"]);
  let signal;
  await assert.rejects(lib.bounded(new AbortController().signal,100,async token=>{
    signal=token;
    clock.ms+=101;
    return true;
  }));
  assert.equal(signal.aborted,true);
});

test("O7 同一内置验证器只测一次，门槛、得分和独立检查均保持",t=>{
  const context={test:{prepare:2,finish:2,total:2,ms:0},source:"local",calls:2,budget:2,generationMs:0,
    votes:{accepted:0,rejected:0}};
  const active=["prepare","finish"];
  const recipe=api.makeServiceRecipe({kind:"study",text:"合成段落"});
  const program={prepare:{unique:"seen",heading:"first"},finish:{prefer:"first",length:3}};
  assert.equal(api.jointTrial(recipe.trial,recipe.benchmark),true);
  let measured=0;
  const benchmark=p=>{measured++;return recipe.benchmark(p)};
  const separate={...recipe,benchmark,trial:p=>benchmark(p).checks};
  const shared={...recipe,benchmark,trial:api.measuredTrial(benchmark)};
  const choose=task=>api.choose(task,program,active,new Set(),context);
  const baseline=choose(separate);
  assert.equal(measured,7);
  measured=0;
  const actual=choose(shared);
  assert.equal(measured,4);
  assert.deepEqual(actual,baseline);
  if(process.env.DONGBEAN_MEASURE_V4!=="1")return;
  const samples=[[],[]];
  for(let i=0;i<55;i++){
    for(const index of i%2?[1,0]:[0,1]){
      const start=performance.now();
      const result=choose(index===0?separate:shared);
      const elapsed=performance.now()-start;
      assert.deepEqual(result,baseline);
      if(i>=5)samples[index].push(elapsed);
    }
  }
  for(const [i,values] of samples.entries()){
    values.sort((a,b)=>a-b);
    const at=p=>values[Math.ceil(p*values.length)-1].toFixed(3);
    t.diagnostic((i?"joint":"separate")+" n=50 median_ms="+at(.5)+" p95_ms="+at(.95));
  }
});
