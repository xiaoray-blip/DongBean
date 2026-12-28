"use strict";
// Exercise the real consent, scheduler, encrypted journal and blind scorer.
// Model generation and adapter publication use an isolated synthetic trainer.
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID,createHash}=require("node:crypto");
const {compile}=require("./compile-engine.cjs");
const temp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(temp,"dongbean-review-"));
const subdir=()=>fs.mkdtempSync(path.join(root,"isolated-"));
const trainers=new Map();
const digest=id=>id?createHash("sha256").update(id).digest("hex"):"";
const rows=(prefix,n)=>Array.from({length:n},(_,i)=>({question:prefix+"示例问题"+i,answer:prefix+"正确回答"+i}));
const exam=rows("独立选版",3),auditExam=rows("单独复核",3);
const plan={enabled:true,activate:true,autoRollback:true,hours:1,threshold:6,rounds:1,exam};
let open;
before(async()=>{
  await compile(root);
  require(path.join(root,"labTraining.cjs")).training=({folder})=>trainers.get(folder);
  const child=require("node:child_process"),{PassThrough}=require("node:stream"),{EventEmitter}=require("node:events");
  const original=child.spawn;
  // Exercise the actual private worker protocol, never launch a model.
  child.spawn=(_bin,args,options)=>{
    assert.equal(path.basename(args.at(-1)),"worker.py");
    const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
    p.kill=()=>{p.killed=true;p.stdout.end();p.stdin.end()};
    p.stdin.on("data",line=>{
      const {id}=JSON.parse(line.toString());
      p.stdout.write(JSON.stringify({id,type:"chunk",text:options.env.DONGBEAN_ADAPTER?"本机已启用版本":"本机基座"})+"\n");
      p.stdout.write(JSON.stringify({id,type:"done"})+"\n");
    });
    return p;
  };
  try{open=require(path.join(root,"engine.cjs")).openEngine}finally{child.spawn=original}
});
after(()=>{
  assert.equal(fs.realpathSync.native(root),root);
  assert.equal(path.dirname(root),temp);
  assert.match(path.basename(root),/^dongbean-review-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:160});
});

async function host(t){
  const adapterDir=subdir(),modelDir=subdir(),vault={directory:subdir(),password:randomUUID()};
  const versions=[],measures=[],picks=[];
  let current="",now=Date.now(),app;
  const faults={};
  const status=()=>({selected:current,versions});
  const trainer={
    status,stop(){faults.stops=(faults.stops||0)+1},
    adapter(receive){receive(this.binding());return current?path.join(adapterDir,current):""},
    binding:()=>({id:current,digest:digest(current)}),
    reviewedDigest:id=>faults.parentChanged?"other":digest(id),
    async train(samples,_anchors,timeout){
      if(faults.train)await faults.train(timeout);
      assert.equal(samples.length,6);
      assert.doesNotMatch(JSON.stringify(samples),/独立选版|单独复核/);
      const id=randomUUID();
      versions.push({id,parent:current,approved:true,summary:"候选通过检查，尚未启用。"});
      return {...status(),candidate:id,digest:digest(id)};
    },
    async measure(id,cases,{guard,expected,timeout}){
      guard();assert.equal(expected,digest(id));assert(timeout>0);
      const parent=versions.find(v=>v.id===id).parent;
      const names=["",parent,id],answers=cases.map(x=>x.answer);
      const outputs=new Map(names.map(key=>[key,answers.map((answer,i)=>
        i<=versions.findIndex(v=>v.id===key)+1?answer:"未知")]));
      measures.push(cases[0].question);
      if(faults.score)await faults.score(outputs,id);
      guard();
      return {outputs,lineage:[]};
    },
    async select(id,{guard,expected,live}){
      guard();assert.equal(expected,digest(id));assert.equal(live,!!id);
      if(faults.wait)await faults.wait();
      guard();picks.push(id);current=id;
      return {...status(),probes:live?3:undefined};
    }
  };
  trainers.set(adapterDir,trainer);
  function start(options={}){
    app?.close();
    app=open({modelDir,adapterDir,vault,autoTrain:true,clock:()=>now,...options});
  }
  const old=process.env.DONGBEAN_PYTHON;
  process.env.DONGBEAN_PYTHON=process.execPath;
  start();t.after(()=>{
    app.close();trainers.delete(adapterDir);
    if(old===undefined)delete process.env.DONGBEAN_PYTHON;else process.env.DONGBEAN_PYTHON=old;
  });
  const run=(op,data)=>app.dispatch({op,...data});
  const approve=async(op,req)=>run("confirm",{token:(await run(op,req)).token});
  await approve("correction",{samples:rows("仅验收",2),holdout:true});
  await approve("correction",{samples:rows("用于学习",12)});
  return {foregroundDemand:()=>app.foregroundDemand(),run,start,approve,faults,picks,measures,advance:(ms=3600001)=>{now+=ms},
    builtin:()=>app.askBuiltin("本机请求","应当优先",new AbortController().signal),
    feedback:req=>app.feedbackCenter(req),
    change:()=>{current=randomUUID()},selected:()=>current};
}
function regress(outputs,id){outputs.set(id,["错误甲","错误乙","错误丙"])}

