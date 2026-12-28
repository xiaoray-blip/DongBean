"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");

const moduleSource=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
    'export {decide} from "./cycle/decision";',
    'export {ResultCache} from "./cycle/cache";',
    'export {DeliveryPause,ExecutionWindow} from "./cycle/window";',
    'export {PlatformService} from "./platform/platform";',
    'export {execute} from "./platform/execute";',
    'export {improvements} from "./platform/improve";',
    'export {localTransforms} from "./platform/registry";'
  ].join("\n")},
  write:false,bundle:true,platform:"node",format:"cjs",external:["*?worker&inline"]
}).outputFiles[0].text;
const load=new Function("module","require","performance",moduleSource);
function fixture(){
  const clock={at:0,now(){return this.at}},mod={exports:{}};
  load(mod,require,clock);
  const {localTransforms,decide,execute,ResultCache}=mod.exports;
  const catalog=localTransforms(),cache=new ResultCache(),events=[],hits=[];
  const step=(id,op,from="input")=>({id,label:id,op:"local."+op,from:[from]});
  const view=from=>({id:"v_"+from,label:from,from,type:"list"});
  const d={title:"分支处理",summary:"逐项核验",version:1,
    fields:[{id:"input",type:"textarea",label:"材料",required:true}],
    steps:[step("visible","upper"),step("ancestor","lower"),step("hidden","trim"),
      step("next","sort","hidden"),step("later","unique","ancestor")],
    views:["visible","ancestor","next","later"].map(view)};
  const taskId=randomUUID(),inputs={input:"B\nA\nA"},controller=new AbortController();
  const run=(allowPartial=true,patch={})=>execute(d,
    {action:"platform",event:"run",version:1,taskId,inputs,allowPartial,...patch},catalog,
    {signal:controller.signal,guard(){},observed:cap=>events.push(cap.id),reused:()=>hits.push(1),
      window:decide(d,clock.at,false,false,0).window,cache});
  return {...mod.exports,d,catalog,clock,events,hits,run,taskId,inputs,controller,cache};
}

test("D15–D17 只交付与所有待办分支都独立的可见结果，不提交缓存或完成证据",async()=>{
  const f=fixture();
  f.catalog.get("local.trim").verify=()=>{f.clock.at=2200;return true};
  await assert.rejects(f.run(),error=>{
    assert.ok(error instanceof f.DeliveryPause);
    assert.equal(error.remaining,2);
    assert.deepEqual(error.partial.outputs,{visible:"B\nA\nA"});
    assert.deepEqual(error.partial.checks.map(c=>c.id),["visible"]);
    return true;
  });
  assert.deepEqual(f.events,[]);
  delete f.catalog.get("local.trim").verify;
  assert.equal((await f.run()).verified,true);
  assert.equal(f.hits.length,0);
  f.cache.reset();
});

test("D16 首次响应后仍可补足，只有临近完成时限且允许独立交付才提前暂停",async()=>{
  for(const [time,split,pause] of [[451,true,false],[2199,false,false],[2199,true,true]]){
    const f=fixture();
    f.catalog.get("local.trim").verify=()=>{f.clock.at=time;return true};
    if(pause)await assert.rejects(f.run(split),f.DeliveryPause);
    else assert.equal((await f.run(split)).checks.length,5);
    f.cache.reset();
  }
});

test("D18–D19 缺少许可或没有独立分支时停止，显式中止优先于拆分",async()=>{
  for(const mode of ["denied","dependent","cancel"]){
    const f=fixture();
    if(mode==="dependent")f.d.steps[3].from.push("visible"),f.d.steps[3].op="local.join";
    f.catalog.get("local.trim").verify=()=>{
      f.clock.at=2250;
      if(mode==="cancel")f.controller.abort();
      return true;
    };
    await assert.rejects(f.run(mode!=="denied"),error=>{
      if(mode==="cancel")assert.equal(error.name,"AbortError");
      else assert.ok(error instanceof f.DeliveryPause);
      assert.equal(error.partial,undefined);
      return true;
    });
  }
});

test("越过时限的末步仍须核验，所有命中仍走校验器，真实宿主只执行一次",async()=>{
  const f=fixture();
  let verified=0;
  f.catalog.get("local.unique").verify=()=>{verified++;f.clock.at+=2500;return true};
  assert.equal((await f.run()).verified,true);
  f.catalog.get("local.upper").verify=()=>{f.clock.at+=2500;return true};
  assert.equal((await f.run()).verified,true);
  assert.equal(verified,2);
  assert.equal(f.hits.length,5);
  f.cache.reset();
  let calls=0;
  f.catalog.set("host.example",{capability:{...f.catalog.get("local.lower").capability,
    id:"host.example",permission:"sandbox"},run([text]){calls++;return text}});
  f.d.steps[1].op="host.example";
  // A host started inside its budget can finish once, including its local
  // tail, even if the confirmation or host work runs past the deadline.
  f.catalog.get("local.upper").verify=()=>true;
  f.catalog.get("host.example").verify=()=>{f.clock.at+=2500;return true};
  assert.equal((await f.run()).verified,true);
  assert.equal(calls,1);
  f.cache.reset();
});

