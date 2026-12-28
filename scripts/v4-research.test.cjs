"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {buildSync}=require("esbuild");
const {resolve}=require("node:path");
const src=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
    'export {TaskCycle} from "./cycle/decision";',
    'export {PlatformService} from "./platform/platform";',
    'export {qualifyTrainingBatch,qualifyData,qualifyCheck} from "./cycle/research/filter";',
    'export {inspect} from "./cycle/lab/algorithms";',
    'export {referencePressure} from "./cycle/lab/methods";'
  ].join("\n")},
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",src)(mod,require);
const {TaskCycle,PlatformService,qualifyTrainingBatch,qualifyData,inspect,referencePressure}=mod.exports;
const sample=n=>({accepted:n,dismissed:0,failed:0,days:n});
const profile=n=>({persistent:true,research:true,paused:false,level:4,researchSample:sample(n),actions:{flow:sample(n)}});
function scheduler(){
  const jobs=new Map();
  return {cancel:key=>jobs.delete(key),load:()=>0,defer(key,p,work){jobs.set(key,{p,work});return true},
    drain(){
      for(let i=0;i<30;i++){
        const key=[...jobs.keys()].find(x=>x.startsWith("lab:"));
        if(!key)return;
        const {p,work}=jobs.get(key);jobs.delete(key);
        assert.equal(p,4);work(new AbortController().signal);
      }
      assert.fail("研究未按预算结束");
    }};
}
function study(train=true,n=4){
  const queue=scheduler(),cycle=new TaskCycle(randomUUID(),queue),policy=profile(n);
  const context={sample:policy.researchSample,version:3,goalVersion:2,origin:"load",execution:"verified",
    expectedViews:1,deliveredViews:1,elapsedMs:12,firstMs:160,finishMs:850,available:18,load:0};
  cycle.lab.start("continuity",train,()=>true,context);
  queue.drain();
  const report=cycle.lab.status(),offer=cycle.beginRun(3,2);
  assert.equal(report.state,"finished");
  assert.ok(offer);
  const use=(copy=offer,other=cycle)=>other.learn(policy,()=>false,copy);
  return {report,offer,cycle,policy,use,context};
}
test("B1–B8、RE1 授权前不取样，两个入口拒绝互换用途，训练和验收按批次独立",()=>{
  const trap=()=>assert.fail("未授权的数据不能送入筛选");
  assert.equal(qualifyData(false,new Proxy({},{getPrototypeOf:trap})),undefined);
  assert.equal(qualifyData(true,sample(2)).strength,"limited");
  assert.equal(qualifyData(true,sample(4)).strength,"repeated");
  assert.equal(qualifyData(true,{...sample(4),failed:-0}),undefined);
  for(const [kind,allowed] of [["trainNext",false],["studyTrain",true],["study",true],["learningPolicy",1]])
    assert.equal(qualifyTrainingBatch(kind,allowed,6,trap),undefined);
  const rows=Array.from({length:8},(_,i)=>({role:i<6?"learn":"anchor",question:i+1,answer:i+9,
    allowed:true,manualOnly:false}));
  const check=(x,kind="learningPolicy")=>qualifyTrainingBatch(kind,true,6,()=>x);
  const plan=check(rows);
  assert.deepEqual(plan.learn,[0,1,2,3,4,5]);assert.deepEqual(plan.review,[6,7]);
  assert.ok(Object.isFrozen(plan.learn)&&Object.isFrozen(plan.review));
  for(const patch of [{allowed:false},{answer:9},{manualOnly:true},{role:"learn"},{question:1},
    {answer:"private_"},{question:0},{note:"private_"}]){
    assert.equal(check([...rows.slice(0,7),{...rows[7],...patch}]),undefined);
  }
  const manual=structuredClone(rows);manual[0].manualOnly=true;
  assert.deepEqual(check(manual,"trainNext"),plan);
  Object.defineProperty(manual[0],"allowed",{get:trap});
  assert.equal(check(manual),undefined);
  assert.equal(check(rows.slice(0,7)),undefined);
});

