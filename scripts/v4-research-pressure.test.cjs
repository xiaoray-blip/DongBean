"use strict";
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {build}=require("esbuild");

// Instrument inference and the last workflow/ranking recheck. The admitted
// weights, private READY table, consent checks and release identities remain real.
let load;
before(async()=>{
  const root=resolve(__dirname,"../src/lib/service");
  const real=resolve(root,"cycle/lab/methods.ts");
  const source=await build({
    stdin:{resolveDir:root,contents:[
      'export {TaskCycle} from "./cycle/decision";',
      'export {PlatformService} from "./platform/platform";',
      'export {project} from "./cycle/research/admission";',
      'export * from "./cycle/research/pressure";',
      'export {experiment} from "./cycle/lab/engines";',
      'export {referencePressure} from "./cycle/lab/methods";'
    ].join("\n")},
    plugins:[{name:"observe-inference",setup(api){
      api.onResolve({filter:/^\.\/(?:verify|workflow)$/},args=>{
        if(/[\\/]research[\\/]index\.ts$/.test(args.importer))return {path:args.path.slice(2),namespace:"consumer"};
      });
      api.onLoad({filter:/.*/,namespace:"consumer"},args=>{
        const path=JSON.stringify(resolve(root,"cycle/research",args.path+".ts"));
        const op=args.path==="verify"?"verify":"admitRecipe";
        return {resolveDir:root,contents:[
          'import * as impl from '+path+';',
          'export * from '+path+';',
          'export function '+op+'(...args){',
          ' if(trace.drop==="'+args.path+'")args[1]=undefined;',
          ' const result=impl.'+op+'(...args);',
          ' if(trace.drop==="regression"&&"'+op+'"==="verify")return {control:{...result.control,regressions:1}};',
          ' return result;',
          '}'
        ].join("\n")};
      });
      api.onResolve({filter:/^\.\.\/lab\/methods$/},args=>{
        if(/(?:pressure|runtime)\.ts$/.test(args.importer))return {path:"cost",namespace:"instrument"};
      });
      api.onLoad({filter:/.*/,namespace:"instrument"},()=>({resolveDir:root,contents:[
        'import * as impl from '+JSON.stringify(real)+';',
        'export * from '+JSON.stringify(real)+';',
        'export function infer(nodes,x,y){',
        ' if(trace.active)trace.calls++;',
        ' if(trace.fail)throw Error("inference unavailable");',
        ' return impl.infer(nodes,x,y)+Number(trace.corrupt);',
        '}',
        'export function referencePressure(x,y){',
        ' if(trace.active)trace.references++;',
        ' return impl.referencePressure(x,y);',
        '}'
      ].join("\n")}));
    }}],
    external:["*?worker&inline"],write:false,bundle:true,platform:"node",format:"cjs"
  });
  load=new Function("module","require","trace","performance",source.outputFiles[0].text);
});
function fixture(){
  const m={exports:{}},trace={calls:0,references:0,active:false,corrupt:false};
  load(m,require,trace,{now:()=>0});
  const jobs=new Map();
  const scheduler={cancel:key=>jobs.delete(key),load:()=>0,defer(key,priority,work){
    jobs.set(key,{priority,work});return true;
  }};
  const drain=()=>{
    for(let i=0;i<25;i++){
      const key=[...jobs.keys()].find(x=>x.startsWith("lab:"));
      if(!key)return;
      const job=jobs.get(key);jobs.delete(key);
      assert.equal(job.priority,4);
      job.work(new AbortController().signal);
    }
    assert.fail("超出研究预算");
  };
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  const profile={persistent:true,paused:false,level:4,research:true,researchSample:sample,actions:{flow:sample}};
  const context={sample,version:3,goalVersion:2,origin:"load",execution:"verified",
    expectedViews:1,deliveredViews:1,elapsedMs:15,firstMs:150,finishMs:850,available:18,load:0};
  return {trace,scheduler,drain,profile,context,...m.exports};
}
function study(){
  const f=fixture();
  const cycle=new f.TaskCycle(randomUUID(),f.scheduler);
  cycle.lab.start("continuity",false,()=>true,f.context);
  f.drain();
  assert.ok(cycle.lab.status().verified.includes("RE2"));
  const offer=cycle.beginRun(3,2);
  assert.ok(offer);
  f.trace.active=true;
  const use=(other=cycle,ticket=offer)=>other.learn(f.profile,()=>false,ticket);
  return {...f,cycle,offer,use};
}

