"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {buildSync}=require("esbuild");
const bundle=buildSync({
  stdin:{resolveDir:require("node:path").resolve(__dirname,"../src/lib"),
    contents:'export {createServiceAgent} from "./serviceAgent";export {ServiceScheduler} from "./service/cycle/scheduler";'+
      'export {ResearchRuntime} from "./service/cycle/research/runtime";'+
      'export * from "./service/cycle/research/workflow";export {capabilities39} from "./capabilities39";'},
  external:["*?worker&inline"],platform:"node",bundle:true,format:"cjs",write:false
});
const mod={exports:{}};
new Function("module","require",bundle.outputFiles[0].text)(mod,require);
const {createServiceAgent,ServiceScheduler}=mod.exports;
const two="首  行\n首 行\n末行",three=" 首  行\n首 行\n末行 ";
const sample={accepted:4,dismissed:0,failed:0,days:4};

async function scene(t,goal="按行拆分",extra={}){
  const taskId=randomUUID(),agent=createServiceAgent(),events=[];
  t.after(()=>agent.reset());
  const profile={persistent:true,paused:false,level:4,research:true,researchSample:sample,actions:{flow:sample}};
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,
    read:async()=>({}),feedback:async req=>{
      events.push(req);
      return {enabled:true,items:[],platform:structuredClone(profile)};
    },...extra};
  const send=(event,args={})=>agent.handle({taskId,action:"platform",event,...args},host);
  const {design}=await send("design",{goal});
  const run=(value=two,d=design)=>send("run",{version:d.version,inputs:{[d.fields[0].id]:value}});
  const accept=result=>send("next",{version:design.version,suggestionId:result.suggestion.id});
  return {run,design,send,accept,agent,profile,host,events};
}

async function offered(f,text=two){
  let row;
  for(let i=0;i<24;i++){
    row=await f.run(text);
    if(/组合整理.*合并连续空格/.test(row.suggestion?.label))return row;
    await delay(35);
  }
  assert.fail("Expected an approved spacing workflow, received "+row?.suggestion?.label);
}

// Observe identities generated only inside the real idle worker. No module,
// recipe, score, permit or result is injected into the service.
function observe(t,onBuild){
  const ids=new Set(),jobs=[],defer=ServiceScheduler.prototype.defer,uuid=crypto.randomUUID.bind(crypto);
  let pending=false;
  t.mock.method(ServiceScheduler.prototype,"defer",function(key,p,work,until,discarded){
    if(!key.startsWith("module:"))return defer.apply(this,arguments);
    jobs.push({p,until});
    return defer.call(this,key,p,(signal,current)=>{
      pending=true;
      try{return work(signal,current)}
      finally{pending=false}
    },until,discarded);
  });
  t.mock.method(crypto,"randomUUID",()=>{
    const id=uuid();
    if(pending){
      ids.add("n"+id.replaceAll("-","").slice(0,12));
      onBuild?.();
    }
    return id;
  });
  return {jobs,ids,async idle(){
    for(let i=0;i<40&&ids.size===0;i++)await delay(15);
    assert.ok(ids.size>=3,"expected prepared local steps and view");
    return new Set(ids);
  }};
}

test("O5 OD READY builds only a verified local workflow in P3 and the next live offer adopts those steps",async t=>{
  const audit=observe(t),f=await scene(t);
  const first=await offered(f);
  const ids=await audit.idle();
  assert.equal(audit.jobs.length,1);
  assert.equal(audit.jobs[0].p,3);
  assert.ok(Number.isFinite(audit.jobs[0].until));
  const changed="另  一行\n另 一行\n尾行",fresh=await f.run(changed);
  assert.match(fresh.suggestion.label,/组合整理/);
  assert.notEqual(fresh.suggestion.id,first.suggestion.id);
  assert.equal(audit.jobs.length,1);
  assert.equal(fresh.outputs[f.design.steps[0].id],changed);
  const {design}=await f.accept(fresh);
  assert.deepEqual(design.steps.map(x=>x.op),["local.split","local.compact","local.unique"]);
  assert.ok([...design.steps.slice(1),design.views.at(-1)].every(x=>ids.has(x.id)));
  const result=await f.run(changed,design);
  assert.equal(result.outputs[design.steps.at(-1).id],"另 一行\n尾行");
  assert.equal(result.outputs[design.steps[0].id],changed);
  const undone=await f.send("undo",{version:design.version});
  assert.deepEqual(undone.design.steps,f.design.steps);
  assert.doesNotMatch(JSON.stringify(f.events),/另  一行|首  行/);
});