test("Q1–Q8 完整研究按版本一次交接，跨任务、复制、停止和同方向证据变化均失效",()=>{
  const a=study();
  assert.equal(new Set(a.report.verified).size,9);
  assert.equal(new Set(Object.values(a.report.revisions)).size,9);
  assert.deepEqual(Object.keys(a.offer).sort(),["day","goal"]);
  assert.doesNotMatch(JSON.stringify(a.report),/weights|values|program|candidate|local\.|accepted/);
  const other=new TaskCycle(randomUUID(),scheduler());
  a.use(a.offer,other);assert.equal(other.runtime(),undefined);
  a.use(structuredClone(a.offer));assert.equal(a.cycle.runtime(),undefined);
  a.use();assert.ok(a.cycle.runtime());
  a.use();assert.equal(a.cycle.runtime(),undefined);
  const changed=study();changed.policy.researchSample=sample(5);changed.use();
  assert.equal(changed.cycle.runtime(),undefined);
  assert.equal(changed.cycle.report().researchReturn,undefined);
  const stopped=study();stopped.cycle.stopResearch();stopped.use();
  assert.equal(stopped.cycle.runtime(),undefined);
  const denied=study();denied.policy.research=false;denied.use();denied.policy.research=true;denied.use();
  assert.equal(denied.cycle.runtime(),undefined);
});

test("RE1 同分候选只按内置词分类，RE2 精简推理在所有 289 个前台输入上与原实现等价",()=>{
  const a=study(true,2),b=study(false,2);
  a.use();b.use();
  const edge=id=>({source:{id:"local.split",permission:"local",output:"lines"},
    cap:{id,permission:"local"},priority:5,weight:5,goal:"experience"});
  const list=[edge("local.upper"),edge("local.number")];
  const run=a.cycle.runtime();
  assert.deepEqual(run.order(list),[list[1],list[0]]);
  assert.deepEqual(b.cycle.runtime().order(list),list);
  assert.equal(b.report.findings.find(x=>x.engine==="RE1").verdict,"blocked");
  const explicit=[{...list[0],goal:"immediate"},list[1]];
  assert.deepEqual(run.order(explicit),explicit);
  for(let x=0;x<=16;x++)for(let y=0;y<=16;y++)
    assert.equal(run.cost(x/16,y*1500),Math.min(4,Math.floor(referencePressure(x,y)/48)));
  assert.deepEqual(run.application().inference,{calls:289,units:3,referenceUnits:7});
  assert.equal(run.cost(1,24001),0);
  a.cycle.stopResearch();
  assert.equal(run.application(),undefined);
  assert.equal(run.cost(1,24000),0);assert.deepEqual(run.order(list),list);
});

test("RE3/5/9 先检查授权和长度，检查次序不改变任一真假组合，算法保序并避免无效工具试算",()=>{
  for(let mask=0;mask<8;mask++){
    const check=bit=>!!(mask&bit);
    for(const mode of [0,1])assert.equal(inspect(mode,check).ok,mask===7);
  }
  assert.ok(inspect(1,()=>false).checks<inspect(undefined,()=>false).checks);
  const a=study(false);a.use();
  const run=a.cycle.runtime(),ready=()=>false;
  assert.equal(run.tool(" b  9\nb 9\na",()=>false,ready),undefined);
  assert.deepEqual(run.used(),[]);
  assert.equal(run.tool("z\nz\na",()=>true,ready),undefined);
  assert.deepEqual(run.used(),["RE9"]);
  assert.deepEqual(run.unique(["3","03","3","2","2","🍃"]),["3","03","2","🍃"]);
  const result=run.tool(" w   11\nw 11\nw 3",()=>true,ready);
  assert.deepEqual(result.steps,["trim","compact","unique","sort"]);
  assert.equal(result.matches("w 3\nw 11"),true);
  assert.deepEqual(run.used(),["RE9","RE5","RE3"]);
  assert.equal(run.tool(" w   11\nw 11\nw 3",()=>true,()=>true),undefined);
  const sparse=study(false,2);sparse.use();
  assert.equal(sparse.cycle.runtime().tool(" w   11\nw 11\nw 3",()=>true,ready),undefined);
});
test("Q7→B0→P0 只回传受验的结果类别，复核失配撤下工具，去重后提高下轮验证优先级",()=>{
  const {qualifyCheck}=mod.exports;
  const trap=()=>assert.fail("不能读取未授权证据");
  const row={engine:"RE3",version:4,result:"failed"};
  assert.equal(qualifyCheck(false,new Proxy({},{getPrototypeOf:trap})),undefined);
  assert.deepEqual(qualifyCheck(true,row),row);
  for(const raw of [{...row,version:-1},{...row,engine:"RE1"},{...row,body:"private"},
    {...row,result:"cancelled"},Object.defineProperty({...row},"result",{get:trap})])
    assert.equal(qualifyCheck(true,raw),undefined);
  const repeat=(times,fail,changes={})=>{
    const a=study(false);a.use();
    const live=a.cycle.runtime();
    const probe=()=>live.tool(" w   11\nw 11\nw 3",()=>true,()=>false);
    for(let i=0;i<times;i++)assert.equal(probe().matches("w 3\nw 11"),true);
    if(fail){
      assert.equal(probe().matches("wrong"),false);
      assert.equal(probe(),undefined);
    }
    return a.cycle.lab.start("continuity",false,()=>true,{...a.context,...changes});
  };
  const failed=repeat(1,true);
  assert.equal(failed.priority[0],"RE9");
  assert.ok(failed.factors.includes("live-failure")&&!failed.factors.includes("live-match"));
  assert.deepEqual(failed,repeat(5,true));
  const passed=repeat(1,false);
  assert.ok(passed.factors.includes("live-match")&&!passed.factors.includes("live-failure"));
  assert.deepEqual(passed,repeat(3,false));
  assert.ok(!repeat(0,false).factors.includes("live-failure"));
  assert.ok(!repeat(1,true,{sample:sample(5)}).factors.includes("live-failure"));
  assert.doesNotMatch(JSON.stringify(failed),/wrong|w 11|values|candidate/);
});

