"use strict";
// Deterministic control-plane tests. scripts/verify-training7.cjs exercises
// the same dispatch, scheduler and vault on the real GPU without substitutions.
const {test,before,after}=require("node:test");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {EventEmitter}=require("node:events");
const {PassThrough}=require("node:stream");
const {compile}=require("./compile-engine.cjs");
const temp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(temp,"dongbean-cycle7-"));
const folder=()=>fs.mkdtempSync(path.join(root,"data-"));
const digest=v=>createHash("sha256").update(v).digest("hex");
const examples=Array.from({length:12},(_,i)=>({question:"合成问题"+i,answer:"合成答案"+i}));
const anchors=[{question:"独立验收题甲",answer:"保留甲"},{question:"独立验收题乙",answer:"保留乙"}];
const policy={enabled:true,activate:true,threshold:6,hours:1,rounds:2,minutes:2};
const fake=new Map();
let open;
before(async()=>{
  await compile(root);
  require(path.join(root,"labTraining.cjs")).training=({folder})=>fake.get(folder);
  open=require(path.join(root,"engine.cjs")).openEngine;
});
after(()=>{
  assert.equal(fs.realpathSync.native(root),root);assert.equal(path.dirname(root),temp);
  assert.match(path.basename(root),/^dongbean-cycle7-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:160});
});
function host(t,opts={}){
  const adapterDir=folder(),modelDir=folder(),vault={directory:folder(),password:randomUUID()};
  const batches=[],switches=[],versions=[],faults={};
  let now=Date.now(),selected="",h;
  const status=()=>({selected,versions,invalidSelection:false});
  const binding=()=>({id:selected,digest:selected?digest(selected):""});
  const trainer={status,binding,reviewedDigest:digest,pendingDigest:digest,stop(){},async train(samples,anchors,ms,gentle,requiresReview){
    batches.push({samples,anchors,ms,gentle});
    const id=randomUUID(),row={id,parent:selected,approved:!requiresReview&&!faults.regression,qualified:!faults.regression,
      summary:"候选通过检查，尚未启用。",metrics:{heldout:{count:2}},checks:{anchors:true}};
    versions.push(row);
    return {...status(),candidate:id,digest:digest(id)};
  },async measure(id,cases){
    const parent=versions.find(x=>x.id===id).parent;
    if(faults.infer)return {outputs:faults.infer(id,parent,cases),lineage:[]};
    const right=cases.map(x=>x.answer);
    const values=new Map([["",right],[parent,right],[id,right]]);
    if(faults.blind)faults.blind(values,id,parent,right);
    return {outputs:values,lineage:[]};
  },async select(id,{guard,expected,live,timeout,review}={}){
    guard?.();
    const version=versions.find(row=>row.id===id);
    if(id&&!version.approved&&!(live&&review?.candidate?.id===id))throw Error("候选尚未复验");
    if(live){assert.equal(expected,digest(id));assert(timeout>0&&timeout<=600000)}
    switches.push({id,live});
    if(faults.wait)await faults.wait();
    if(faults.preflight)throw Error("试运行失败");
    guard?.();selected=id;if(version)version.approved=true;
    return {...status(),probes:live?3:undefined};
  }};
  fake.set(adapterDir,trainer);
  function start(changes={}){
    h?.close();h=open({adapterDir,modelDir,vault,clock:()=>now,autoTrain:true,...opts,...changes});
  }
  start();t.after(()=>{h.close();fake.delete(adapterDir)});
  const run=(op,data)=>h.dispatch({op,...data});
  const confirm=async p=>{assert(p.token);return run("confirm",{token:p.token})};
  const approve=async(op,data)=>confirm(await run(op,data));
  const fill=async()=>{
    await approve("correction",{samples:anchors,holdout:true});
    await approve("correction",{samples:examples});
  };
  return {modelDir,run,approve,start,batches,switches,faults,confirm,fill,yieldNow:()=>h.foregroundDemand(),
    selected:()=>selected,advance:(ms=3600001)=>{now+=ms},change:()=>{selected=randomUUID()},feedback:req=>h.feedbackCenter(req)};
}

