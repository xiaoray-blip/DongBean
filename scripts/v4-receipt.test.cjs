"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const code=require("esbuild").buildSync({stdin:{resolveDir:resolve(__dirname,"../src"),contents:[
  'export {bindRevision,perform,FailedRun} from "./platform/generated/data";',
  'export {createServiceAgent} from "./lib/serviceAgent";'
].join("\n")},bundle:true,target:"node22",platform:"node",format:"cjs",write:false,jsx:"automatic",
  external:["react","*?worker&inline"],define:{"import.meta.env":"{}"}}).outputFiles[0].text;

function scene(t){
  const app={exports:{}},window=new EventTarget();
  new Function("module","require","window","localStorage",code)(app,require,window,{getItem:()=>null});
  const {bindRevision,perform,createServiceAgent}=app.exports;
  const agent=createServiceAgent(),taskId=randomUUID(),sent=[];
  t.after(()=>agent.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:s=>s==="9876",
    read:async()=>({}),feedback:async()=>({enabled:false,items:[],platform:{level:4,persistent:false,paused:false,actions:{}}})};
  let intercept;
  window.dongBeanEngine={dispatch:async req=>{
    sent.push(req);
    if(intercept)return structuredClone(intercept);
    return agent.handle(req,host);
  }};
  const send=(event,bound,fields={})=>perform(taskId,{event,version:bound?.design.version,...fields},false,undefined,bound?.goalVersion);
  const switchTo=async(event,current,fields={},prior)=>{
    const reply=await send(event,current,fields);
    return bindRevision(event,reply.design,reply.goalVersion,current,prior);
  };
  const run=(pair,value="3\n2\n1\n1",partial=false)=>send("run",pair,{
    inputs:{[pair.design.fields[0].id]:value},...(partial?{allowPartial:true}:{})
  });
  return {bindRevision,run,send,switchTo,sent,intercept:r=>{intercept=r},FailedRun:app.exports.FailedRun};
}

test("回执使用服务签发的目标与方案绑定，采纳、修订、撤销和重开结构各自重新核对",async t=>{
  const f=scene(t);
  const a=await f.switchTo("design",undefined,{goal:"逐行去重"});
  const base=await f.run(a);
  assert.ok(base.suggestion);
  const b=await f.switchTo("next",a,{suggestionId:base.suggestion.id});
  const after=await f.run(b);
  assert.equal(a.goalVersion,a.design.version);
  assert.equal(b.goalVersion,a.goalVersion);
  assert.notEqual(b.design.version,b.goalVersion);
  assert.equal(after.cycle.evaluation.goalVersion,a.goalVersion);
  const c=await f.switchTo("revise",b,{design:b.design});
  assert.equal(c.goalVersion,c.design.version);
  assert.notEqual(c.goalVersion,b.goalVersion);
  const d=await f.switchTo("undo",c,{},b);
  assert.equal(d.goalVersion,a.goalVersion);
  assert.ok(d.design.version>c.design.version);
  const verified=await f.run(d);
  assert.equal(verified.cycle.evaluation.goalVersion,a.goalVersion);
  const answer=await f.send("satisfied",d,{runId:verified.cycle.runId});
  assert.equal(answer.cycle.outcome,"met");
  const quiet=await f.run(d,"9876");
  assert.equal(quiet.verified,true);
  assert.equal(quiet.cycle.evaluation,undefined);
  assert.equal(quiet.cycle.runId,undefined);
  const saved=await f.send("save",d);
  const again=await f.switchTo("load",undefined,{moduleId:saved.moduleId});
  assert.notEqual(again.goalVersion,d.goalVersion);
  assert.equal(again.goalVersion,again.design.version);
  assert.equal((await f.run(again)).cycle.evaluation.goalVersion,again.goalVersion);
  assert.ok(f.sent.every(req=>!Object.hasOwn(req,"goalVersion")));
  for(const version of [undefined,0,-1,1.1,"1",a.goalVersion])assert.throws(
    ()=>f.bindRevision("revise",c.design,version,b),/版本/);
  assert.throws(()=>f.bindRevision("next",b.design,b.design.version,a),/版本/);
  assert.throws(()=>f.bindRevision("undo",d.design,c.goalVersion,c,b),/版本/);
  assert.throws(()=>f.bindRevision("undo",b.design,b.goalVersion,c,b),/版本/);
});

test("错误任务、方案、目标及运行号均不提供新回执、旧结果或可用评价",async t=>{
  const f=scene(t);
  const a=await f.switchTo("design",undefined,{goal:"按行拆分，再统计字数，再汇总数值"});
  const b=await f.switchTo("revise",a,{goal:"再去重"});
  const d=await f.switchTo("undo",b,{},a);
  const partial=await f.run(d,"a\nb",true);
  assert.equal(partial.cycle.evaluation.execution,"partial");
  let failure;
  await assert.rejects(f.run(d,"a\nb"),err=>{
    if(!(err instanceof f.FailedRun))return false;
    failure={ok:false,taskId:partial.taskId,verified:false,error:err.message,cycle:err.receipt};
    return failure.cycle.evaluation.execution==="failed";
  });
  const full=await f.run(d,"1\n2");
  const runId=full.cycle.runId;
  const answer=await f.send("unsatisfied",d,{runId});
  for(const original of [partial,failure,full,answer]){
    for(const fault of ["task","goal","version",...(original===answer?["run"]:[])]){
      const old=structuredClone(original);
      if(fault==="task")old.taskId=randomUUID();
      if(fault==="goal")old.cycle.evaluation.goalVersion=d.design.version;
      if(fault==="version")old.cycle.version=a.design.version;
      if(fault==="run")old.cycle.runId=randomUUID();
      f.intercept(old);
      await assert.rejects(original===answer?f.send("unsatisfied",d,{runId}):f.run(d,"a\nb",original===partial),
        e=>!(e instanceof f.FailedRun)&&/其他任务|目标或方案不符/.test(e.message),fault);
    }
  }
});
