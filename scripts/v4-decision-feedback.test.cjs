"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const code=buildSync({stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
  'export {PlatformService} from "./platform/platform";',
  'export {capabilities39} from "../capabilities39";',
  'export {takeVerifiedCorrection} from "./platform/selection";',
  'export {DecisionEvidence,takeCorrection} from "./cycle/research/decisionEvidence";'
].join("\n")},bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const load=new Function("module","require","performance",code);
const query="字段为合成组别、合成金额，按合成组别汇总合成金额后再按合成金额降序";
const fixed=query.replace("再按合成金额降序","再按合成金额合计降序");
const tag="column-binding";
const sample=days=>({accepted:days,dismissed:0,failed:0,days});
function setup(t){
  const m={exports:{}},clock={at:0,now(){return this.at}};
  load(m,require,clock);
  const queue=new Map();
  const scheduler={load:()=>0,cancel:key=>queue.delete(key),defer:(key,priority,work)=>{
    queue.set(key,{priority,work});return true;
  }};
  const service=new m.exports.PlatformService(scheduler);
  t.after(()=>service.reset());
  const policy={persistent:true,research:true,paused:false,level:4,actions:{},researchSample:sample(4)};
  const log=[],host={platform:{},id:randomUUID,guard(){},sensitive:()=>false,blocked:()=>false,foreground:()=>true,
    read:async()=>({}),feedback:async req=>{log.push(req);return {enabled:true,items:[],platform:structuredClone(policy)}}};
  const taskId=randomUUID();
  const send=(event,args)=>service.handle({action:"platform",taskId,event,...args},host,{restricted:()=>false,guard(){}});
  const design=(goal=query,options={})=>send("design",{goal,...options});
  const run=d=>send("run",{version:d.version,rows:[{f1:"SYNTHETIC_GROUP",f2:"5"},{f1:"B",f2:"11"}]});
  const start=(r,args={})=>send("study",{version:r.cycle.version,runId:r.cycle.runId,...args});
  const drain=async r=>{
    for(let i=0;i<30;i++){
      const key=[...queue.keys()].find(key=>key.startsWith("lab:"));
      if(!key)break;
      const job=queue.get(key);queue.delete(key);
      assert.equal(job.priority,4);job.work(new AbortController().signal);
    }
    return (await send("studyStatus",{version:r.cycle.version,runId:r.cycle.runId})).study;
  };
  return {design,send,run,start,drain,host,log,policy,service,clock,...m.exports};
}
test("D1 经本人批准的同一操作偏好打破等价提案平局，不转交行为或跨用研究许可",async t=>{
  const f=setup(t),goal="按行拆分，再去重";
  const original=(await f.design(goal)).design;
  const proposal=structuredClone(original);
  proposal.title="其他标题";proposal.steps[0].label="经模型改名";
  const requests=[];
  f.host.platform.propose=async(q,capabilities,token,hint)=>{
    assert.equal(token.aborted,false);
    requests.push({q,capabilities,hint});
    return structuredClone(proposal);
  };
  f.policy.research=false;delete f.policy.researchSample;
  const select=async (actions,input=goal)=>{
    f.policy.actions=actions;f.log.length=0;
    const r=await f.design(input,{allowLocalModel:true});
    assert.equal(f.log.length,1);
    assert.deepEqual(f.log[0],{action:"platformSignals",agent:true,event:"read",
      code:"flow",domain:r.catalog.find(c=>c.id==="local.split").domain,
      capability:"local.split",input:"text",output:"lines"});
    assert.doesNotMatch(JSON.stringify(r.selection),/accepted|dismissed|failed|researchSample|familiar|minimize|recheck/);
    assert.deepEqual(r.design.steps.map(s=>s.op),original.steps.map(s=>s.op));
    return r.selection;
  };
  assert.equal((await select({})).source,"model");
  const steady=await select({flow:sample(4)});
  assert.equal(steady.source,"rules");assert.equal(steady.eligible,2);
  const ignored=await select({flow:{...sample(3),accepted:0,dismissed:3}});
  assert.equal(ignored.source,"rules");
  assert.ok(ignored.weights.effort>steady.weights.effort);
  const failures=await select({flow:{...sample(3),accepted:0,failed:3}});
  assert.equal(failures.evidence.rules.trial.state,"checked");
  assert.equal(failures.depth,"deep");
  assert.ok(failures.weights.quality>steady.weights.quality);
  assert.equal((await select({flow:sample(4)},"请用本机模型"+goal)).source,"model");
  assert.equal((await select({flow:sample(4)},"尽快"+goal)).source,"model");
  assert.equal((await select({study:sample(4)})).source,"model");
  assert.equal((await select({flow:sample(1)})).source,"model");
  assert.equal((await select({flow:{...sample(4),days:5}})).source,"model");
  assert.deepEqual(requests[0],requests[1]);
  assert.deepEqual(requests[0],requests[2]);
  assert.deepEqual(requests[0],requests[3]);
  assert.doesNotMatch(JSON.stringify(requests),/researchSample|accepted|dismissed|familiar|minimize|recheck/);
});
test("D1 等候本机草案时同领域另一任务暂停再恢复，前次授权的分数和权重均失效",async t=>{
  const f=setup(t),goal="按行拆分，再去重",taskId=randomUUID();
  const draft=(await f.send("design",{taskId,goal})).design;
  const spec={taskId,version:draft.version};
  draft.steps[0].label="经模型改名";
  f.policy.actions={flow:sample(4)};
  let completed=false;
  f.host.platform.propose=async()=>{
    f.policy.paused=true;
    await f.send("pause",spec);
    f.policy.paused=false;
    await f.send("resume",spec);
    completed=true;
    return structuredClone(draft);
  };
  const {selection}=await f.design(goal,{allowLocalModel:true});
  assert.equal(completed,true);
  assert.equal(selection.source,"model");
  assert.equal(selection.evidence.rules.values.preference,0);
  assert.equal(selection.weights.continuity,1);
});
test("D1 实际按日反馈按主能力隔离，相同领域、用途与端口不能套用另一个操作的历史",async t=>{
  const f=setup(t),goal="转成大写",storage=require("../electron/platformMemory.cjs");
  const draft=(await f.design(goal)).design;
  draft.steps[0].label="替代写法";
  const memory=storage.create(f.capabilities39),settings={};
  storage.configure(settings,true,false);
  let time=new Date(2026,3,9,12).valueOf();
  const handle=req=>memory.handle(settings,req,{allowed:true,level:4,time,save(){}});
  f.host.platform.propose=async()=>structuredClone(draft);
  f.host.feedback=async req=>handle(req);
  const choose=async()=> (await f.design(goal,{allowLocalModel:true})).selection.source;
  const seed=capability=>{
    for(let i=0;i<3;i++){
      time+=86400000;
      handle({action:"platformSignals",agent:true,event:"complete",token:randomUUID(),domain:f.capabilities39.flow.domain,
        code:"flow",capability,input:"lines",output:"lines"});
    }
  };
  seed("local.lower");assert.equal(await choose(),"model");
  seed("local.upper");assert.equal(await choose(),"rules");
  storage.configure(settings,false);assert.equal(await choose(),"model");
});