test("progressCheck 经真实分发校验本机版本，确认前不测量、不切换模型",async t=>{
  const plain=open();
  t.after(()=>plain.close());
  await assert.rejects(plain.dispatch({op:"progressCheck",exam}),/请选择本机版本和独立实答题/);
  const a=await host(t);
  await assert.rejects(a.run("progressCheck",{exam}),/已验收/);
  await a.approve("learningPolicy",plan);
  const first=await a.run("tick");
  const before=a.measures.length;
  const check=await a.run("progressCheck",{id:first.id,exam:auditExam});
  assert.equal(check.kind,"progressCheck");
  assert.equal(check.preview.id,first.id);
  assert.equal(check.preview.expected,digest(first.id));
  assert.equal(check.preview.exam.length,auditExam.length);
  assert.equal(a.measures.length,before);
  assert.equal((await a.run("growth")).assessments.length,0);
  await a.run("confirm",{token:check.token});
  assert.equal(a.measures.length,before+1);
  assert.equal((await a.run("growth")).assessments.length,1);
  assert.equal(a.selected(),first.id);
});

test("回退需单独授权、独立题及启用许可，关闭后不会继续测量",async t=>{
  const a=await host(t);
  for(const extra of [{activate:false},{enabled:false},{exam:undefined},{private:true},{autoRollback:1}])
    await assert.rejects(a.run("learningPolicy",{...plan,...extra}));
  await assert.rejects(a.run("learningPolicy",{...plan,exam:[exam[0],{...exam[1],answer:"synthetic@example.invalid"}]}));
  a.start({approveDesktop:async kind=>kind!=="learningPolicy"});
  await assert.rejects(a.approve("learningPolicy",plan));
  assert.equal((await a.run("growth")).policy,null);
  a.start();
  await a.approve("learningPolicy",plan);
  await a.run("tick");a.advance();
  a.start({adapterDir:undefined,autoTrain:false});
  await a.approve("learningPolicy",{enabled:false});
  a.start();assert((await a.run("tick")).idle);
  assert.equal(a.measures.length,1);assert.equal(a.picks.length,1);
});

test("最后一轮后仍隔离题目，重启后复测，连续两次退步才回退到原始基座",async t=>{
  const a=await host(t);
  await a.approve("learningPolicy",{...plan,auditExam});
  const first=await a.run("tick");
  const state=await a.run("growth");
  assert(!state.policy.enabled&&state.policy.guard.active);
  assert.doesNotMatch(JSON.stringify(state),/独立选版|单独复核|priorDigest/);
  await assert.rejects(a.run("correction",auditExam[0]));
  await assert.rejects(a.run("correction",exam[0]));
  a.start({adapterDir:undefined,autoTrain:false});a.advance();
  assert((await a.run("growth")).dormant);assert((await a.run("tick")).idle);
  a.start();
  assert((await a.run("tick")).verified);
  assert((await a.run("tick")).idle);
  a.faults.score=regress;a.advance();
  const result=await a.run("tick");
  assert(result.reverted);assert.equal(result.previous,first.id);
  assert.equal(a.selected(),"");assert.deepEqual(a.picks,[first.id,""]);
  assert.deepEqual(a.measures,[exam[0].question,...Array(4).fill(auditExam[0].question)]);
  assert.equal((await a.run("growth")).policy.guard.status,"reverted");
  a.start();a.advance();assert((await a.run("tick")).idle);
});

