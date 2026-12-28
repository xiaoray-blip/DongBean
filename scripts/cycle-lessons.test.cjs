"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");

const source=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service/cycle/lab"),contents:[
    'export {ResearchProgram} from "./program";',
    'export {Lessons} from "./lessons";',
    'export {PlatformService} from "../../platform/platform";'
  ].join("\n")},
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",source)(mod,require);
const {ResearchProgram,Lessons}=mod.exports;
const context=(extra={})=>({
  sample:{accepted:3,dismissed:0,failed:0,days:3},version:7,goalVersion:5,origin:"design",
  expectedViews:2,deliveredViews:2,execution:"verified",firstMs:360,finishMs:1360,
  elapsedMs:75,available:24,load:0,...extra
});
function fixture(){
  const jobs=new Map();
  let now=0,day="today",authorized=true;
  const scheduler={
    defer(key,p,callback){assert.equal(p,4);jobs.set(key,callback)},
    cancel(key){jobs.delete(key)}
  };
  const lab=new ResearchProgram(scheduler,"task",()=>now,()=>day);
  function step(){
    const work=jobs.get("task");
    jobs.delete("task");
    work?.(new AbortController().signal);
  }
  return {lab,jobs,step,
    start:(input=context(),train=false)=>lab.start("continuity",train,()=>authorized,input),
    allow(value){authorized=value},advance(){day="tomorrow"},expire(){now+=12000},
    finish(){
      for(let i=0;i<20&&jobs.size;i++)step();
      assert.equal(jobs.size,0);
      assert.equal(lab.status()?.state,"finished");
      return lab.status();
    }
  };
}

test("E1、S、SYS 与 X 的有效证据实际改变首个调度方向，报告只返回固定原因",()=>{
  for(const [change,first,factor] of [
    [{}, "RE4"],
    [{deliveredViews:1,execution:"partial"},"RE3","coverage"],
    [{expectedViews:3,deliveredViews:3},"RE8","many-views"],
    [{available:48},"RE9","large-catalog"],
    [{elapsedMs:361},"RE5","first-response"],
    [{elapsedMs:1361},"RE2","over-budget"],
    [{available:2},"RE3","limited-tools"],
    [{load:0.7},"RE2","pressure"],
    [{origin:"undo"},"RE7","revision"],
    [{competition:"rejected"},"RE9","rejected"],
    [{competition:"opportunity"},"RE6","opportunity"]
  ]){
    const f=fixture(),report=f.start(context(change));
    assert.equal(new Set(report.priority).size,9);
    assert.equal(report.priority[0],first);
    if(factor)assert.deepEqual(report.factors,[factor]);
    report.priority[0]="RE1";
    f.step();
    assert.equal(f.lab.status().findings[0].engine,first);
    assert.doesNotMatch(JSON.stringify(f.lab.status()),/sample|goalVersion|elapsedMs|accepted|candidate|values/);
    f.lab.stop();
  }
});

test("先检查权限，再检查问题、完整性及附加字段，拒绝时不保留本轮或上一轮",()=>{
  const f=fixture();
  f.start();f.finish();
  f.allow(false);
  assert.equal(f.start(new Proxy({},{getPrototypeOf(){throw Error("不应读取")}})),undefined);
  f.allow(true);
  assert.deepEqual(f.start().factors,[]);
  const getter=context();Object.defineProperty(getter,"available",{get(){throw Error("不应读取")}});
  for(const value of [getter,context({note:"正文"}),context({elapsedMs:NaN}),context({goalVersion:8}),
    context({execution:"failed"}),context({deliveredViews:3}),context({deliveredViews:0}),
    context({firstMs:2000}),context({available:-1}),context({load:Infinity}),
    context({origin:"untrusted"}),context({competition:"installed"}),
    context({sample:{accepted:1,failed:0,dismissed:0,days:1}}),
    context({sample:{accepted:0,failed:3,dismissed:0,days:3}}),
    context({sample:{accepted:3,failed:0,dismissed:0,days:3,body:"正文"}})]){
    assert.equal(f.start(value),undefined);
    assert.equal(f.lab.status(),undefined);
    assert.equal(f.jobs.size,0);
  }
});