test("D1 无授权、不确定、静默、已暂停、跨领域和过时的查询都不读取行为，也不重复等待",async t=>{
  for(const cause of ["disabled","missing","nonpersistent","paused","late","private","quiet","mixed","background"]){
    const f=setup(t);
    let reads=0,exposed=0;
    const forbidden=new Proxy({flow:sample(4)},{getPrototypeOf(){exposed++;throw Error("unapproved")}});
    if(cause==="background")f.host.foreground=()=>false;
    f.host.feedback=async()=>{
      reads++;
      if(cause==="late")f.clock.at+=17;
      return {enabled:cause==="missing"?undefined:cause!=="disabled",items:[],
        platform:{...f.policy,paused:cause==="paused",persistent:cause!=="nonpersistent",actions:forbidden}};
    };
    const r=await f.design(cause==="mixed"?"按行拆分，再汇总数值":"按行拆分",
      {private:cause==="private",quiet:cause==="quiet"});
    if(cause==="private"||cause==="quiet"){
      assert.equal(r.ok,false);assert.equal(reads,0);
    }else{
      assert.ok(r.design,cause);
      assert.equal(reads,1,cause);
      assert.equal(r.selection.weights.continuity,1,cause);
      if(cause==="late")assert.equal(r.selection.elapsedMs,17);
    }
    assert.equal(exposed,0,cause);
  }
});
test("D10→B0 仅经双重复验、真实交付与本次许可后进入 RE6，真实使用再核对表格",async t=>{
  const f=setup(t),chosen=await f.design(),d=chosen.design;
  assert.equal(chosen.selection.repaired,true);
  assert.equal(f.takeVerifiedCorrection(chosen),false);
  assert.equal(f.takeVerifiedCorrection(structuredClone(chosen)),false);
  const delivered=await f.run(d);
  assert.equal(delivered.cycle.evaluation.execution,"verified");
  const {study}=await f.start(delivered);
  assert.equal(study.factors.filter(x=>x===tag).length,1);
  assert.equal(study.priority[0],"RE6");
  const results=await f.drain(delivered);
  assert.equal(results.findings[0].engine,"RE6");
  assert.equal(results.state,"finished");
  assert.ok(results.verified.includes("RE6"));
  const next=await f.run(d);
  assert.deepEqual(next.outputs,delivered.outputs);
  assert.equal(next.cycle.researchUse.tsv.count,1);
  assert.equal(next.cycle.researchUse.tsv.bytes,Buffer.byteLength(Object.values(next.outputs).at(-1)));
  assert.doesNotMatch(JSON.stringify([f.log,results]),/合成组别|合成金额|SYNTHETIC_GROUP|selection|changed|checkedSteps/);
  assert.ok(!(await f.start(next)).study.factors.includes(tag));
});