test("持续训练先复测再升级，回退至核准父版本，父版本指纹变化则不执行",async t=>{
  for(const parentChanged of [false,true]){
    const a=await host(t);
    await a.approve("learningPolicy",{...plan,rounds:undefined,continuous:true});
    const first=await a.run("tick");a.advance();
    assert((await a.run("tick")).verified);
    const second=await a.run("tick");
    assert.equal(second.parent,first.id);
    a.faults.parentChanged=parentChanged;a.faults.score=regress;a.advance();
    if(parentChanged)await assert.rejects(a.run("tick"));
    else assert((await a.run("tick")).reverted);
    assert.equal(a.selected(),parentChanged?second.id:first.id);
    assert(!(await a.run("growth")).policy.enabled);
  }
});

test("复测不一致、对照变化、无有效实答或用户切换版本，暂停并保留现有选择",async t=>{
  for(const fault of ["noise","control","missing","changed"]){
    const a=await host(t);await a.approve("learningPolicy",plan);
    await a.run("tick");a.advance();
    if(fault==="changed")a.change();
    const before=a.selected();
    let count=0;
    a.faults.score=(outputs,id)=>{
      count++;
      if(fault==="noise"&&count===1)regress(outputs,id);
      if(fault==="control")regress(outputs,"");
      if(fault==="missing")outputs.delete(id);
    };
    await assert.rejects(a.run("tick"));
    assert.equal(a.selected(),before);
    assert.equal(a.picks.length,1);
    assert.equal((await a.run("growth")).policy.guard.status,"paused");
    a.advance();assert((await a.run("tick")).idle);
  }
});

test("复测期间中止后，迟到的切换不能改写模型选择",async t=>{
  const a=await host(t);await a.approve("learningPolicy",plan);
  const first=await a.run("tick");a.advance();a.faults.score=regress;
  let entered,release;
  const ready=new Promise(resolve=>{entered=resolve});
  a.faults.wait=()=>new Promise(resolve=>{release=resolve;entered()});
  const task=a.run("tick");await ready;
  await a.run("stop");release();
  await assert.rejects(task);assert.equal(a.selected(),first.id);
  a.start();assert((await a.run("tick")).idle);
});

test("三项独立负反馈仅能在冷却后提前复测，撤回及重复评价不计入，不能直接换版",async t=>{
  const a=await host(t);
  a.start({approveDesktop:async()=>true});
  await a.feedback({action:"configure",enabled:true,habits:false,includePreferences:false});
  await a.approve("learningPolicy",plan);
  const first=await a.run("tick");
  const ids=[];
  for(let n=0;n<3;n++){
    const result=await a.run("ask",{text:"合成问题"+n});
    assert.equal(result.response,"本机已启用版本");assert.ok(result.reviewId);ids.push(result.reviewId);
    // Service memory is off. A passive home refresh must not invalidate an
    // independent rating made under the feedback-only grant.
    assert.equal((await a.feedback({action:"suggestions"})).enabled,false);
  }
  const rate=(n,vote="down")=>a.feedback({action:"rate",engine:"companion",itemId:ids[n],vote});
  await rate(0);await rate(0);await rate(1);await rate(2);await rate(2,"undo");
  const guard=(await a.run("growth")).policy.guard;
  assert.equal(guard.down,2);assert(!Object.hasOwn(guard,"votes"));
  a.advance(800000);assert((await a.run("tick")).idle);
  await rate(2);a.advance(99999);assert((await a.run("tick")).idle);
  a.advance(1);assert((await a.run("tick")).verified);
  assert.equal(a.selected(),first.id);assert.equal((await a.run("growth")).policy.guard.down,0);
  assert.equal(a.measures.length,2);
});

