"use strict";
// Standalone, offline regression for both recipes. No model credentials,
// application profile, website, filesystem index or Electron window.
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {build}=require("./engine-build.cjs");
async function load(name){
  const file=path.resolve(__dirname,"../src/lib/service",name+".ts");
  const mod={exports:{}};
  new Function("module","require",await build(file))(mod,require);
  return mod.exports;
}
let planning,resources,assessment,base,planner;
before(async()=>{
  [planning,resources,assessment,base,planner]=await Promise.all(
    ["adaptive/plan","adaptive/resources","adaptive/assessment","resourcePlan","planner"].map(load));
});
const actions={
  prepare:{read:["研读","通读","精读"],audit:["比照","核验","对照"],play:["试听","重听","复听"],draw:["勾勒","描绘","绘制"]},
  finish:{read:"study",audit:"compare",play:"media",draw:"board"}
};
const ranking={
  prepare:{read:["guide","reference","practice"],build:["example","tool","guide"],
    audit:["data","example","tool"],play:["media","practice","guide"]},finish:3
};
function programs({prepare,finish}){
  return [{prepare},{finish},{prepare,finish}];
}
function pool(types,kind="data",source="public"){
  return new Map(types.map((type,order)=>["receipt-"+order,{
    order,bucket:[kind,source,type].join("/"),base:7,exact:false,fit:false,
    item:{source,title:"合成标题"+order,detail:"离线样本",reason:"同分",url:"https://example.org/"+order}
  }]));
}
const ids=rows=>rows.map(r=>Number(r.id.split("-")[1]));

test("能力题与真实提示不注入请求、候选、地址、记录或期望答案",()=>{
  const req={text:"合成请求甲",kind:"study"};
  const candidates=pool(["reference","guide","example"]);
  const signals={"data/public/guide":{useful:true,day:21000}};
  for(const [name,module,recipe,other] of [
    ["plan",planning,planning.makePlanRecipe(req),planning.makePlanRecipe({text:"另一目标"})],
    ["resources",resources,resources.makeResourceRecipe(candidates,signals),resources.makeResourceRecipe(new Map(),{})]
  ]){
    assert.equal(recipe.key,other.key);
    assert.equal(recipe.instructions,other.instructions);
    const prompt=assessment.exam(name,module.suite);
    const input=JSON.parse(prompt);
    const answers={};
    for(const stage of ["prepare","finish"]){
      const q=module.suite[stage];
      assert.deepEqual(input[stage],[q.easy[0],q.hard[0]]);
      answers[stage]=[q.easy[1],q.hard[1]];
    }
    assert.doesNotMatch(prompt+recipe.instructions+recipe.key,/合成请求甲|合成标题|离线样本|example\.org|21000|receipt-|data\/public/);
    assert.deepEqual(assessment.grade(module.suite,JSON.stringify(answers),12),{prepare:2,finish:2,total:2,ms:12});
    answers.prepare[0]=null;
    assert.equal(assessment.grade(module.suite,JSON.stringify(answers),12).prepare,0);
  }
});

test("规划可实际扩展完整的同义短语，两个步骤也能各自与工具配合",()=>{
  for(const [text,kind] of [["请研读课文","study"],["核验两份台账","compare"],["重听曲目","media"],["勾勒草图","board"]]){
    const req={text};
    const task=planning.makePlanRecipe(req);
    assert.throws(()=>task.execute({}));
    assert.equal(task.execute(actions).kind,kind);
    assert.throws(()=>planning.makePlanRecipe({...req,kind:kind==="board"?"media":"board"}).execute(actions));
  }
  for(const program of programs(actions)){
    const task=planning.makePlanRecipe({text:"比照两版明细"});
    assert.ok(task.trial(program)>=4);
    assert.equal(task.execute(program).kind,"compare");
  }
  const task=planning.makePlanRecipe({text:"通读讲义"});
  assert.throws(()=>task.execute({finish:actions.finish}));
  assert.equal(task.execute({prepare:actions.prepare}).kind,"study");
});