test("D10 私密、暂停、重置、撤权、旧统计和事后授权不能补记，拒绝伪造的标记",async t=>{
  for(const cause of ["private","quiet","initial","run","study","stop","reset","changed","fake"]){
    const f=setup(t);
    if(cause==="initial")f.policy.research=false;
    const chosen=await f.design(cause==="fake"?fixed:query),d=chosen.design;
    assert.equal(!!chosen.selection.repaired,cause!=="fake");
    f.policy.research=cause!=="run";
    let first=await f.run(d);
    const ticket={version:d.version,runId:first.cycle.runId};
    if(cause==="initial")assert.equal(first.cycle.canStudy,true);
    if(cause==="run"){
      assert.equal(first.cycle.canStudy,undefined);
      f.policy.research=true;first=await f.run(d);
    }
    if(cause==="study"){
      f.policy.research=false;
      await assert.rejects(f.start(first),/证据|授权/);
      f.policy.research=true;
    }
    if(cause==="private"||cause==="quiet")assert.equal((await f.start(first,{[cause]:true})).ok,false);
    if(cause==="stop")await f.send("studyStop",ticket);
    if(cause==="changed")f.policy.researchSample=sample(5);
    if(cause==="reset"){f.service.resetFeedback();first=await f.run(d)}
    const result=await f.start(first,{repaired:true,selection:{repaired:true},gap:tag});
    assert.ok(!result.study.factors.includes(tag),cause);
  }
});

test("D10 未交付、失败、更版与撤销都不会将旧缺口带入新课题",async t=>{
  for(const cause of ["error","revision","undo"]){
    const f=setup(t),d=(await f.design()).design;
    await assert.rejects(f.send("study",{version:d.version,runId:randomUUID()}),/失效/);
    let active=d;
    if(cause==="error"){
      const tooLarge="1"+"0".repeat(308);
      const bad=await f.send("run",{version:d.version,rows:[{f1:"A",f2:tooLarge},{f1:"A",f2:tooLarge}]})
        .catch(()=>undefined);
      assert.ok(!bad?.verified);
    }else{
      const delivered=await f.run(d);
      active=(await f.send("revise",{version:d.version,design:structuredClone(d)})).design;
      await assert.rejects(f.start(delivered),/更改/);
      if(cause==="undo")active=(await f.send("undo",{version:active.version})).design;
    }
    const result=await f.start(await f.run(active));
    assert.ok(!result.study.factors.includes(tag),cause);
  }
});

test("D10 已验证回执、方案版本、同日、上下文身份缺一不可，每个证明仅限一次",t=>{
  const {DecisionEvidence,takeCorrection}=setup(t);
  let day="a";
  const receipt={outcome:"unknown",runId:randomUUID(),version:7,canStudy:true,evaluation:{
    feedback:"pending",goalVersion:7,origin:"design",expectedViews:2,deliveredViews:2,execution:"verified"}};
  const seed={sample:sample(3),version:7,goalVersion:7,expectedViews:2,deliveredViews:2,execution:"verified"};
  for(const cause of ["none","copy","day","version","goal","partial","revoked","no-proof"]){
    day="a";
    const s=new DecisionEvidence(()=>day);
    s.note(false,7,()=>assert.fail("无授权时不读取缺口"));
    s.note(true,7,()=>cause!=="no-proof");
    s.deliver(true,receipt,sample(3));
    const c=structuredClone(seed);
    if(cause==="day")day="b";
    if(cause==="version")c.version++;
    if(cause==="goal")c.goalVersion--;
    if(cause==="partial")c.deliveredViews--;
    s.submit(cause!=="revoked",cause==="copy"?structuredClone(receipt):receipt,c);
    assert.equal(takeCorrection(structuredClone(c)),false);
    assert.equal(takeCorrection(c),cause==="none",cause);
    assert.equal(takeCorrection(c),false);
    s.submit(true,receipt,c);
    assert.equal(takeCorrection(c),false);
  }
});