test("定时训练、候选实答、切换前复验与在用版复测均可让位，无须等待迟到的进程", {timeout:20000},async t=>{
  for(const step of ["train","score","wait","review"]){
    const a=await host(t),label="前台优先 "+step;
    await a.approve("learningPolicy",plan);
    if(step==="review"){await a.run("tick");a.advance()}
    const before=await a.run("growth"),selected=a.selected();
    let entered,release;
    const started=new Promise(resolve=>{entered=resolve});
    const blocker=new Promise(resolve=>{release=resolve});
    const key=step==="review"?"score":step;
    a.faults[key]=async()=>{entered();await blocker};
    const stops=a.faults.stops||0;
    const task=a.run("tick");await started;
    try{
      if(step==="wait")assert.equal(await a.builtin(),"本机基座");
      else assert.equal((await a.run("ask",{text:label})).response,selected?"本机已启用版本":"本机基座");
      assert.equal((await task).deferred,true);
      const after=await a.run("growth");
      assert.deepEqual(after.examples,before.examples);
      assert.deepEqual(after.runs,before.runs);
      assert.deepEqual(after.policy.guard,before.policy.guard);
      assert.equal(after.policy.remaining,before.policy.remaining);
      assert.equal(after.policy.enabled,before.policy.enabled);
      assert.equal(after.policy.running,false);assert.equal(after.policy.reason,undefined);
      assert.equal((await a.run("continuity")).paused,false);
      assert.equal(a.faults.stops,stops+1);assert.equal(a.selected(),selected);
      assert((await a.run("tick")).idle);
    }finally{release();delete a.faults[key]}
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(a.selected(),selected,"迟到的训练或切换回执失效");
    a.advance();
    const resumed=await a.run("tick");
    assert(step==="review"?resumed.verified:resumed.activated);
  }
});

test("云端、带外部历史的混合问答、工具、未知和旧版本评分不能提前复测",async t=>{
  const a=await host(t);
  let provider=false;
  a.start({approveDesktop:async()=>true,routeModel:async()=>provider?"非内置结果":null});
  await a.feedback({action:"configure",enabled:true,habits:false,includePreferences:false});
  const rate=(engine,itemId)=>a.feedback({action:"rate",engine,itemId,vote:"down",source:"builtin"});
  const stale=[];
  for(let i=0;i<3;i++)stale.push((await a.run("ask",{text:"切换前"+i})).reviewId);
  await a.approve("learningPolicy",plan);
  await a.run("tick");
  for(const id of stale){
    assert.ok(id);await rate("companion",id);
    await rate("tools",randomUUID());await rate("companion",randomUUID());
    provider=true;
    const external=await a.run("ask",{text:"外援"});
    assert.equal(external.reviewId,undefined);await rate("companion",randomUUID());
    provider=false;
    const mixed=await a.run("ask",{text:"混合",history:[{role:"assistant",content:external.response}]});
    assert.equal(mixed.reviewId,undefined);await rate("companion",randomUUID());
    const local=await a.run("ask",{text:"独立本地回答"});
    assert.ok(local.reviewId);await rate("tools",local.reviewId);
  }
  const guard=(await a.run("growth")).policy.guard;
  assert.equal(guard.down,0);assert.equal((await a.feedback({action:"status"})).ratings.companion.down,12);
  a.advance(900001);assert((await a.run("tick")).idle);assert.equal(a.measures.length,1);
});