test("确定意图、时间、工具、步骤和主题不受模型改写，越权与复合请求不能部分匹配",()=>{
  for(const text of ["专注一刻钟","生成清单去重工具","我想学 Python","单位换算","我想学视频剪辑","画板"]){
    const req={text};
    assert.deepEqual(planning.makePlanRecipe(req).execute(actions),planner.planService(req));
  }
  for(const text of ["明天通读课文","不要精读讲义","通读课文再上传","试听音轨并画画","通读课文\n","通读数据.txt",
    "比照两组记录，删除重复项","先排序再去重","专注121分钟","请帮我访问https://example.org/"]){
    assert.throws(()=>planning.makePlanRecipe({text}).execute(actions),text);
  }
  for(const bad of [{prepare:{...actions.prepare,play:["试听","上传"]}},
    {finish:{...actions.finish,audit:"media"}},{finish:null},{prepare:{...actions.prepare,clear:["允许删除"]}}]){
    const task=planning.makePlanRecipe({text:"比照两组记录"});
    assert.throws(()=>task.trial(bad));
    assert.throws(()=>task.execute(bad));
  }
});

test("资源排序真正在不同步骤运用任务适配与类别覆盖，保持候选和内容完全一致",()=>{
  const rows=pool(["reference","reference","guide","data","data","example"]);
  const before=structuredClone(rows);
  const task=resources.makeResourceRecipe(rows,{});
  const original=base.rankResources(rows,{});
  assert.deepEqual(task.execute({}),original);
  assert.deepEqual(ids(task.execute({prepare:ranking.prepare})),[0,3,4,5,1,2]);
  assert.deepEqual(ids(task.execute({finish:ranking.finish})),[0,2,3,1,4,5]);
  assert.deepEqual(ids(task.execute(ranking)),[0,3,5,4,1,2]);
  for(const program of programs(ranking)){
    assert.ok(task.trial(program)>=4);
    assert.deepEqual(task.execute(program).sort((a,b)=>a.id.localeCompare(b.id)),original);
  }
  assert.deepEqual(rows,before);
});

test("不移动指定项、授权偏好和降权项，不越过已有分数层或新增候选",()=>{
  const rows=pool(["example","media","reference","data","practice","guide","tool","media"]);
  rows.get("receipt-0").exact=true;
  rows.get("receipt-5").fit=true;
  rows.get("receipt-7").base=12;
  const signals={"data/public/data":{dismissed:true},"data/public/reference":{kept:true},
    "data/public/tool":{useful:true},"data/public/practice":{uses:2}};
  const original=base.rankResources(rows,signals);
  const task=resources.makeResourceRecipe(rows,signals);
  assert.deepEqual(task.execute(ranking),original);
  const many=pool(Array.from({length:40},(_,i)=>i%2?"data":"guide"));
  const sorted=resources.makeResourceRecipe(many,{}).execute(ranking);
  assert.equal(sorted.length,32);
  assert.deepEqual(ids(sorted).sort((a,b)=>a-b),Array.from({length:32},(_,i)=>i));
  for(const bad of [{finish:0},{finish:7},{finish:2.5},{finish:"3"},
    {prepare:{...ranking.prepare,build:["guide","guide","tool"]}},
    {prepare:{...ranking.prepare,audit:["data","example","https://example.org"]}}]){
    assert.throws(()=>task.trial(bad));
    assert.throws(()=>task.execute(bad));
  }
});

function answers(suite) {
  return Object.fromEntries(["prepare","finish"].map(stage=>[stage,[suite[stage].easy[1],suite[stage].hard[1]]]));
}
function sampleEndpoint(suite,program) {
  const prompts=[];
  const endpoint={identity:"synthetic-a",source:"local",budget:2,current:async()=>true,
    ask:async(system,input)=>{
      prompts.push([system,input]);
      return JSON.stringify(JSON.parse(input).phase==="assessment"?answers(suite):program);
    }};
  return {endpoint,prompts};
}