async function scene(t,goal,input,train=false,days=4){
  const taskId=randomUUID(),queue=scheduler(),policy=profile(days),log=[];
  const service=new PlatformService(queue);
  t.after(()=>service.reset());
  const host={sensitive:()=>false,guard(){},blocked:()=>false,foreground:()=>true,
    read:async()=>({}),id:randomUUID,confirmSyntheticTraining:async()=>true,
    feedback:async req=>{log.push(req);return {enabled:true,items:[],platform:structuredClone(policy)}}};
  const send=(event,args)=>service.handle({action:"platform",taskId,event,...args},host,{guard(){},restricted:()=>false});
  const d=(await send("design",{goal})).design;
  const run=(design=d)=>send("run",{version:design.version,inputs:{[design.fields[0].id]:input}});
  const original=await run();
  const ticket={version:d.version,runId:original.cycle.runId};
  await send(train?"studyTrain":"study",ticket);
  queue.drain();
  const {study}=await send("studyStatus",ticket);
  assert.equal(study.state,"finished");
  return {d,run,send,original,study,policy,log,host,queue};
}
const listInput=" z   9 \nz 9\n  a    1 \nx 3";
test("停止后仅重新获准、通过准入的同版研究可交接一次，旧训练授权与已撤销样本不能沿用",async t=>{
  for(const mode of ["live","denied","training","stop","off","changed"]){
    const f=await scene(t,"按行拆分",listInput,true);
    const ticket={version:f.d.version,runId:f.original.cycle.runId};
    assert.ok(f.study.verified.includes("RE1"));
    await f.send("studyStop",ticket);
    assert.equal((await f.send("studyStatus",ticket)).study,undefined);
    let prompts=0,report;
    f.host.confirmSyntheticTraining=async()=>{prompts++;return false};
    if(mode==="denied"){
      f.policy.research=false;
      await assert.rejects(f.send("study",ticket),/研究/);
      f.policy.research=true;
    }else if(mode==="training"){
      await assert.rejects(f.send("studyTrain",ticket),/未授权/);
    }else{
      await f.send("study",ticket);
      f.queue.drain();
      report=(await f.send("studyStatus",ticket)).study;
      assert.equal(report.state,"finished");
      assert.ok(!report.verified.includes("RE1"));
      if(mode==="stop")await f.send("studyStop",ticket);
      if(mode==="off")f.policy.research=false;
      if(mode==="changed")f.policy.researchSample=sample(5);
    }
    const next=await f.run();
    assert.equal(prompts,mode==="training"?1:0);
    assert.deepEqual(next.outputs,f.original.outputs);
    if(mode==="live"){
      assert.deepEqual(next.cycle.inventory.study?.revisions,report.revisions);
      assert.equal(next.cycle.researchReturn?.workflow,"admitted");
      assert.equal(next.cycle.researchReturn?.ranking,"admitted");
    }else{
      assert.equal(next.cycle.inventory.study,undefined,mode);
      assert.equal(next.cycle.researchReturn,undefined,mode);
    }
    const later=await f.run();
    assert.equal(later.cycle.inventory.study,undefined);
    assert.equal(later.cycle.researchReturn,undefined);
  }
});
test("RE1 同一前台任务获得单轮训练确认后仅改变同分项先后，不改变执行结果和准入",async t=>{
  const reads=[];
  for(const train of [false,true]){
    // Two confirmed days qualify for comparison, but never for RE3 ordering.
    const f=await scene(t,"按行拆分",listInput,train,2);
    f.log.length=0;
    const result=await f.run();
    assert.deepEqual(result.outputs,f.original.outputs);
    assert.equal(f.study.verified.includes("RE1"),train);
    assert.doesNotMatch(result.suggestion.label,/组合整理/);
    reads.push(f.log.filter(x=>x.event==="read").map(x=>x.capability));
  }
  const [base,trained]=reads;
  for(const order of reads)assert.ok(order.includes("local.trim")&&order.includes("local.upper"));
  assert.ok(base.indexOf("local.upper")<base.indexOf("local.trim"));
  assert.ok(trained.indexOf("local.trim")<trained.indexOf("local.upper"));
});
test("RE3→建议→采纳→运行→撤销，生成工具与独立分步实现一致，保留最初目标和原文",async t=>{
  const f=await scene(t,"按行拆分",listInput,true);
  const next=await f.run();
  assert.match(next.suggestion.label,/自然顺序/);
  assert.equal(next.cycle.researchReturn.workflow,"admitted");
  assert.equal(next.cycle.researchReturn.ranking,"admitted");
  assert.deepEqual(next.outputs,f.original.outputs);
  assert.equal(next.cycle.researchUse.inference.units,3);
  const plan=await f.send("next",{version:f.d.version,suggestionId:next.suggestion.id});
  assert.deepEqual(plan.design.steps.map(s=>s.op),["local.split","local.trim","local.compact","local.unique","local.sort"]);
  const actual=await f.run(plan.design);
  assert.equal(Object.values(actual.outputs).at(-1),"a 1\nx 3\nz 9");
  assert.equal(actual.cycle.evaluation.goalVersion,f.d.version);
  const undo=await f.send("undo",{version:plan.design.version});
  assert.deepEqual((await f.run(undo.design)).outputs,f.original.outputs);
  assert.doesNotMatch(JSON.stringify([next.cycle,f.log,f.study]),/z   9|weights|program|candidate|values/);
});