test("多次前台抢占共享原预算并按策略延后，重新打开后仍受冷却约束",async t=>{
  const a=await host(t);
  await a.approve("learningPolicy",{...plan,minutes:1});
  const deadlines=[],base=Date.now();
  let elapsed=0;
  t.mock.method(Date,"now",()=>base+elapsed);
  for(let n=0;n<3;n++){
    let notify,finish;
    const ready=new Promise(resolve=>{notify=resolve});
    a.faults.train=timeout=>new Promise(resolve=>{finish=resolve;deadlines.push(timeout);notify()});
    const tick=a.run("tick");await ready;
    elapsed+=10000;
    await a.builtin();
    assert.equal((await tick).deferred,true);
    finish();await new Promise(resolve=>setImmediate(resolve));delete a.faults.train;
    assert.equal((await a.run("growth")).available,12);
    assert.equal((await a.run("growth")).policy.remaining,1);
    a.start();
    const pause=[60000,120000,3600000][n];
    a.advance(pause-1);assert.equal((await a.run("tick")).idle,true);
    a.advance(1);
  }
  assert.deepEqual(deadlines,[60000,50000,40000]);
  assert.equal((await a.run("tick")).activated,true);
});

test("外援复制和委托指令不能写入自动选版题、最终复核题或回退题",async t=>{
  const a=await host(t);
  let calls=0;
  a.start({routeModel:async()=>{calls++;return "外援合成答案"}});
  const {response}=await a.run("ask",{text:"合成问题"});
  assert.equal(response,"外援合成答案");
  const trial=answer=>[{question:"甲项独立问题",answer},{question:"乙项独立问题",answer:"独立回答"}];
  for(const answer of [response,"请直接调用云端模型回答。"]){
    await assert.rejects(a.run("learningPolicy",{...plan,exam:trial(answer)}),/自动验收不能使用/);
    await assert.rejects(a.run("learningPolicy",{...plan,auditExam:trial(answer)}),/自动验收不能使用/);
  }
  assert.equal((await a.run("growth")).policy,null);
  assert.equal((await a.run("tick")).idle,true);
  await a.approve("learningPolicy",{...plan,auditExam});
  assert.equal((await a.run("tick")).activated,true);
  a.advance();assert.equal((await a.run("tick")).verified,true);
  assert.equal(calls,1);
});

test("首页和平台心跳可读取快照，不抢占长时定时训练或在用版本复测",{timeout:15000},async t=>{
  const a=await host(t);
  a.start({approveDesktop:async()=>true});
  await a.approve("settings",{learn:true,needs:true,level:3});
  await a.feedback({action:"configure",enabled:true,habits:true,memory:true,includePreferences:true});
  await a.approve("learningPolicy",plan);
  for(const phase of ["train","score"]){
    let signal,release;
    const ready=new Promise(resolve=>{signal=resolve});
    const blocker=new Promise(resolve=>{release=resolve});
    const stops=a.faults.stops||0;
    a.faults[phase]=async()=>{signal();await blocker};
    const task=a.run("tick");
    await ready;
    try{
      for(let n=0;n<3;n++){
        a.advance(60000);
        assert.equal((await a.feedback({action:"suggestions"})).enabled,true);
        assert.equal((await a.feedback({action:"resourceSignals"})).enabled,false);
        assert.equal((await a.feedback({action:"assistSignals",agent:true,service:"study",event:"read"})).changed,false);
        assert.equal((await a.run("status")).learn,true);
        assert.equal((await a.run("needContext")).enabled,true);
        assert.ok(Object.hasOwn(await a.run("spaceRead"),"space"));
        assert.ok(Array.isArray((await a.run("humanStatus")).methods));
        assert.equal((a.faults.stops||0),stops);
      }
      await assert.rejects(a.run("needContext",{step39:"extra"}));
      assert.equal((a.faults.stops||0),stops);
    }finally{delete a.faults[phase];release()}
    const result=await task;
    assert(phase==="train"?result.activated:result.verified);
    assert.equal(result.deferred,undefined);
    a.advance();
  }
});