test("OD invalidates stale steps on a new gap and a fresh refusal prevents adoption",async t=>{
  const audit=observe(t),f=await scene(t);
  await offered(f);
  const old=await audit.idle();
  const updated=await f.run(three);
  assert.match(updated.suggestion.label,/组合整理/);
  const {design}=await f.accept(updated);
  assert.deepEqual(design.steps.map(x=>x.op),["local.split","local.trim","local.compact","local.unique"]);
  assert.ok(design.steps.every(x=>!old.has(x.id)));
  const result=await f.run(three,design);
  assert.equal(result.outputs[design.steps.at(-1).id],"首 行\n末行");
  const other=await scene(t);
  await offered(other);
  await delay(70);
  const live=await other.run();
  other.profile.research=false;
  await assert.rejects(other.accept(live));
  other.profile.research=true;
  await assert.rejects(other.accept(live),/已过期/);
  other.profile.research=false;
  assert.doesNotMatch((await other.run()).suggestion?.label??"",/组合整理/);
});

test("OD discards a worker interrupted during assembly even if the foreground resumes before the next run",async t=>{
  let foreground=true;
  const audit=observe(t,()=>{foreground=false}),f=await scene(t,undefined,{foreground:()=>foreground});
  await offered(f);
  for(let i=0;i<40&&foreground;i++)await delay(15);
  assert.equal(foreground,false);
  const dropped=new Set(audit.ids);
  foreground=true;
  const latest=await f.run();
  const {design}=await f.accept(latest);
  assert.deepEqual(design.steps.map(x=>x.op),["local.split","local.compact","local.unique"]);
  assert.ok([...design.steps,design.views.at(-1)].every(x=>!dropped.has(x.id)));
});

async function extension(t){
  const descriptor={id:"host.use.reverse",op:"use",domain:"tools",label:"反转序列",
    permission:"sandbox",available:true,input:"lines",output:"lines",description:"本地合成演示"};
  const rows=[],calls=[];
  const host={platform:{inventory:async()=>rows,run:async(id,values)=>{
    calls.push(id);return values[0].split("\n").reverse().join("\n");
  }}};
  const f=await scene(t,"逐行去重",host);
  f.profile.actions={use:sample};
  f.profile.research=false;
  const run=async d=>f.run("alpha\nbeta",d);
  const first=await run();
  assert.equal(first.cycle.inventory.host,0);
  let prior;
  for(let i=0;i<20&&!prior?.cycle.inventory.ports;i++){
    await delay(50);
    prior=await run();
  }
  assert.equal(prior.cycle.inventory.ports,true);
  rows.push({...descriptor});
  const offer=await run();
  assert.equal(offer.cycle.inventory.host,1);
  assert.equal(offer.cycle.inventory.ports,false);
  assert.equal(offer.cycle.inventory.matched,1);
  assert.match(offer.suggestion.label,/反转序列/);
  assert.deepEqual(offer.outputs,prior.outputs);
  assert.deepEqual(calls,[]);
  return {...f,run,offer,rows,calls,descriptor};
}

