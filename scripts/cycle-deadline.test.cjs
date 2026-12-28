"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");

// Supply a monotonic clock only to this in-memory module. No sleeps or
// process-wide clock patches, so synchronous work can outlast its timer.
const src=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
    'export {TaskCycle,decide} from "./cycle/decision";',
    'export {LocalResearch} from "./cycle/research";',
    'export {edges,improvements} from "./platform/improve";',
    'export {PlatformService} from "./platform/platform";'
  ].join("\n")},
  external:["*?worker&inline"],write:false,bundle:true,format:"cjs",platform:"node"
}).outputFiles[0].text;
const load=new Function("module","require","performance",src);
function fixture(count=2){
  const clock={at:0,now(){return this.at}},mod={exports:{}};
  load(mod,require,clock);
  const d={version:1,title:"排序",summary:"逐行排序",
    fields:[{id:"input",label:"材料",type:"textarea",required:true}],
    steps:[{id:"s",label:"排序",op:"local.sort",from:["input"]}],
    views:[{id:"v",label:"已排序",from:"s",type:"list"}]};
  const state={paused:false,ignored:new Set(),runs:1},catalog=new Map(),profiles=new Map();
  const outputs={s:"A\nA\nB"},runs=[],verified=[];
  const add=(id,plot=false)=>{
    const capability={id,label:id,op:id,domain:plot?"overview":"data",available:true,
      permission:"local",input:plot?"numbers":"lines",output:plot?"chart":"lines"};
    catalog.set(id,{capability,run(){runs.push(id);return plot?"类别\n1\n2":"A\nB"},
      verify(){verified.push(id);return true}});
    profiles.set(id,{level:4,paused:false,persistent:true,actions:{}});
  };
  add("local.sort");
  for(let i=0;i<count;i++)add("plot"+i,true);
  add("clean");
  const {edges,improvements,decide}=mod.exports;
  const plan=decide(d,0,false,false,0);
  const queue=(rank,expired,prepared)=>edges(d,catalog,{outputs},new Set(),state,undefined,prepared,rank,expired);
  const trial=(list,expired,signal=new AbortController().signal)=>
    improvements(d,state,catalog,list,profiles,signal,expired);
  return {...mod.exports,clock,d,state,catalog,profiles,runs,verified,outputs,plan,queue,trial};
}

test("首次响应扣除已耗时间，复用、紧急与负载均不透支时限",()=>{
  const {clock,d,plan,decide}=fixture();
  assert.equal(plan.optional(0).ms,70);
  assert.equal(plan.optional(1).ms,36);
  const urgent=decide(d,0,true,true,0,1);
  clock.at=49;
  assert.equal(urgent.optional(0).ms,1);
  clock.at=50;
  assert.equal(urgent.optional(0).ms,0);
  clock.at=326;
  const window=plan.optional(0);
  assert.equal(window.ms,4);
  clock.at=329.99;
  assert.equal(window.expired(),false);
  clock.at=330;
  assert.equal(window.expired(),true);
  assert.equal(plan.optional(0).ms,0);
  assert.equal(plan.finishExpired(),false);
});

test("首次交付后可准备端口，完成时限到期则舍弃索引且保留按需路径",()=>{
  const {clock,TaskCycle,d,catalog,plan,queue}=fixture();
  const jobs=[];
  const cycle=new TaskCycle("unit",{defer:(_,priority,task)=>jobs.push({priority,task}),cancel(){}});
  const prepare=()=>cycle.prepare(d,catalog,()=>false,2,plan.finishExpired);
  const signal=new AbortController().signal;
  clock.at=350;
  prepare();
  assert.equal(jobs[0].priority,2);
  jobs.shift().task(signal);
  assert.ok(cycle.prepared(catalog));
  const warm=queue(undefined,undefined,cycle.prepared(catalog));
  cycle.reset();
  prepare();
  clock.at=1080;
  jobs.shift().task(signal);
  assert.equal(cycle.prepared(catalog),undefined);
  assert.deepEqual(queue(),warm);
  prepare();
  assert.equal(jobs.length,0);
});

test("过期时中断候选扫描与后续试算，先完成的候选也不再返回",async()=>{
  const f=fixture(),{expired}=f.plan.optional(0);
  const list=f.queue();
  assert.ok(await f.trial(list.slice(0,1),expired));
  f.runs.length=f.verified.length=0;
  f.catalog.get("plot1").run=()=>{f.runs.push("plot1");f.clock.at=70;return "类别\n1\n2"};
  assert.equal(await f.trial(list,expired),undefined);
  assert.deepEqual(f.runs,["plot0","plot1"]);
  assert.deepEqual(f.verified,["plot0"]);
  assert.equal(await f.trial(list,expired),undefined);
  assert.equal(f.runs.length,2);
  assert.deepEqual(f.outputs,{s:"A\nA\nB"});
  assert.equal(f.d.steps.length,1);
  const g=fixture(),window=g.plan.optional(0);
  let ranked=0;
  assert.deepEqual(g.queue(({weight})=>{ranked++;g.clock.at=71;return weight},window.expired),[]);
  assert.equal(ranked,1);
});