test("X3 复验两个互斥场景，只有同一版本的重复计价获益，错场景、复制或重放不能取走查表资格",()=>{
  const f=fixture();
  const register=()=>{
    const candidate=f.experiment("RE2",1,new AbortController().signal,false).candidate;
    const method=f.project("RE2","continuity",candidate,false);
    return Object.freeze({version:7,method});
  };
  const release=register();
  assert.equal(f.pressurePreference(release),undefined);
  assert.equal(f.competePressure(structuredClone(release),"continuity",()=>true),undefined);
  const preference=f.competePressure(release,"continuity",()=>true);
  assert.deepEqual(preference,{version:7,mode:"conditional",checked:289,passes:2,
    units:3,referenceUnits:7,denseReads:289*56,compactReads:289*24,preparedReads:289*16});
  assert.equal(f.pressurePreference(release),preference);
  assert.ok(Object.isFrozen(preference));
  assert.doesNotMatch(JSON.stringify(preference),/nodes|grid|values|text/);
  assert.equal(f.claimPressure(release,"exact"),undefined);
  assert.equal(f.claimPressure(Object.freeze({...release}),"continuity"),undefined);
  const plan=f.claimPressure(release,"continuity");
  assert.equal(plan.estimate(16,16).reused,false);
  assert.equal(plan.estimate(16,16).reused,true);
  assert.equal(plan.estimate(16,17),undefined);
  assert.equal(f.claimPressure(release,"continuity"),undefined);
  f.discardPressure(release);
  assert.equal(f.pressurePreference(release),undefined);
  assert.equal(plan.estimate(16,16),undefined);
  assert.equal(f.competePressure(release,"continuity",()=>true),undefined);
  let live=0;
  const cancelled=register();
  assert.equal(f.competePressure(cancelled,"continuity",()=>++live<2),undefined);
  assert.equal(f.claimPressure(cancelled,"continuity"),undefined);
  const corrupt=register();
  f.trace.corrupt=true;
  assert.equal(f.competePressure(corrupt,"continuity",()=>true),undefined);
  assert.equal(f.pressurePreference(corrupt),undefined);
});

test("289 种负载跨三轮 867 次实际计价，首次推理 289 次，重复 578 次不再调用精简预测器",()=>{
  const f=study();f.use();
  const live=f.cycle.runtime();
  assert.equal(live.cost(1,24001),0);
  assert.equal(live.cost(NaN,50),0);
  for(let pass=0;pass<3;pass++){
    for(let x=0;x<17;x++)for(let y=0;y<17;y++){
      const charge=Math.min(4,Math.floor(f.referencePressure(x,y)/48));
      assert.equal(live.cost(x/16,y*1500),charge);
    }
    assert.equal(f.trace.calls,289);
    assert.equal(f.trace.references,1);
  }
  assert.deepEqual(live.application().inference,{calls:289,units:3,referenceUnits:7,reused:578,avoidedUnits:1734});
  const later=study();later.use();
  assert.equal(later.cycle.runtime().cost(1,24000),4);
  assert.equal(later.trace.calls,1);
  f.cycle.reset();
  assert.equal(live.cost(1,24000),0);
  assert.equal(live.application(),undefined);
  assert.equal(later.cycle.runtime().cost(1,24000),4);
  assert.equal(later.trace.calls,1);
});

test("跨真实任务、统计窗口变化、停止和重新运行均无法复用旧 RE2 结果",()=>{
  const f=study();
  const other=new f.TaskCycle(randomUUID(),f.scheduler);
  f.use(other);assert.equal(other.runtime(),undefined);
  f.use(f.cycle,structuredClone(f.offer));assert.equal(f.cycle.runtime(),undefined);
  f.use();
  const local=f.cycle.runtime();
  assert.equal(local.cost(1,24000),4);
  f.cycle.beginRun(3,2);
  assert.equal(local.cost(1,24000),0);
  const changed=study();
  changed.profile.researchSample={...changed.context.sample,accepted:5,days:5};
  changed.use();
  assert.equal(changed.cycle.runtime(),undefined);
  const stopped=study();stopped.use();
  const run=stopped.cycle.runtime();
  run.cost(1,24000);
  stopped.cycle.stopResearch();
  assert.equal(run.cost(1,24000),0);
});

test("Q7 精简计价与准入结果失配时单项撤销，按原网络计价，保留表格能力并反馈一次失败",()=>{
  const f=study();f.use();
  const run=f.cycle.runtime();
  const prior=run.inventory();
  assert.ok(prior.revisions.RE2>0);
  assert.ok(Object.isFrozen(prior)&&Object.isFrozen(prior.revisions));
  assert.equal(run.cost(0,0),0);
  assert.equal(run.cost(0,100),0);
  assert.equal(run.application().inference.reused,1);
  f.trace.corrupt=true;
  assert.equal(run.cost(1,24000),4);
  assert.equal(f.trace.calls,2);
  const after=run.inventory();
  assert.equal(after.revisions.RE2,undefined);
  assert.ok(prior.revisions.RE2>0);
  assert.equal(after.revisions.RE6,prior.revisions.RE6);
  assert.equal(run.application(),undefined);
  // The original cached cell cannot be used after failure.
  assert.equal(run.cost(0,0),0);
  assert.equal(run.cost(1,24000),4);
  assert.equal(f.trace.calls,2);
  assert.equal(f.trace.references,4);
  run.table("列\t量\n甲\t5",()=>false);
  assert.equal(run.application().tsv.bytes,Buffer.byteLength("列\t量\n甲\t5"));
  assert.equal(run.application().inference,undefined);
  const next=f.cycle.lab.start("continuity",false,()=>true,f.context);
  const other=study();other.use();
  other.cycle.runtime().cost(0,0);
  other.cycle.runtime().table("列\t量\n甲\t5",()=>false);
  const control=other.cycle.lab.start("continuity",false,()=>true,other.context);
  assert.ok(next.priority.indexOf("RE9")<control.priority.indexOf("RE9"));
  assert.ok(next.priority.indexOf("RE2")>control.priority.indexOf("RE2"));
  assert.equal(next.factors.filter(x=>x==="live-failure").length,1);
  assert.ok(next.factors.includes("live-match")); // RE6 still matched.
  assert.ok(!control.factors.includes("live-failure"));
});