test("质量、工作量、耗时、调用成本与经核实的反馈真正改变候选选择",async()=>{
  const {choose,signature}=await load("adaptive/selection");
  const context={test:{prepare:2,finish:2,total:2,ms:10},source:"local",calls:2,budget:2,generationMs:10,
    votes:{accepted:0,rejected:0}};
  const raw={prepare:["group"],finish:["order"]};
  const evaluate=(metric,options={},rejected=new Set(),candidate=raw)=>{
    const recipe={trial:()=>5,benchmark:p=>({checks:9,quality:90,work:12,...metric(p)})};
    return choose(recipe,candidate,["prepare","finish"],rejected,{...context,...options});
  };
  const saves=p=>({work:12-Object.keys(p).length});
  assert.deepEqual(evaluate(saves).program,raw);
  const partial=evaluate(p=>({quality:p.prepare&&!p.finish?99:90}));
  assert.deepEqual(partial.program,{prepare:raw.prepare},"one better step should beat two weaker steps");
  assert.equal(evaluate(p=>({quality:p.prepare||p.finish?88:90,work:p.prepare||p.finish?1:12})),undefined,
    "speed cannot purchase lower quality");
  for(const modelWork of [1576,1828]){
    const metric=p=>({work:p.prepare||p.finish?modelWork:1576});
    assert.equal(evaluate(metric,{votes:{accepted:20,rejected:0}}),undefined,
      "even many prior successes cannot convert an equal or slower solution into a gain");
  }
  assert.equal(evaluate(saves,{generationMs:3300}),undefined);
  assert.equal(evaluate(saves,{calls:3}),undefined);
  assert.equal(evaluate(saves,{source:"cloud"}),undefined);
  assert.ok(evaluate(saves,{source:"local"}));
  assert.equal(evaluate(saves,{generationMs:1100}),undefined);
  assert.ok(evaluate(saves,{generationMs:1100,votes:{accepted:4,rejected:0}}));
  assert.equal(evaluate(saves,{generationMs:100,preferReuse:true}),undefined);
  assert.ok(evaluate(saves,{generationMs:100,preferReuse:false}));
  assert.equal(evaluate(()=>({quality:NaN})),undefined);
  const blocked=new Set([signature(raw)]);
  assert.equal(evaluate(saves,{},blocked,{finish:raw.finish,prepare:raw.prepare}),undefined);
  assert.equal(evaluate(saves,{},blocked,{prepare:raw.prepare}),undefined);
  assert.ok(evaluate(saves,{},blocked,{prepare:["another"]}));

  const {reselect}=await load("adaptive/selection");
  const narrow=p=>({work:100-4*Object.keys(p).length});
  const choice=evaluate(narrow);
  const recipe={trial:()=>5,benchmark:p=>({checks:9,quality:90,...narrow(p)})};
  const replay=(votes,preferReuse,test=context.test)=>reselect(recipe,choice,["prepare","finish"],new Set(),votes,preferReuse,test);
  assert.ok(replay(context.votes,false));
  assert.equal(replay(context.votes,true),undefined);
  assert.ok(replay({accepted:1,rejected:0},true),"a confirmed reusable method keeps its small measured gain");
  assert.equal(replay({accepted:0,rejected:1},false),undefined);
  assert.equal(replay({accepted:2,rejected:0},true,{...context.test,prepare:1,finish:1}),undefined,
    "a new partial assessment overrides old full credit even for a previously accepted cached method");
});

test("实际执行未通过时就地尝试已核验的局部方案，全部失败才回工具",async()=>{
  const {Allocator}=await load("adaptive/allocator");
  for(const partialWorks of [true,false]){
    const {endpoint,prompts}=sampleEndpoint(planning.suite,actions);
    const tried=[];
    const recipe={key:"probe",instructions:"synthetic",trial:()=>4,
      benchmark:p=>({checks:5,quality:100,work:12-2*Object.keys(p).length}),
      execute:p=>{
        const stages=Object.keys(p).length;
        tried.push(stages);
        if(stages===2||(!partialWorks&&stages===1))throw Error("synthetic execution failure");
        return stages;
      }};
    const result=await new Allocator().run("plan",planning.suite,recipe,{
      host:{assess:async()=>endpoint,blocked:()=>false},guard(){},restricted:()=>false
    });
    assert.equal(prompts.length,2,"runtime fallback must not trigger further model calls");
    assert.deepEqual(tried,partialWorks?[2,1]:[2,1,1,0]);
    assert.equal(result.allocation.mode,partialWorks?"hybrid":"tool");
    assert.equal(result.value,partialWorks?1:0);
  }
});