test("X2 X6 X11 discovers a newly registered extension, preserves old pure output and waits for adoption and run",async t=>{
  const f=await extension(t);
  f.rows.push({...f.descriptor,id:"host.use.other",label:"另一项"});
  const inspected=await f.send("inspect");
  assert.equal(inspected.suggestion.id,f.offer.suggestion.id);
  const {design}=await f.accept(f.offer);
  assert.equal(design.steps.at(-1).op,f.descriptor.id);
  assert.deepEqual(f.calls,[]);
  const verified=await f.run(design);
  assert.equal(verified.outputs[design.steps.at(-1).id],"beta\nalpha");
  assert.equal(verified.outputs[design.steps[0].id],"alpha\nbeta");
  assert.deepEqual(f.calls,[f.descriptor.id]);
  const undo=await f.send("undo",{version:design.version});
  assert.deepEqual(undo.design.steps,f.design.steps);
});

test("X2 an extension changed under the same id consumes the obsolete offer even after restoration",async t=>{
  const f=await extension(t);
  f.rows[0].description="新实现";
  await assert.rejects(f.accept(f.offer),/移除|变更|已过期/);
  f.rows[0]={...f.descriptor};
  await assert.rejects(f.accept(f.offer),/已过期/);
  const fresh=await f.run();
  assert.notEqual(fresh.suggestion.id,f.offer.suggestion.id);
  const {design}=await f.accept(fresh);
  assert.deepEqual(f.calls,[]);
  assert.equal((await f.run(design)).outputs[design.steps.at(-1).id],"beta\nalpha");
});

test("X2 inspection revokes a vanished proposal without dropping the unaffected current module",async t=>{
  const f=await extension(t);
  f.rows.pop();
  const checked=await f.send("inspect");
  assert.equal(checked.suggestion,undefined);
  f.rows.push({...f.descriptor});
  await assert.rejects(f.accept(f.offer),/已过期/);
  assert.equal((await f.run()).cycle.inventory.matched,1);
  assert.deepEqual(f.calls,[]);
});

test("X2 a read-only refresh of this board burns a changed offer while an unrelated catalog does not",async t=>{
  const f=await extension(t);
  f.rows[0].description="已改契约";
  await f.send("catalog",{board:"other"});
  f.rows[0]={...f.descriptor};
  assert.equal((await f.send("inspect")).suggestion.id,f.offer.suggestion.id);
  f.rows[0].description="已改契约";
  await f.send("catalog");
  f.rows[0]={...f.descriptor};
  await assert.rejects(f.accept(f.offer),/已过期/);
  assert.deepEqual(f.calls,[]);
});

async function study(f,receipt){
  const ticket={version:f.design.version,runId:receipt.cycle.runId};
  const begin=(await f.send("study",ticket)).study;
  let report=begin;
  for(let i=0;i<80&&report?.state==="running";i++){
    await delay(65);
    report=(await f.send("studyStatus",ticket)).study;
  }
  assert.equal(report?.state,"finished");
  return {begin,report};
}

test("V7 Q1 the next authorized study regenerates a failed tool, isolates its identical method and hands off the remainder",async t=>{
  const f=await scene(t),input=" z   9 \nz 9\n  a    1 \nx 3";
  const first=await f.run(input);
  const original=await study(f,first);
  assert.ok(original.report.revisions.RE3>0);
  // Simulate an actual postcondition mismatch on the first live execution.
  // Admission, the independent verifier, rescheduling and isolation are real.
  const proto=mod.exports.ResearchRuntime.prototype,tool=proto.tool;
  let checks=0;
  const hook=t.mock.method(proto,"tool",function(...args){
    const current=tool.apply(this,args);
    return current&&{...current,matches:output=>{checks++;return current.matches(output+"!")} };
  });
  const rejected=await f.run(input);
  hook.mock.restore();
  assert.equal(checks,1);
  assert.deepEqual(rejected.outputs,first.outputs);
  assert.equal(rejected.cycle.inventory.study.revisions.RE3,undefined);
  assert.equal(rejected.cycle.inventory.study.revisions.RE6,original.report.revisions.RE6);
  const retried=await study(f,rejected);
  assert.equal(retried.begin.factors.filter(x=>x==="live-failure").length,1);
  assert.ok(retried.begin.priority.indexOf("RE9")<retried.begin.priority.indexOf("RE3"));
  const item=retried.report.findings.find(x=>x.engine==="RE3"&&x.verdict==="isolated");
  assert.ok(item?.test.after>item?.test.before);
  assert.equal(retried.report.revisions.RE3,undefined);
  assert.ok(retried.report.revisions.RE6>original.report.revisions.RE6);
  const delivered=await f.run(input);
  assert.deepEqual(delivered.outputs,first.outputs);
  assert.deepEqual(delivered.cycle.inventory.study.revisions,retried.report.revisions);
  assert.equal((await f.run(input)).cycle.inventory.study,undefined);
});