test("Q7 前台复验未通过的工作流或排序方案单项退出版本清单，失败只记一次，停止后快照作废",()=>{
  for(const [drop,area,retained,field] of [
    ["workflow","RE4","RE7","workflow"],["verify","RE7","RE4","ranking"],["regression","RE7","RE4","ranking"]
  ]){
    const f=study();
    f.trace.drop=drop;
    f.use();
    const live=f.cycle.runtime(),snapshot=live.inventory();
    assert.equal(snapshot.revisions[area],undefined);
    assert.ok(snapshot.revisions[retained]>0);
    assert.ok(snapshot.revisions.RE2>0);
    assert.deepEqual(f.cycle.inventory(f.profile),snapshot);
    assert.equal(f.cycle.report().researchReturn[field],undefined);
    assert.doesNotMatch(JSON.stringify(snapshot),/program|policy|engine|nodes|method|steps|grid/);
    live.withdraw(area);
    assert.deepEqual(live.inventory(),snapshot);
    const next=f.cycle.lab.start("continuity",false,()=>true,f.context);
    assert.deepEqual(next.factors.filter(x=>x==="live-failure"),["live-failure"]);
    f.cycle.stopResearch();
    assert.equal(live.inventory(),undefined);
    assert.equal(f.cycle.inventory(f.profile),undefined);
  }
});

async function workspace(t){
  const f=fixture(),service=new f.PlatformService(f.scheduler),taskId=randomUUID();
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},foreground:()=>true,sensitive:()=>false,blocked:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,items:[],platform:structuredClone(f.profile)})};
  const send=(event,args)=>service.handle({action:"platform",event,taskId,...args},host,{guard(){},restricted:()=>false});
  const d=(await send("design",{goal:"按行拆分"})).design;
  const run=()=>send("run",{version:d.version,inputs:{[d.fields[0].id]:" z   9 \nz 9\n  a    1 \nx 3"}});
  const base=await run();
  const ticket={version:d.version,runId:base.cycle.runId};
  await send("study",ticket);f.drain();
  f.trace.active=true;
  return {f,run,send,version:d.version,base};
}

test("实际工作模块的计价复用保持输出和可选建议，下一轮无授权结果不命中",async t=>{
  const {f,run,base}=await workspace(t);
  const result=await run();
  const actual=result.cycle.researchUse.inference;
  t.diagnostic("本次前台计价 "+JSON.stringify(actual));
  assert.equal(actual.calls,1);
  assert.equal(f.trace.calls,actual.calls);
  assert.equal(f.trace.references,1);
  assert.ok(actual.reused>0);
  assert.equal(actual.avoidedUnits,actual.reused*actual.units);
  assert.deepEqual(result.outputs,base.outputs);
  assert.match(result.suggestion.label,/组合整理/);
  assert.equal((await run()).cycle.researchUse,undefined);
  assert.equal(f.trace.calls,1);
});

test("工作模块在前台失配后更新清单，主输出不受影响，下一轮优先复验",async t=>{
  for(const [area,setting] of [
    ["RE2",{corrupt:true}],["RE2",{fail:true}],["RE4",{drop:"workflow"}],["RE7",{drop:"regression"}]
  ]){
    const {f,run,base,send,version}=await workspace(t);
    Object.assign(f.trace,setting);
    const result=await run();
    assert.deepEqual(result.outputs,base.outputs);
    const {inventory,runId,researchUse,researchReturn}=result.cycle;
    assert.equal(inventory.study.revisions[area],undefined,area);
    assert.ok(inventory.study.revisions.RE6>0);
    assert.equal(inventory.costPrepared,area!=="RE2");
    if(area==="RE2"){
      assert.equal(researchUse?.inference,undefined);
      assert.equal(f.trace.calls,1);
      assert.ok(f.trace.references>=1);
    }else assert.equal(researchReturn[area==="RE4"?"workflow":"ranking"],undefined);
    const next=await send("study",{version,runId});
    assert.equal(next.study.factors.filter(x=>x==="live-failure").length,1);
    assert.ok(next.study.priority.indexOf("RE9")<next.study.priority.indexOf(area));
  }
});