test("RE3 采纳时重新检查同日同向样本与停止状态，撤销后旧建议不能继续执行",async t=>{
  for(const stop of [true,false]){
    const f=await scene(t,"按行拆分",listInput);
    const next=await f.run(),version=f.d.version;
    assert.match(next.suggestion.label,/自然顺序/);
    if(stop){
      await f.send("studyStop",{version,runId:next.cycle.runId});
      const current=await f.send("inspect",{version});
      assert.equal(current.suggestion,undefined);assert.equal(current.cycle.researchUse,undefined);
    }else f.policy.researchSample=sample(5);
    await assert.rejects(f.send("next",{version,suggestionId:next.suggestion.id}),/研究|过期/);
    assert.deepEqual((await f.run()).outputs,f.original.outputs);
  }
});
test("RE6/8 已核验的中文表格按真实 UTF-8 字节对照，为下一次运行提供一次可选布局",async t=>{
  const f=await scene(t,"规范表格","列,数\n甲,2\n🍃,3");
  const result=await f.run(),usage=result.cycle.researchUse;
  assert.deepEqual(result.outputs,f.original.outputs);
  assert.deepEqual(usage.layout,{editor:4,results:8});
  assert.deepEqual(usage.tsv,{count:1,bytes:Buffer.byteLength(Object.values(result.outputs)[0])});
  assert.equal((await f.run()).cycle.researchUse,undefined);
  const a=study();a.use();
  const live=a.cycle.runtime();
  for(const text of ["行\t数\n行","A\tB\n1\t2 ","A\tB\n=Q\t2",Array(17).fill("X\tY").join("\n")])
    live.table(text,()=>false);
  assert.equal(live.application().tsv,undefined);
  assert.deepEqual(live.used(),["RE8"]);
  a.cycle.reset();
  assert.equal(live.application(),undefined);
});