test("BB3 X11 OD appends a separately verified shortest workflow after a trusted trim without repeating or replacing it",async t=>{
  const audit=observe(t);
  for(const goal of ["逐行去除首尾空格","按行拆分，再去除首尾空格"]){
    const f=await scene(t,goal);
    const ops=goal.startsWith("按行")?["local.split","local.trim"]:["local.trim"];
    assert.deepEqual(f.design.steps.map(s=>s.op),ops);
    audit.ids.clear();
    const original=await offered(f,three);
    assert.match(original.suggestion.detail,/新视图.*合并行内空格.*删除重复行.*采纳/);
    const ids=await audit.idle();
    const refreshed=await f.run(three);
    const {design}=await f.accept(refreshed);
    assert.deepEqual(design.steps.map(s=>s.op),[...ops,"local.compact","local.unique"]);
    assert.equal(design.steps.at(-2).from[0],f.design.steps.at(-1).id);
    assert.ok([...design.steps.slice(ops.length),design.views.at(-1)].every(s=>ids.has(s.id)));
    const result=await f.run(three,design);
    assert.equal(result.outputs[design.steps.at(-1).id],"首 行\n末行");
    for(const [id,value] of Object.entries(original.outputs))assert.equal(result.outputs[id],value);
    const back=await f.send("undo",{version:design.version});
    assert.deepEqual(back.design.steps,f.design.steps);
  }
});

test("BB3 a normalized source has distinct admission and cannot import a split build or accept tabular rows",()=>{
  const {admitRecipe,buildMissing,registeredWorkflow,matchesBuild}=mod.exports;
  const signal=new AbortController().signal,recipe=admitRecipe("continuity",["trim","unique"]);
  const approved=buildMissing(recipe,"spacing",signal,"local.trim");
  const split=buildMissing(recipe,"spacing",signal);
  assert.equal(approved.revision,3);
  assert.equal(approved.scope.source,"local.trim");
  assert.deepEqual(approved.program,["compact","unique"]);
  assert.equal(approved.checks,5);
  assert.ok(approved.before<approved.checks);
  assert.equal(registeredWorkflow(recipe,["local.compact","local.unique"],"local.trim"),approved);
  assert.equal(registeredWorkflow(recipe,["local.compact","local.unique"],"local.split"),split);
  assert.equal(buildMissing(recipe,"spacing",signal,"host.use.trim"),undefined);
  assert.equal(buildMissing(recipe,"edges-and-spacing",signal,"local.trim"),undefined);
  assert.equal(buildMissing(recipe,"spacing",AbortSignal.abort(),"local.trim"),undefined);
  const verified=(plan,text=two)=>matchesBuild(recipe,plan,text,"首 行\n末行","local.trim");
  assert.equal(verified(approved),true);
  assert.equal(verified(split),false);
  assert.equal(verified(structuredClone(approved)),false);
  assert.equal(verified(approved,three),false);
  assert.equal(verified(approved,"首\t行\n首 行\n末行"),false);
  assert.equal(verified(approved,"首 行\n首 行\n末行"),false);
});