test("独立回流筛选拒绝伪造分数、超时、授权拒绝、训练权重和未完成的重试",()=>{
  const bank=new Lessons(),order=["RE4","RE7","RE3","RE6","RE8","RE9"];
  const plan=()=>bank.plan("continuity",context(),order,"today");
  const dev={before:0,after:4,total:5};
  const pass={engine:"RE4",verdict:"passed",round:1,dev,test:dev,ms:1};
  plan();
  bank.settle([{...pass,engine:"RE1"},{...pass,verdict:"blocked"},{...pass,verdict:"retry"},
    {...pass,ms:45},{...pass,test:{...dev,after:9}},{...pass,dev:{...dev,raw:"正文"}},
    {...pass,body:"正文"},{...pass,verdict:"passed",test:undefined}]);
  assert.deepEqual(plan().factors,[]);
  for(const [finding,factor,first] of [
    [pass,"verified-method","RE8"],
    [{...pass,verdict:"declined",test:undefined},"verification-gap","RE9"],
    [{...pass,verdict:"no-gain",dev:{...dev,after:0},test:undefined},"no-gain","RE6"]
  ]){
    bank.settle([finding,finding]);
    assert.deepEqual(plan().factors,[factor]);
    assert.equal(plan().priority[0],first);
  }
});

test("完整的技术验证影响下一轮，普通前台抢占不继承训练权，作用域改变后失效",()=>{
  const f=fixture();
  f.start(context(),true);
  const completed=f.finish();
  assert.ok(completed.verified.length>0);
  f.lab.interrupt();
  assert.equal(f.lab.status(),undefined);
  assert.deepEqual(f.lab.recheck(new AbortController().signal,true),[]);
  const next=f.start();
  assert.ok(next.factors.includes("verified-method"));
  assert.notDeepEqual(next.priority,completed.priority);
  assert.equal(f.finish().findings.find(x=>x.engine==="RE1").verdict,"blocked");
  assert.deepEqual(f.start(context({version:8})).factors,[]);
  f.finish();
  assert.deepEqual(f.start(context({version:8,goalVersion:8})).factors,[]);
  f.finish();f.advance();
  assert.equal(f.lab.status(),undefined);
  assert.deepEqual(f.start().factors,[]);
  f.finish();f.lab.stop();
  assert.deepEqual(f.start().factors,[]);
  assert.deepEqual(fixture().start().factors,[]);
});

test("中止、撤权和超时均不发布迟到的试验或证据",()=>{
  const f=fixture();
  f.start();f.step();f.lab.interrupt();
  assert.deepEqual(f.start().factors,[]);
  f.finish();
  f.start();const late=f.jobs.get("task");
  f.allow(false);f.step();
  assert.equal(f.lab.status(),undefined);
  f.allow(true);assert.deepEqual(f.start().factors,[]);
  late(new AbortController().signal);
  assert.equal(f.lab.status().findings.length,0);
  f.finish();f.start();f.step();f.expire();
  assert.equal(f.lab.status().state,"expired");
  assert.deepEqual(f.lab.recheck(new AbortController().signal,true),[]);
  assert.deepEqual(f.start().factors,[]);
});

test("平台入口只将已获准的同类竞争结果归因到本次实验，拒绝与机会改变调度",async t=>{
  const {randomUUID}=require("node:crypto");
  let reason="rejected";
  const scheduler={load:()=>0,cancel(){},defer(){}};
  const service=new mod.exports.PlatformService(scheduler,kind=>kind==="create"?reason:undefined);
  t.after(()=>service.reset());
  const profile={paused:false,persistent:true,level:4,actions:{},research:true,researchSample:context().sample};
  const host={guard(){},blocked:()=>false,foreground:()=>true,id:randomUUID,sensitive:()=>false,
    async read(){return {}},async feedback(){return {platform:structuredClone(profile)}}};
  const taskId=randomUUID();
  const send=(event,args)=>service.handle({action:"platform",event,taskId,...args},
    host,{guard(){},restricted:()=>false});
  const {design}=await send("design",{goal:"逐行去重"});
  const {version}=design;
  const {cycle}=await send("run",{version,inputs:{[design.fields[0].id]:"private-material\nprivate-material"}});
  assert.equal(cycle.depth,"deep");
  const ticket={version,runId:cycle.runId};
  const initial=await send("study",ticket);
  assert.ok(initial.study.factors.includes("rejected"));
  assert.doesNotMatch(JSON.stringify(initial.study),/private-material/);
  await send("studyStop",ticket);
  reason="opportunity";
  const second=await send("study",ticket);
  assert.ok(second.study.factors.includes("opportunity"));
  assert.notDeepEqual(second.study.priority,initial.study.priority);
  await send("studyStop",ticket);
  profile.research=false;
  await assert.rejects(send("study",ticket));
});