test("正式平台的限时暂停没有成功凭据、失败归因或可采纳的建议",async t=>{
  const f=fixture(),service=new f.PlatformService(),journal=[];
  t.after(()=>service.reset());
  // Advance the isolated clock at a real execution boundary, independent of
  // incidental clock reads by the registry or cache.
  const before=f.ExecutionWindow.prototype.before;
  f.ExecutionWindow.prototype.before=function(...args){
    if(args[4].length===3)f.clock.at+=2500;
    return before.apply(this,args);
  };
  const host={id:randomUUID,guard(){},foreground:()=>true,blocked:()=>false,sensitive:()=>false,
    platform:{load:async()=>f.d},feedback:async req=>{journal.push(req.event);return {}}};
  const send=(event,patch)=>service.handle({taskId:f.taskId,action:"platform",event,...patch},host,
    {guard(){},restricted:()=>false});
  const {design:{version}}=await send("load",{moduleId:randomUUID()});
  journal.length=0;
  const result=await send("run",{version,inputs:f.inputs,allowPartial:true});
  assert.equal(result.ok,false);
  assert.equal(result.verified,false);
  assert.equal(result.partial,true);
  assert.deepEqual(result.outputs,{visible:"B\nA\nA"});
  assert.equal(result.cycle.outcome,"stopped");
  assert.equal(result.cycle.runId,undefined);
  assert.equal(result.suggestion,undefined);
  assert.deepEqual(journal,[]);
});

async function compare(cost,rejectFirst=false){
  const f=fixture(),{d,catalog}=f,source=catalog.get("local.upper").capability;
  d.steps.length=d.views.length=1;
  const profiles=new Map(),runs=[];
  const queue=[5,5,6].map((weight,i)=>{
    const cap={...source,id:"extra"+i};
    profiles.set(cap.id,{level:4,persistent:true,paused:false,actions:{}});
    catalog.set(cap.id,{capability:cap,
      run(){runs.push(i);f.clock.at+=cost;return "B\nA"},verify:()=>i>0||!rejectFirst});
    return {cap,source,from:"visible",text:"B\nA\nA",goal:"experience",weight,priority:weight};
  });
  const {comparison,expired}=f.decide(d,0,false,false,0).optional(0);
  const best=await f.improvements(d,{runs:1},catalog,queue,profiles,f.controller.signal,expired,comparison);
  return {runs,selected:best?.cap.id};
}

test("D8–D12 实际试算后比较边际收益，跳过平局和高等待成本，低成本时接受更优候选",async()=>{
  assert.deepEqual(await compare(0.5),{runs:[0,2],selected:"extra2"});
  assert.deepEqual(await compare(8),{runs:[0],selected:"extra0"});
  assert.deepEqual(await compare(0.5,true),{runs:[0,1,2],selected:"extra2"});
});

test("D11 不给慢候选重新计时，预计来不及则提前取优，真正迟到的建议不发布",async()=>{
  assert.deepEqual(await compare(60),{runs:[0],selected:"extra0"});
  assert.deepEqual(await compare(70),{runs:[0],selected:undefined});
});

test("首次响应预算用完且总预算尚有空间，仅先交付独立视图一次并继续完成其余步骤",async()=>{
  for(const allowPartial of [true,false]){
    const f=fixture(),stages=[];
    f.catalog.get("local.lower").verify=()=>{f.clock.at=550;return true};
    const result=await f.execute(f.d,{action:"platform",event:"run",version:1,taskId:f.taskId,inputs:f.inputs,
      progressId:randomUUID(),allowPartial},f.catalog,{signal:f.controller.signal,guard(){},observed(){},
      window:f.decide(f.d,0,false,false,0).window,progress:part=>{
        stages.push(structuredClone(part.outputs));part.outputs.visible="changed";part.checks.length=0;
      }});
    assert.deepEqual(stages,allowPartial?[{visible:"B\nA\nA"}]:[]);
    assert.equal(result.outputs.visible,"B\nA\nA");
    assert.equal(result.checks.length,5);
    assert.equal(result.verified,true);
  }
});

test("T7 仅运行过纯计算时，过期不能首次启动宿主，显式重试才可执行",async()=>{
  for(const split of [true,false]){
    const f=fixture();
    let calls=0;
    f.catalog.set("host.example",{capability:{...f.catalog.get("local.lower").capability,
      id:"host.example",permission:"sandbox"},run([text]){calls++;return text}});
    f.d.steps[1].op="host.example";
    f.catalog.get("local.upper").verify=()=>{f.clock.at+=2500;return true};
    await assert.rejects(f.run(split),error=>error instanceof f.DeliveryPause&&error.partial===undefined&&error.remaining===4);
    assert.equal(calls,0);
    assert.deepEqual(f.hits,[]);
    f.catalog.get("local.upper").verify=()=>true;
    assert.equal((await f.run(split)).verified,true);
    assert.equal(calls,1);
    f.cache.reset();
  }
});