test("末项同步验证或评分耗尽时限则撤销建议，显式取消仍生效",async()=>{
  for(const phase of ["verify","score"]){
    const f=fixture(0),{expired}=f.plan.optional(0);
    if(phase==="verify")f.catalog.get("clean").verify=()=>{f.clock.at=70;return true};
    else Object.defineProperty(f.profiles.get("clean"),"persistent",{get(){f.clock.at=70;return true}});
    const list=f.queue();
    assert.equal(await f.trial(list,expired),undefined);
    assert.equal(f.clock.at,70);
    await assert.rejects(f.trial(list,expired,AbortSignal.abort()),{name:"AbortError"});
  }
});

test("验证晋级后先排序再限 24 项和 10 次，保留原权重门槛与禁用项",async()=>{
  const f=fixture(24),agent=new f.LocalResearch();
  const rank=agent.rank.bind(agent),baseline=f.queue();
  assert.equal(baseline.length,24);
  assert.equal(baseline.some(x=>x.cap.id==="clean"),false);
  assert.deepEqual(f.queue(rank),baseline);
  agent.observe({accepted:3,dismissed:0,failed:0,days:3},true);
  agent.run(new AbortController().signal);
  const list=f.queue(rank);
  assert.equal(list.length,24);
  assert.equal(list[0].cap.id,"clean");
  assert.ok(list[0].priority>list[0].weight);
  const {expired}=f.plan.optional(0);
  assert.ok(await f.trial(list,expired));
  assert.equal(f.runs[0],"clean");
  assert.equal(f.runs.length,10);
  // Discovery at level two scores 62. One point of gain and one of
  // relevance fall short even when an admitted model adds four points.
  Object.assign(f.catalog.get("clean").capability,{output:"table",domain:"overview"});
  f.profiles.get("clean").level=2;
  const low={...list[0],goal:"discovery",weight:1,priority:5};
  assert.equal(await f.trial([low],expired),undefined);
  const eligible=await f.trial([{...low,weight:3}],expired);
  assert.equal(eligible.assessment.score,62);
  f.state.ignored.add("clean");
  assert.deepEqual(f.queue(rank),baseline);
});

test("排序和时限均不能授权试跑沙箱，也不能覆盖暂停或负反馈",async()=>{
  const f=fixture(0),{expired}=f.plan.optional(0);
  const cap=f.catalog.get("clean").capability,profile=f.profiles.get("clean");
  cap.permission="sandbox";
  profile.actions.clean={accepted:1,dismissed:0,failed:0,days:1};
  const list=f.queue();
  assert.ok(await f.trial(list,expired));
  profile.paused=true;
  assert.equal(await f.trial(list,expired),undefined);
  profile.paused=false;
  profile.actions.clean.dismissed=1;
  assert.equal(await f.trial(list,expired),undefined);
  assert.deepEqual(f.runs,[]);
});

test("同步上下文、偏好读取超时时不再发起请求，已核验结果仍可确认",async t=>{
  for(const late of ["none","context","profile"]){
    const {clock,d,PlatformService}=fixture(),service=new PlatformService(),taskId=randomUUID();
    t.after(()=>service.reset());
    const reads=[],completed=[];
    const host={guard(){},blocked:()=>false,sensitive:()=>false,foreground:()=>true,id:randomUUID,
      platform:{load:async()=>d},
      read:async()=>{if(late==="context")clock.at+=70;return {}},
      feedback:async req=>{
        if(req.event==="complete")completed.push(req.capability);
        if(req.event==="read"){
          reads.push(req.capability);
          if(late==="profile")clock.at+=70;
        }
        return {platform:{level:4,persistent:true,paused:false,actions:{}}};
      }};
    const send=(event,args)=>service.handle({taskId,event,action:"platform",...args},
      host,{guard(){},restricted:()=>false});
    const {design:{version}}=await send("load",{moduleId:randomUUID()});
    const result=await send("run",{version,inputs:{input:"B\nA\nA"}});
    assert.equal(result.verified,true);
    assert.deepEqual(result.outputs,{s:"A\nA\nB"});
    assert.deepEqual(completed,["local.sort"]);
    assert.equal(result.cycle.outcome,"unknown");
    if(late==="none"){
      assert.ok(reads.length>1);
      assert.ok(result.suggestion);
    }else{
      assert.equal(reads.length,late==="context"?0:1);
      assert.equal(result.suggestion,undefined);
      assert.equal((await send("inspect")).suggestion,undefined);
    }
    const confirmed=await send("satisfied",{version,runId:result.cycle.runId});
    assert.equal(confirmed.cycle.outcome,"met");
  }
});