test("BB3 an explicit instruction to preserve spacing or duplicates takes precedence over optional cleanup",async t=>{
  const audit=observe(t);
  for(const [goal,blocked] of [
    ["逐行去除首尾空格，保留重复行",/去重|保留首次/],
    ["逐行去除首尾空格，保留行内连续空格",/合并连续空格/],
    ["逐行去除首尾空格，不要去重",/去重|保留首次/],
    ["逐行去除首尾空格，保留重复行和连续空格",/合并连续空格|去重|保留首次/]
  ]){
    const f=await scene(t,goal);
    assert.deepEqual(f.design?.steps.map(s=>s.op),["local.trim"],goal);
    const input=three+"\n首 行";
    await f.run(input);
    await delay(100);
    const result=await f.run(input);
    assert.equal(result.outputs[f.design.steps[0].id],two+"\n首 行");
    assert.doesNotMatch(result.suggestion?.label??"",blocked);
    assert.doesNotMatch(result.suggestion?.label??"",/组合整理/);
  }
  const conflict=await scene(t,"逐行去重，保留重复行");
  assert.equal(conflict.design,undefined);
  assert.equal(audit.jobs.length,0);
});

test("X2 the desktop catalog discovers only enabled, stateless, tested software and checks its new version before run",async t=>{
  const calls=[],prompts=[];
  const core={capabilities39:mod.exports.capabilities39,softwareV4:{
    async check(app){calls.push("check:"+app.version);return {pass:true}},
    async run(app,text){calls.push("run:"+app.version);return {text:"已核对"+text}}
  }};
  const requireLocal={"node:crypto":require("node:crypto"),"./core.cjs":core,
    "./feedbackCenter.cjs":require("../electron/feedbackCenter.cjs"),
    "./search22.cjs":{indexResources(){assert.fail("unexpected index build")}}};
  const loaded={exports:{}};
  const code=require("node:fs").readFileSync(require.resolve("../electron/platformGateway.cjs"),"utf8");
  new Function("module","require",code)(loaded,key=>{
    assert.ok(Object.hasOwn(requireLocal,key));return requireLocal[key];
  });
  const app={name:"本机合成映射器",version:1,tests:[{input:"内部样例",expected:"输出样例"}]};
  const apps=[{id:"abc",app,enabled:false},{id:"def",app:{...app,stateful:true},enabled:true},
    {id:"ghi",app:{...app,tests:[]},enabled:true}];
  const platform=loaded.exports.create({data:{kit:{apps}},allowed:()=>true,check(){},
    approve:async(kind,{notice})=>{prompts.push([kind,notice]);return true},
    core:{snapshot:()=>({world:{resources:[],skills:[],boards:[]},shelf:{flows:[]}}),revision:()=>1}});
  const f=await scene(t,undefined,{platform});
  const list=async()=>(await f.send("catalog")).catalog.filter(c=>c.id.startsWith("host.useSoftware."));
  assert.deepEqual(await list(),[]);
  apps[0].enabled=true;
  const listed=await list();
  assert.equal(listed.length,1);
  assert.doesNotMatch(JSON.stringify(listed),/内部样例|输出样例/);
  const select=async()=>(await f.send("design",{goal:app.name})).design;
  const old=await select();
  assert.equal(old.steps[0].op,listed[0].id);
  app.version=2;
  const renewed=await list();
  assert.notEqual(renewed[0].id,listed[0].id);
  app.version=1;
  await assert.rejects(f.run("测试材料",old),/变更|变动|已改变|失效/);
  app.version=2;
  assert.deepEqual(calls,[]);
  assert.deepEqual(prompts,[]);
  const current=await select();
  const result=await f.run("测试材料",current);
  assert.equal(result.outputs[current.steps[0].id],"已核对测试材料");
  assert.deepEqual(calls,["check:2","run:2","run:2"]);
  assert.equal(prompts.length,1);
  assert.equal(prompts[0][0],"platformRun");
  assert.match(prompts[0][1],/个人软件 v2/);
});