test("真实 Agent 使用两个独立能力通道，模型改变后复评，不泄露原输入或索引",async()=>{
  const {createServiceAgent}=await load("../serviceAgent");
  const {randomUUID}=require("node:crypto");
  const agent=createServiceAgent();
  const route=sampleEndpoint(planning.suite,actions),rank=sampleEndpoint(resources.suite,ranking);
  const engines=[];
  const host={guard(){},id:randomUUID,blocked:()=>false,sensitive:()=>false,read:async()=>({}),
    feedback:async()=>({enabled:false,items:[]}),
    resources:{checkpoint:()=>0,reset(){},collect:async()=>({index:["练习","手册","公开数据"].map((word,i)=>
      ({title:"合成样本"+word,url:"https://fixture.example/"+i,detail:"数据分析 图表实例"}))})},
    assess:async engine=>{
      engines.push(engine);
      if(engine==="planning")return route.endpoint;
      if(engine==="recommendations")return rank.endpoint;
      throw Error("unexpected engine");
    }};
  const run=req=>agent.handle(req,host);
  await run({action:"home"});
  assert.equal((await run({action:"plan",text:"专注15分钟"})).minutes,15);
  for(const text of ["不要研读课文","明天试听声轨","核验两组记录并上传"]){
    await assert.rejects(run({action:"plan",text}));
  }
  await assert.rejects(run({action:"plan",private:true,text:"研读课文"}));
  assert.deepEqual(engines,[],"no cold assessment for home, existing goals, refusals and private mode");
  const req={action:"plan",text:"请研读讲义"};
  const initial=await run(req);
  assert.equal(initial.kind,"study");
  assert.equal(initial.allocation.mode,"model");
  assert.equal((await run(req)).allocation.reused,true);
  assert.equal(route.prompts.length,2);
  route.endpoint.identity="synthetic-b";
  await run(req);
  assert.equal(route.prompts.length,4);
  const lookup={action:"resources",key:randomUUID(),kind:"compare",text:"图表 合成筛选条件"};
  const result=await run(lookup);
  assert.equal(result.allocation.mode,"model");
  assert.equal(result.items[0].title,"合成样本公开数据");
  const baseline=await createServiceAgent().handle({...lookup,key:randomUUID()},{...host,assess:undefined});
  assert.equal(baseline.items[0].title,"合成样本练习");
  assert.deepEqual(result.items.map(v=>v.url).sort(),baseline.items.map(v=>v.url).sort());
  assert.equal(rank.prompts.length,2);
  assert.doesNotMatch(JSON.stringify([route.prompts,rank.prompts]),/请研读讲义|合成筛选条件|合成样本|fixture\.example/);
});

const allRules=["trim","compact","unique","sort","number"];
const fused={prepare:[["trim","compact","unique"]],finish:["sort","number"]};
const selected={test:{prepare:2,finish:2,total:2,ms:2},source:"local",calls:2,budget:2,generationMs:2,
  votes:{accepted:0,rejected:0}};

test("31 组清单各自计量，未选规则不参与质量、收益、步骤展示和执行",async()=>{
  const [{makeServiceRecipe},{choose},{labels}]=await Promise.all(["adaptive/programs","adaptive/selection","listTool"].map(load));
  const keys=new Set(),prompts=new Set();
  const request={kind:"create",text:"  b  2 \na  12\nb 2\na  12"};
  for(let mask=1;mask<32;mask++){
    const rules=allRules.filter((_,i)=>mask&(1<<i));
    const recipe=makeServiceRecipe({...request,rules});
    const saved=makeServiceRecipe(request,rules);
    assert.equal(recipe.key,saved.key);
    assert.equal(makeServiceRecipe({...request,rules},["number"]).key,recipe.key);
    keys.add(recipe.key);
    prompts.add(recipe.instructions);
    const prep=rules.filter(rule=>allRules.indexOf(rule)<3),end=rules.filter(rule=>!prep.includes(rule));
    const stages=[...prep.length?["prepare"]:[],...end.length?["finish"]:[]];
    assert.deepEqual(recipe.activeStages,stages);
    assert.deepEqual(Object.values(recipe.stageLabels),[prep,end].filter(group=>group.length)
      .map(group=>group.map(rule=>labels[rule]).join("、")));
    const choice=choose(recipe,fused,["prepare","finish"],new Set(),selected);
    const expected=[...prep.length>1?["prepare"]:[],...end.includes("number")?["finish"]:[]];
    assert.deepEqual(recipe.candidateStages,expected,rules.join());
    assert.deepEqual(Object.keys(choice?.program??{}),expected,rules.join());
    const ref=recipe.execute({});
    assert.deepEqual(recipe.execute(choice?.program??{}),ref);
    assert.deepEqual(ref.result.rules,rules);
    assert.equal(recipe.toolOnly,expected.length===0);
    if(choice)assert.ok(choice.sample.quality===choice.tool.quality&&choice.sample.work<choice.tool.work);
  }
  assert.equal(keys.size,31);
  assert.equal(prompts.size,1,"rule-specific keys remain local");
});