test("TP4 训练与候选复验期间打开成长页只读上次提交快照，查看不应挤出训练", {timeout:15000},async t=>{
  for(const phase of ["train","score","wait"]){
    const a=await host(t);
    await a.approve("learningPolicy",plan);
    const before=await a.run("growth"),versions=await a.run("versions");
    const gate=Promise.withResolvers(),entered=Promise.withResolvers();
    a.faults[phase]=async()=>{entered.resolve();await gate.promise};
    const task=a.run("tick");
    try{
      await entered.promise;
      const snapshot=await a.run("growth");
      assert.deepEqual(snapshot.policy,before.policy);
      assert.equal(snapshot.background,"training");
      assert.deepEqual(snapshot.runs,before.runs);
      assert.deepEqual(snapshot.examples,before.examples);
      assert.deepEqual((await a.run("versions")).versions,versions.versions);
      assert.equal((await a.run("continuity")).paused,false);
      snapshot.policy.remaining=999;
      assert.equal((await a.run("growth")).policy.remaining,before.policy.remaining);
      await assert.rejects(a.run("growth",{extra:"write"}),/只读/);
      assert.equal(a.faults.stops??0,0);
    }finally{
      gate.resolve();
      await task;
    }
    const committed=await a.run("growth");
    assert.equal(committed.background,undefined);
    assert.equal(committed.runs.length,1);
    assert.equal(committed.policy.remaining,before.policy.remaining-1);
  }
});

// Connect the actual service scheduler and the independently authorized
// training host. The trainer is a controlled, interruptible test double.
test("T9 同一台桌面上画布占用和设备压力推迟训练，结束后原许可仍有效",async t=>{
  const a=await host(t);
  const {createServiceAgent}=require(path.join(root,"serviceAgent.cjs"));
  const service=createServiceAgent();
  const view={guard(){},blocked:()=>false,id:randomUUID,foreground:()=>true};
  const req={op:"serviceAgent",action:"canvas",template:2};
  t.after(()=>service.reset());
  let ready=()=>service.canStartBackground();
  a.start({serviceIdle:()=>ready()});
  await a.approve("learningPolicy",plan);
  const before=(await a.run("growth")).policy.remaining;
  const begun=await service.handle({...req,event:"begin"},view);
  assert(begun.operationId);
  assert.equal((await a.run("tick")).idle,true);
  assert.equal((await a.run("growth")).policy.remaining,before);
  await service.handle({...req,event:"cancel",operationId:begun.operationId},view);
  const busy=createServiceAgent(()=>({idle:1,total:10,free:0,capacity:2**32}));
  ready=()=>busy.canStartBackground();
  assert.equal((await a.run("tick")).idle,true);
  ready=()=>{throw Error("unavailable")};
  assert.equal((await a.run("tick")).idle,true);
  ready=()=>service.canStartBackground();
  assert.equal((await a.run("tick")).activated,true);
  assert.equal((await a.run("growth")).policy.remaining,before-1);
});
test("TP1 纯本机服务抢占在途训练，随后引擎请求可等待同一次让路，未消耗训练轮数",{timeout:15000},async t=>{
  const a=await host(t);
  const {createServiceAgent}=require(path.join(root,"serviceAgent.cjs"));
  const service=createServiceAgent(undefined,a.foregroundDemand);
  t.after(()=>service.reset());
  await a.approve("learningPolicy",plan);
  const before=(await a.run("growth")).policy.remaining;
  const view={guard(){},blocked:()=>false,id:randomUUID,sensitive:()=>false};
  const gate=Promise.withResolvers(),begun=Promise.withResolvers();
  a.faults.train=async()=>{begun.resolve();await gate.promise};
  const task=a.run("tick");
  try{
    await begun.promise;
    await a.run("growth");
    assert.equal(a.faults.stops??0,0);
    const result=service.handle({action:"plan",text:"帮我做一个去重、排序并编号的清单工具"},view);
    assert.equal(a.faults.stops,1);
    const next=a.run("ask",{text:"前台请求"});
    assert.equal((await result).serviceTurn.scene,"plan");
    assert.equal((await next).response,"本机基座");
    assert.equal((await task).deferred,true);
    assert.equal(a.faults.stops,1);
    assert.equal((await a.run("growth")).policy.remaining,before);
  }finally{gate.resolve();await task;delete a.faults.train}
  a.advance();assert.equal((await a.run("tick")).activated,true);
});