test("自动分组从获准记录留出回归题和盲测题，证据不足不耗轮次，重启仍可严格验收",async t=>{
  const a=host(t),seen=[];
  await a.approve("learningPolicy",{...policy,autoSplit:true});
  await a.approve("correction",{samples:examples.slice(0,9)});
  assert.equal((await a.run("tick")).idle,true);
  const waiting=await a.run("growth");
  assert.equal(waiting.policy.remaining,2);
  assert.equal(waiting.partition.ready,false);
  assert.equal(a.batches.length,0);
  await a.approve("correction",examples[9]);
  a.start();
  a.faults.infer=(id,parent,questions)=>{
    assert.ok(questions.every(q=>Object.keys(q).join()==="question"));
    seen.push(...questions.map(q=>q.question));
    return new Map([["",questions.map(()=>"未学会")],[id,questions.map(q=>q.question.replace("问题","答案"))]]);
  };
  const result=await a.run("tick");
  assert.equal(result.activated,true);
  assert.equal(result.strict,true);
  assert.equal(a.batches[0].samples.length,6);
  assert.equal(a.batches[0].anchors.length,2);
  assert.equal(seen.length,2);
  const exposed=[...a.batches[0].samples,...a.batches[0].anchors].map(x=>x.question);
  assert.deepEqual([...exposed,...seen].sort(),examples.slice(0,10).map(x=>x.question).sort());
  const actual=await a.run("growth");
  assert.equal(actual.available,0);
  assert.doesNotMatch(JSON.stringify([actual,result]),/合成问题|合成答案/);
  assert.equal(a.switches.length,1);
});
const exactOutput=questions=>questions.map(q=>{
  assert.deepEqual(Object.keys(q),["question"]);
  return q.question.replace("问题","答案");
});
const improved=(id,parent,questions)=>{
  const right=exactOutput(questions);
  return new Map([["",["未知",right[1]]],[parent,["未知",right[1]]],[id,right]]);
};
test("自动留题也适用于只训练候选，不能换题，撤回后不能启用",async t=>{
  const a=host(t,{autoTrain:false});
  await a.approve("correction",{samples:examples});
  const preview=await a.run("trainNext",{autoSplit:true});
  assert.equal(preview.preview.items.length,8);
  assert.doesNotMatch(JSON.stringify(preview),/合成问题(?:8|9|10|11)"/);
  const candidate=await a.confirm(preview);
  assert.deepEqual(candidate.partition,{anchors:2,blind:2});
  assert.equal(a.selected(),"");
  const id=candidate.id;
  await assert.rejects(a.run("activateTraining",{id,exam:anchors}));
  const activation=await a.run("activateTraining",{id});
  assert.doesNotMatch(JSON.stringify(activation),/合成问题|合成答案/);
  a.start();
  const g=await a.run("growth");
  const row=g.examples.find(e=>e.role==="autoBlind");
  assert.ok(row);
  await a.approve("eraseExamples",{id:row.id});
  await assert.rejects(a.run("activateTraining",{id}));
  assert.equal(a.switches.length,0);
});
test("自动留题的手动候选可用原题严格复验，未授权后台计划也不会启动",async t=>{
  const a=host(t,{autoTrain:false});
  await assert.rejects(a.run("learningPolicy",{enabled:true,autoSplit:true}));
  await assert.rejects(a.run("trainNext",{autoSplit:"yes"}));
  await a.approve("correction",{samples:examples.slice(0,9)});
  await assert.rejects(a.run("trainNext",{autoSplit:true}));
  await a.approve("correction",examples[9]);
  const {id}=await a.approve("trainNext",{autoSplit:true});
  a.faults.infer=improved;
  const res=await a.approve("activateTraining",{id});
  assert.equal(res.activated,true);assert.equal(a.selected(),id);
  assert.equal((await a.run("growth")).policy,null);
});
test("自动留题不接受混用或放宽，持平不换版，之后新批次仍不能使用旧盲测题",async t=>{
  const a=host(t);
  for(const extra of [{exam:anchors},{criterion:"preserve"},{retryGentle:true},{autoSplit:1}])
    await assert.rejects(a.run("learningPolicy",{...policy,autoSplit:true,...extra}));
  await a.approve("correction",{samples:examples});
  await a.approve("learningPolicy",{...policy,autoSplit:true});
  a.faults.infer=(id,parent,qs)=>new Map([["",exactOutput(qs)],[id,exactOutput(qs)]]);
  const result=await a.run("tick");
  assert.equal(result.activated,false);assert.equal(a.selected(),"");
  assert.equal((await a.run("growth")).policy.enabled,false);
  await a.approve("correction",{samples:examples.slice(0,8).map(x=>({question:"另一个"+x.question,answer:"另一个"+x.answer}))});
  await a.approve("learningPolicy",{...policy,autoSplit:true});
  a.faults.infer=improved;
  assert.equal((await a.run("tick")).activated,true);
  assert.ok([...a.batches[1].samples,...a.batches[1].anchors].every(x=>!examples.slice(0,10).some(y=>y.question===x.question)));
});
test("自动留题在启用后按原盲测复核，连续两次确认退步就回退",async t=>{
  const a=host(t);
  await a.approve("learningPolicy",{...policy,rounds:1,autoSplit:true,autoRollback:true});
  await a.approve("correction",{samples:examples});
  a.faults.infer=improved;
  assert.equal((await a.run("tick")).activated,true);
  a.start();a.advance();
  assert.equal((await a.run("tick")).verified,true);
  let checked=0;
  a.faults.infer=(id,parent,qs)=>{
    checked++;
    return new Map([["",["未知",exactOutput(qs)[1]]],[id,["未知","未知"]]]);
  };
  a.advance();
  assert.equal((await a.run("tick")).reverted,true);
  assert.equal(checked,2);
  assert.equal(a.selected(),"");
  assert.equal((await a.run("growth")).policy.guard.status,"reverted");
});

test("前台打断后保留题组，增加样例和重启都不会把盲测题移入训练池",async t=>{
  const a=host(t);
  await a.approve("learningPolicy",{enabled:true,autoSplit:true,activate:true});
  await a.approve("correction",{samples:examples.slice(0,10)});
  const arrived=Promise.withResolvers(),release=Promise.withResolvers();
  a.faults.wait=()=>{arrived.resolve();return release.promise};
  a.faults.infer=improved;
  const work=a.run("tick");
  await arrived.promise;
  a.yieldNow();
  const paused=await work;
  release.resolve();delete a.faults.wait;
  assert.ok(paused.deferred);assert.equal(a.selected(),"");
  const waiting=await a.run("growth");
  assert.equal(waiting.policy.remaining,1);
  assert.equal(waiting.partition.ready,true);
  assert.equal(waiting.available,6);
  await a.approve("correction",{samples:examples.slice(10)});
  a.start();a.advance();
  assert.equal((await a.run("tick")).activated,true);
  assert.deepEqual(a.batches[1].samples,a.batches[0].samples);
  assert.deepEqual(a.batches[1].anchors,a.batches[0].anchors);
  assert.equal((await a.run("growth")).available,2);
});
test("手动训练与后续纠正不能复用自动留题或其归一化别名",async t=>{
  const a=host(t);
  await a.approve("correction",{samples:examples.slice(0,10)});
  await a.approve("trainNext",{autoSplit:true});
  const copy={question:"独立样本的新问题",answer:"合成问题８"};
  await assert.rejects(a.run("correction",copy));
  await assert.rejects(a.approve("train",{samples:[...examples.slice(0,5),examples[8]],anchors}));
  assert.equal(a.batches.length,1);
});


test("仅靠获准的日常使用形成训练、回归和盲测，撤销偏好训练授权后全部停止",async t=>{
  const a=host(t,{approveDesktop:async()=>true});
  await a.approve("settings",{learn:true,needs:true,level:3});
  const feedback=includePreferences=>a.feedback({action:"configure",enabled:true,habits:true,includePreferences});
  await feedback(false);
  await a.approve("learningPolicy",{enabled:true,autoSplit:true,threshold:6});
  const next=(s,op,args)=>a.run(op,{sessionId:s.sessionId,turn:s.turn,...args});
  for(let i=0;i<2;i++){
    for(const text of ["工作日上午九点阅读资料，然后写代码","工作日下午两点看视频，然后做笔记",
                      "工作日晚上八点查资料，然后做表格","周末上午十点先做笔记，然后写代码"]){
      const answer=await next(await a.run("needStart"),"needAnswer",{text});
      await a.confirm(await next(await next(answer,"needDraft"),"needApply"));
    }
    if(!i)a.advance(86400001);
  }
  assert.equal((await a.run("growth")).partition.eligible,0);
  assert.equal((await a.run("tick")).idle,true);
  await feedback(true);
  const state=await a.run("growth");
  assert.equal(state.checks,0);
  assert.ok(state.partition.ready,JSON.stringify(state.partition));
  assert.equal(state.partition.training,8);
  assert.equal(state.planPartition.limit,6);
  assert.equal(state.planPartition.ready,false);
  assert.equal((await a.run("tick")).idle,true);
  await a.approve("learningPolicy",{enabled:true,autoSplit:true});
  assert.ok(state.examples.every(e=>e.preference));
  const result=await a.run("tick");
  assert.ok(result.qualified&&result.pendingReview&&!result.approved);
  assert.equal(result.activated,false);
  assert.ok(a.batches[0].samples.every(item=>item.preferenceKey));
  const post=await a.run("growth");
  assert.equal(post.examples.filter(e=>e.role==="autoBlind").length,result.partition.blind);
  a.start();
  const prepared=await a.run("activateTraining",{id:result.id});
  assert.equal(prepared.preview.blind,result.partition.blind);
  await a.run("discard");
  await feedback(false);
  assert.equal((await a.run("growth")).partition.eligible,0);
  await assert.rejects(a.run("activateTraining",{id:result.id}));
  assert.equal(a.selected(),"");
});
test("明确授权的持续计划持平后只等新任务，遵守冷却，退步立即停",async t=>{
  const a=host(t);
  await a.approve("learningPolicy",{enabled:true,continuous:true,activate:true,autoSplit:true,hours:1,threshold:6});
  await a.approve("correction",{samples:examples.slice(0,10)});
  a.faults.infer=(id,parent,qs)=>new Map([["",exactOutput(qs)],[id,exactOutput(qs)]]);
  const rejected=await a.run("tick");
  assert.equal(rejected.activated,false);
  assert.equal((await a.run("growth")).policy.enabled,true);
  assert.equal((await a.run("tick")).idle,true);
  a.start();
  await a.approve("correction",{samples:examples.slice(0,10).map(r=>({question:"次日"+r.question,answer:"次日"+r.answer}))});
  assert.equal((await a.run("tick")).idle,true);
  a.advance();
  a.faults.infer=(id,parent,qs)=>new Map([["",exactOutput(qs)],[id,["未知","未知"]]]);
  const poorer=await a.run("tick");
  assert.equal(poorer.activated,false);
  assert.equal((await a.run("growth")).policy.enabled,false);
  assert.equal(a.batches.length,2);assert.equal(a.switches.length,0);
  assert.ok(a.batches[1].samples.every(x=>x.question.startsWith("次日")));
});
test("只生成候选时，未通过原盲测的版本不能通过底层选版直接启用",async t=>{
  const a=host(t);
  await a.approve("correction",{samples:examples});
  const candidate=await a.approve("trainNext",{autoSplit:true});
  assert.ok(candidate.pendingReview&&!candidate.approved);
  await assert.rejects(a.approve("selectModel",{id:candidate.id}));
  a.faults.infer=(id,parent,qs)=>new Map([["",exactOutput(qs)],[id,exactOutput(qs)]]);
  assert.equal((await a.approve("activateTraining",{id:candidate.id})).activated,false);
  await assert.rejects(a.run("activateTraining",{id:candidate.id}));
  assert.equal(a.selected(),"");
});
test("重开时即使只生成候选，也不能沿用旧会话的自动分组授权",async t=>{
  const a=host(t);
  await a.approve("correction",{samples:examples});
  await a.approve("learningPolicy",{enabled:true,autoSplit:true});
  a.start({autoTrain:undefined});
  assert.equal((await a.run("tick")).idle,true);
  assert.equal(a.batches.length,0);
});
test("选版成功后末次复核丢题，候选不能切换或再次用于调参",async t=>{
  const a=host(t);await a.fill();
  const exam=[{question:"选版甲",answer:"答甲"},{question:"选版乙",answer:"答乙"}];
  const auditExam=[{question:"封存丙",answer:"答丙"},{question:"封存丁",answer:"答丁"}];
  await assert.rejects(a.run("learningPolicy",{...policy,exam,auditExam:exam}));
  await a.approve("learningPolicy",{...policy,exam,auditExam,retryGentle:true});
  await assert.rejects(a.run("correction",auditExam[0]));
  assert(!JSON.stringify(await a.run("growth")).includes("封存丙"));
  let times=0;
  a.faults.blind=(map,id)=>{if(++times===1)map.set("",["错","答乙"]);else map.set(id,["错","答丁"])};
  const result=await a.run("tick");
  assert.equal(times,2);assert.equal(result.progress.pass,true);assert.equal(result.audit.vsParent.lost,1);
  assert(!result.approved&&!result.activated);assert.equal(a.switches.length,0);assert.equal(a.batches.length,1);
  assert(!(await a.run("growth")).policy.enabled);
});
test("出现实答退步时只允许按原预算从同一父版本减量重试一次，不向训练器提供试题",async t=>{
  const a=host(t);await a.fill();
  const exam=[{question:"独立测量值甲",answer:"答甲"},{question:"独立测量值乙",answer:"答乙"}];
  await assert.rejects(a.run("learningPolicy",{...policy,retryGentle:true}));
  await a.approve("learningPolicy",{...policy,exam,retryGentle:true});
  a.faults.blind=(map,id)=>{map.set("",["答甲","错"]);map.set(id,[a.batches.length===1?"错":"答甲","答乙"])};
  const result=await a.run("tick");
  assert.equal(a.batches.length,2);assert(a.batches[1].gentle);
  assert.equal(a.batches[0].samples.length,6);assert.deepEqual(a.batches[1].samples,a.batches[0].samples);
  assert(!JSON.stringify(a.batches).includes("独立测量值"));
  assert(result.activated);assert(result.progress.pass);assert.equal(result.retryOf.progress.vsParent.lost,1);
  assert.equal(a.switches.length,1);assert.equal((await a.run("growth")).policy.remaining,1);
});
test("独立实答考题在训练前固定，候选丢掉一道旧题就保留父代并暂停",async t=>{
  const a=host(t);await a.fill();
  const exam=[{question:"提取 A 的小写字母",answer:"a"},{question:"提取 B 的小写字母",answer:"b"},{question:"提取 C 的小写字母",answer:"c"}];
  await assert.rejects(a.run("learningPolicy",{...policy,exam:[exam[0],examples[3]]}));
  await a.approve("learningPolicy",{...policy,exam});
  await assert.rejects(a.run("correction",exam[0]));
  a.start();
  a.faults.blind=(map,id)=>{map.set("",["a","错","错"]);map.set(id,["a","b","错"])};
  const first=await a.run("tick");assert(first.activated);assert(first.progress.pass);
  a.advance();
  a.faults.blind=(map,id,parent)=>{map.set("",["a","错","错"]);map.set(parent,["a","b","错"]);map.set(id,["错","b","c"])};
  const second=await a.run("tick");
  assert.equal(second.activated,false);assert.equal(second.progress.pass,false);
  assert.equal(a.selected(),first.id);assert.equal(a.switches.length,1);
  const g=await a.run("growth");assert(!g.policy.enabled);assert.match(g.policy.reason,/实答/);
  assert(!JSON.stringify(g).includes("提取 A"));
});
test("自动切换需宿主与本人双重授权，不能由敏感样本、参数或隐私请求启动",async t=>{
  const a=host(t,{autoTrain:false});
  await assert.rejects(a.run("learningPolicy",policy));
  a.start({autoTrain:true});
  for(const extra of [{private:true},{activate:"yes"},{threshold:5},{threshold:25},{minutes:11},
    {minutes:0},{continuous:true},{hours:0},{enabled:false},{autoTrain:true},{parent:"active"}])
    await assert.rejects(a.run("learningPolicy",{...policy,...extra}));
  await assert.rejects(a.run("correction",{samples:[...anchors,anchors[0]]}));
  await assert.rejects(a.run("correction",{samples:[{question:"输入",answer:"口令 123"}]}));
  await assert.rejects(a.run("correction",{samples:anchors,holdout:"true"}));
  await a.approve("correction",{samples:anchors,holdout:true});
  await assert.rejects(a.run("correction",{question:"独立验收题 甲?",answer:"另一个答案"}));
  await assert.rejects(a.run("correction",{question:"另一个问题",answer:"保留甲。"}));
  await a.approve("correction",{samples:examples});
  const p=await a.run("learningPolicy",policy);
  assert(p.preview.activate&&p.preview.onlyConfirmed);
  assert.equal((await a.run("growth")).policy,null);assert((await a.run("tick")).idle);
  await a.run("discard");await assert.rejects(a.confirm(p));assert.equal(a.batches.length,0);
  await a.approve("learningPolicy",policy);
  a.start();assert.equal((await a.run("growth")).policy,null);
});

test("仅打开档案不清空训练计划也不运行，同目录重新授权后恢复",async t=>{
  const a=host(t);await a.fill();await a.approve("learningPolicy",policy);
  a.start({adapterDir:undefined,autoTrain:false});
  assert.equal((await a.run("growth")).dormant,true);
  assert((await a.run("tick")).idle);assert.equal(a.batches.length,0);
  a.start();assert.equal((await a.run("growth")).dormant,false);
  assert((await a.run("tick")).activated);assert.equal(a.batches.length,1);
});
test("每批只消耗阈值数量，跨重启继承权重，批间冷却、终止、逐轮回退",async t=>{
  const a=host(t);await a.fill();await a.approve("learningPolicy",policy);
  a.start();
  const first=await a.run("tick");
  assert(first.activated&&first.automatic&&first.probes===3);
  assert.equal(a.selected(),first.id);assert.equal(first.parent,"");
  assert(a.batches[0].ms>0&&a.batches[0].ms<=120000);
  assert.deepEqual(a.batches[0],{samples:examples.slice(0,6),anchors,ms:a.batches[0].ms,gentle:false});
  assert.equal((await a.run("growth")).available,6);
  assert((await a.run("tick")).idle);
  a.advance();a.start();const next=await a.run("tick");
  assert.equal(next.parent,first.id);assert.equal(a.selected(),next.id);
  assert.deepEqual(a.batches[1].samples,examples.slice(6));
  const state=await a.run("growth");
  assert.equal(state.runs.length,2);assert.equal(state.policy.remaining,0);assert(!state.policy.enabled);
  assert.doesNotMatch(JSON.stringify(state),/合成问题|合成答案|保留甲/);
  await assert.rejects(a.run("rollbackTraining",{id:randomUUID()}));
  await assert.rejects(a.run("rollbackTraining",{private:true}));
  assert.equal((await a.approve("rollbackTraining")).selected,first.id);
  assert.equal((await a.run("growth")).policy,null);
  assert.equal((await a.approve("rollbackTraining")).selected,"");
  await assert.rejects(a.run("rollbackTraining"));
});

test("经明确批准持续训练，只有新样本足够才运行，撤权后不再调度",async t=>{
  const a=host(t);await a.fill();
  await a.approve("learningPolicy",{enabled:true,activate:true,continuous:true,threshold:6,hours:1});
  await a.run("tick");a.advance();await a.run("tick");a.advance();
  assert((await a.run("tick")).idle);const after=await a.run("growth");
  assert(after.policy.enabled&&after.policy.continuous&&after.policy.remaining===null);
  await a.approve("learningPolicy",{enabled:false});
  await a.approve("correction",{samples:examples.slice(0,6).map(v=>({question:"又"+v.question,answer:"又"+v.answer}))});
  a.start();assert((await a.run("tick")).idle);assert.equal(a.batches.length,2);
});

test("样本池满时，只有确认新软件样例才同时移出明确列出的已训练软件样例",async t=>{
  let allow=false,checked;
  const a=host(t,{approveDesktop:async(kind,preview)=>{
    if(kind!=="correction"||!preview.retireCount)return true;
    checked=preview.retiring;
    return allow;
  }});
  const {id}=await a.approve("importSoftware",{app:{v:1,version:1,name:"大写",stateful:false,
    steps:[{kind:"upper"}],tests:[{input:"xyz",expected:"XYZ"}]}});
  const samples=inputs=>({id,inputs,question:"请把 {input} 转成大写。"});
  await a.approve("correction",{samples:anchors,holdout:true});
  await a.approve("softwareLessons",samples(["a","b","c","d","e","f"]));
  const manual=Array.from({length:112},(_,i)=>({question:"人工问题"+i,answer:"人工回答"+i,generated:true}));
  for(let i=0;i<manual.length;i+=24)await a.approve("correction",{samples:manual.slice(i,i+24)});
  const next=samples(["g","h","i","j"]);
  await assert.rejects(a.run("softwareLessons",next),/120/);
  await a.approve("learningPolicy",{enabled:true,activate:true,continuous:true,threshold:6,hours:1});
  await assert.rejects(a.run("softwareLessons",next),/120/);
  await a.run("tick");a.start();
  const before=await a.run("growth");
  assert.equal(before.examples.length,120);
  const plan=await a.run("softwareLessons",next);
  assert.equal(plan.preview.retireCount,4);
  assert.deepEqual(plan.preview.retireIds,before.examples.slice(2,6).map(x=>x.id));
  assert(!plan.preview.retiring);
  await assert.rejects(a.confirm(plan),/取消/);
  assert.deepEqual(checked.map(v=>v.answer),["A","B","C","D"]);
  assert.deepEqual((await a.run("growth")).examples,before.examples);
  allow=true;
  await a.approve("softwareLessons",next);
  const after=await a.run("growth");
  assert.equal(after.examples.length,120);
  assert.deepEqual(after.examples.slice(0,116),[...before.examples.slice(0,2),...before.examples.slice(6)]);
  await assert.rejects(a.run("softwareLessons",samples(["k","l","m"])),/120/);
  await assert.rejects(a.run("correction",{question:"新人工",answer:"新回答",generated:true}),/120/);
});

test("旧任务退步时不尝试启用，独立推理预检失败保留上一版并停用调度",async t=>{
  for(const reason of ["regression","preflight"]){
    const a=host(t);
    await a.fill();await a.approve("learningPolicy",policy);
    const first=await a.run("tick");
    a.advance();a.faults[reason]=true;
    if(reason==="regression"){
      const result=await a.run("tick");assert(!result.approved&&!result.activated);assert.equal(a.switches.length,1);
    }else await assert.rejects(a.run("tick"),/试运行/);
    const state=await a.run("growth");
    assert(!state.policy.enabled&&state.policy.reason);
    assert(!state.runs[0].activated);assert.equal(a.selected(),first.id);
    a.advance();assert((await a.run("tick")).idle);
  }
});

test("显式切换父版本、模型文件被替换后自动授权失效",async t=>{
  const a=host(t);
  await a.fill();await a.approve("learningPolicy",policy);
  a.change();await assert.rejects(a.run("tick"),/父版本/);
  assert.equal(a.batches.length,0);assert(!(await a.run("growth")).policy.enabled);
  await a.approve("learningPolicy",policy);
  fs.writeFileSync(path.join(a.modelDir,"tokenizer.json"),"{}",{flag:"wx"});
  a.start();assert.equal((await a.run("growth")).policy,null);
  assert.equal(a.batches.length,0);
});

test("停止正在预检的版本后迟到的成功不会写入，重启不能自行续跑",async t=>{
  const a=host(t);
  await a.fill();await a.approve("learningPolicy",policy);
  let release,entered;
  const pending=new Promise(resolve=>{entered=resolve});
  a.faults.wait=()=>new Promise(resolve=>{release=resolve;entered()});
  const task=a.run("tick");await pending;await a.run("stop");release();
  await assert.rejects(task);assert.equal(a.selected(),"");
  a.start();assert((await a.run("tick")).idle);assert(!(await a.run("growth")).policy.enabled);
});

test("主机拒绝、改动预览和晚到审批不能偷偷提交训练或改变样本",async t=>{
  const calls=[];let denied="correction";
  const a=host(t,{approveDesktop:async(kind,preview)=>{
    calls.push({kind,preview});assert(preview.notice);
    if(preview.items?.length)preview.items[0].answer="非法替换";
    return denied!==kind;
  }});
  await assert.rejects(a.approve("correction",{samples:examples}));
  assert.equal((await a.run("growth")).available,0);
  denied="learningPolicy";await a.fill();await assert.rejects(a.approve("learningPolicy",policy));
  denied="trainNext";await assert.rejects(a.approve("trainNext"));assert.equal(a.batches.length,0);
  denied="rollbackTraining";await a.approve("learningPolicy",policy);
  const first=await a.run("tick");assert.deepEqual(a.batches[0].samples,examples.slice(0,6));
  await assert.rejects(a.approve("rollbackTraining"));assert.equal(a.selected(),first.id);
  assert(calls.some(x=>x.kind==="trainNext"&&x.preview.items.length===14));
  let release,entered;
  const pending=new Promise(resolve=>{entered=resolve});
  a.start({approveDesktop:()=>new Promise(resolve=>{release=resolve;entered()})});
  const task=a.approve("correction",{question:"迟到样本",answer:"不要保存"});
  await pending;await a.run("stop");release(true);await assert.rejects(task);
  assert.equal((await a.run("growth")).available,6);
});

test("低层切换核验同一报告、完整实时推理与最终权限，任一失败均保留当前版本",async()=>{
  const code=fs.readFileSync(require.resolve("../electron/labTraining.cjs"),"utf8");
  const source={exports:{}},root=folder(),id=randomUUID(),dest=path.join(root,id);
  fs.mkdirSync(dest);
  const config=JSON.stringify({peft_type:"LORA",task_type:"CAUSAL_LM",r:4,lora_alpha:8,target_modules:["q_proj","v_proj"]});
  const report=JSON.stringify({format:3,ok:true,id,parent:"",parentSha256:"",generation:1,
    trainKeys:examples.slice(0,4).map(v=>digest(v.question)),base:digest("base"),configSha256:digest(config),
    adapterSha256:digest("weights"),approved:true,checks:{heldout:true,baseGeneral:true,general:true,frozen:true,anchors:true},metrics:{anchors:{count:2}}});
  fs.writeFileSync(path.join(dest,"report.json"),report);
  fs.writeFileSync(path.join(dest,"adapter_config.json"),config);fs.writeFileSync(path.join(dest,"adapter_model.safetensors"),"weights");
  let live=2,calls=0;
  function spawn(py,argv,opts){
    calls++;assert.equal(argv.at(-2),"--verify-live");assert.equal(argv.at(-1),dest);
    assert(!opts.shell&&opts.env.DONGBEAN_ADAPTER===undefined);
    const proc=new EventEmitter();
    proc.stdin=new PassThrough();proc.stdout=new PassThrough();
    proc.stdin.on("finish",()=>{
      proc.stdout.write(JSON.stringify({ok:true,id,digest:digest(fs.readFileSync(path.join(dest,"report.json"))),approved:true,live}));
      proc.emit("close",0);
    });
    return proc;
  }
  const resolveLocal=require("node:module").createRequire(require.resolve("../electron/labTraining.cjs"));
  new Function("module","require",code)(source,key=>key==="node:child_process"?{spawn}:resolveLocal(key));
  const training=source.exports.training({folder:root,root,py:"fake",env:{DONGBEAN_ADAPTER:"other"}});
  await assert.rejects(training.select(id,{live:true,expected:"invalid"}));assert.equal(calls,0);
  const options={live:true,expected:digest(report)};
  await assert.rejects(training.select(id,options));assert.equal(training.status().selected,"");
  live=3;let checks=0;
  await assert.rejects(training.select(id,{...options,guard(){if(++checks===3)throw Error("已撤销")}}),/已撤销/);
  assert.equal(training.status().selected,"");
  assert.equal((await training.select(id,options)).selected,id);
  assert.deepEqual(training.binding(),{id,digest:digest(report)});
  assert.equal((await training.select("")).selected,"");
  // A training report alone cannot make a candidate eligible when automatic
  // activation requires independent generation tests.
  const gated=JSON.stringify({...JSON.parse(report),requiresReview:true});
  fs.writeFileSync(path.join(dest,"report.json"),gated);
  const waiting=training.status().versions[0];
  assert.equal(waiting.approved,false);assert.equal(waiting.qualified,true);
  await assert.rejects(training.select(id));
  const decision={...options,expected:digest(gated)};
  await assert.rejects(training.select(id,decision));
  assert.equal(training.status().selected,"");
  const review={candidate:{id},parent:{id:""},vsBase:{lost:0},vsParent:{lost:0},trend:{consistent:true},suiteId:digest("suite"),pass:true};
  const blindKeys=examples.slice(8,10).flatMap(r=>[r.question,r.answer].map(v=>digest(id+"\0"+v)));
  await training.select(id,{...decision,review,blindKeys});
  const file=path.join(dest,"acceptance.json"),receipt=fs.readFileSync(file,"utf8");
  assert.doesNotMatch(receipt,/合成问题|合成答案/);
  assert.deepEqual(JSON.parse(receipt).blindKeys,blindKeys);
  const reopened=source.exports.training({folder:root,root,py:"fake",env:{}});
  const prior=reopened.priorReviewFilter(),before=calls;
  assert.ok(prior({question:"合成问题８",answer:"更改"}));
  assert.ok(prior({question:"不同问题",answer:"合成 答案 9!"}));
  assert.ok(!prior(examples[0]));
  await assert.rejects(reopened.train(examples,anchors),/盲测/);
  assert.equal(calls,before);
  fs.writeFileSync(file,JSON.stringify({...JSON.parse(receipt),blindKeys:["not valid"]}));
  assert.equal(reopened.status().invalidSelection,true);
});