test("真实 Agent 连续切换去空白、仅编号、完整方案，单个阶段不算两步自主",async()=>{
  const {createServiceAgent}=await load("../serviceAgent");
  const agent=createServiceAgent();
  const {endpoint,prompts}=sampleEndpoint(assessment.suites.create,fused);
  let connections=0;
  const host={guard(){},blocked:()=>false,id:require("node:crypto").randomUUID,sensitive:()=>false,read:async()=>{},
    feedback:async()=>({enabled:false,items:[]}),assess:async()=>{connections++;return endpoint}};
  const run=rules=>agent.handle({action:"execute",kind:"create",text:" b  2 \na 12\nb 2",rules},host);
  const trim=await run(["trim"]);
  assert.equal(trim.result.output,"b  2\na 12\nb 2");
  assert.equal(trim.allocation.mode,"tool");
  assert.equal(trim.allocation.calls,0);
  assert.equal(connections,0);
  assert.deepEqual(trim.allocation.steps.map(s=>s.name),["去除首尾空白"]);
  const number=await run(["number"]);
  assert.equal(number.result.output,"1.  b  2 \n2. a 12\n3. b 2");
  assert.equal(number.allocation.mode,"hybrid");
  assert.equal(number.allocation.reused,false);
  assert.deepEqual(number.allocation.steps.map(s=>[s.name,s.mode]),[["添加序号","model"]]);
  assert.equal(prompts.length,2);
  assert.equal((await run(["number"])).allocation.reused,true);
  const full=await run(allRules);
  assert.equal(full.result.output,"1. a 12\n2. b 2");
  assert.equal(full.allocation.mode,"model");
  assert.equal(full.allocation.reused,false);
  assert.equal(full.allocation.steps.length,2);
  assert.equal(full.allocation.calls,1,"the same model can reuse exam results but must propose for a fresh rule set");
  assert.notEqual(full.allocation.candidateId,number.allocation.candidateId);
  assert.equal(prompts.length,3);
  assert.doesNotMatch(JSON.stringify(prompts),/create-v2|b  2|a 12/);
});

test("三维布局只采纳有实质改善的阶段，研读按独立标注核对概念词",async()=>{
  const [{makeBoardRecipe},{makeServiceRecipe},{choose}]=await Promise.all(
    ["adaptive/geometry","adaptive/programs","adaptive/selection"].map(load));
  const recipe=makeBoardRecipe({preset:"custom",recipe:{style:"stack",shapes:["box","sphere","cone"]}});
  const prepare={palette:["#FFFFFF","#654321"],heights:[1,1.1]};
  const finish={scale:1,mirror:true,offset:[0]};
  const decide=p=>choose(recipe,p,["prepare","finish"],new Set(),selected);
  assert.equal(decide({finish}),undefined,"mirroring a centered stack has no visible benefit");
  assert.deepEqual(decide({prepare,finish}).program,{prepare});
  assert.equal(decide({prepare:{...prepare,palette:["#888888","#888888"]}}),undefined);
  const both={prepare,finish:{...finish,scale:1.1}};
  const improved=decide(both);
  assert.deepEqual(improved.program,both);
  assert.ok(improved.sample.quality>recipe.benchmark({prepare}).quality);
  assert.ok(recipe.execute(both)[0].size[0]>recipe.execute({prepare})[0].size[0]);
  assert.throws(()=>recipe.benchmark({finish:{...finish,scale:2}}));
  const read=makeServiceRecipe({kind:"study",text:"An asteroid orbits the Sun.\nIn winter lakes freeze."});
  const first=length=>({finish:{prefer:"first",length}});
  const weak=read.benchmark(first(1)),focused=read.benchmark(first(3));
  assert.equal(weak.checks,focused.checks);
  assert.ok(focused.quality>weak.quality);
  assert.equal(choose(read,first(1),["finish"],new Set(),selected),undefined);
  assert.ok(choose(read,first(3),["finish"],new Set(),selected));
});
