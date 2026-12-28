"use strict";
// Only the numerical trainer and the native button are substituted. The
// encrypted profile, host scheduler, blind scoring, service and DATA gates
// run in the local engine. Never load a model or use a personal profile.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const lab=require("../release/engine/labTraining.cjs");
const {openEngine}=require("../release/engine/engine.cjs");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");
const {privateText}=require("../release/engine/feedbackCenter.cjs");
const samples=Array.from({length:6},(_,i)=>({question:"合成题"+i,answer:"合成解"+i}));
const anchors=[{question:"独立验收甲",answer:"旧答甲"},{question:"独立验收乙",answer:"旧答乙"}];
const exam=[{question:"独立实答丙",answer:"新答丙"},{question:"独立实答丁",answer:"新答丁"}];
const hash=value=>createHash("sha256").update(value).digest("hex");
const policy={enabled:true,activate:true,threshold:6,minutes:1,hours:1,rounds:1,exam,criterion:"gain"};

function fixture(t){
  const parent=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(parent,"dongbean-lora-review-"));
  const dir=()=>fs.mkdtempSync(path.join(root,"local-"));
  const vault={directory:dir(),password:randomUUID()},adapterDir=dir(),modelDir=dir();
  let selected="",changed=false,effect="gain",time=new Date(2026,4,4,12).valueOf();
  const versions=[],batches=[],decisions=[],taskId=randomUUID();
  const binding=()=>({id:selected,digest:changed?hash("other"):selected?hash(selected):""});
  const status=()=>({versions,selected,invalidSelection:false});
  const trainer={status,binding,stop(){},async train(approved,review,ms,gentle,deferred){
    batches.push({approved,review});
    const id=randomUUID();
    versions.push({id,parent:selected,approved:!deferred,qualified:true,summary:"候选已生成。"});
    return {...status(),candidate:id,digest:hash(id)};
  },async measure(id,cases){
    const correct=cases.map(v=>v.answer),wrong=["错误",correct[1]];
    const outputs=new Map([["",effect==="gain"?wrong:correct],[id,effect==="regression"?wrong:correct]]);
    return {outputs,lineage:[]};
  },async select(id,{guard,expected,live}={}){
    guard?.();
    if(id&&live)assert.equal(expected,hash(id));
    const row=versions.find(v=>v.id===id);
    if(row)row.approved=true;
    selected=id;
    return {...status(),probes:live?3:undefined};
  }};
  t.mock.method(lab,"training",()=>trainer);
  const engine=openEngine({adapterDir,modelDir,vault,autoTrain:true,clock:()=>time,
    approveDesktop:async()=>true,routeModel:async()=>assert.fail("forbidden network")});
  assert.equal(typeof engine.trainingReview,"function");
  const service=createServiceAgent();
  t.after(()=>{
    service.reset();engine.close();
    assert.equal(fs.realpathSync.native(root),root);
    assert.equal(path.dirname(root),parent);
    assert.match(path.basename(root),/^dongbean-lora-review-[\w-]{6}$/);
    fs.rmSync(root,{recursive:true,maxRetries:4,retryDelay:100});
  });
  const run=(op,options)=>engine.dispatch({op,...options});
  const commit=async(op,options)=>{
    const {token}=await run(op,options);assert.ok(token);
    return run("confirm",{token});
  };
  const consent=allow=>engine.feedbackCenter({action:"configure",enabled:true,habits:true,memory:true,
    includePreferences:false,platformMemory:true,platformResearch:allow});
  async function setup(allow=true){
    await commit("settings",{learn:true,needs:true,level:4});
    await consent(allow);
  }
  async function train(result="gain"){
    effect=result;
    await commit("correction",{samples:anchors,holdout:true});
    await commit("correction",{samples});
    await commit("learningPolicy",policy);
    return run("tick");
  }
  const send=(event,args={},choose=()=>true)=>{
    const present=["study","studyTrain"].includes(event)?engine.trainingReview():undefined;
    return service.handle({action:"platform",taskId,event,...args},{
      platform:engine.platform,guard(){},id:randomUUID,sensitive:privateText,blocked:()=>false,foreground:()=>true,
      read:op=>engine.dispatch({op}),feedback:req=>engine.feedbackCenter(req),
      confirmSyntheticTraining:async()=>false,
      confirmTrainingReview:present?async signal=>{
        assert.equal(signal.aborted,false);
        const consume=present();
        assert.equal(typeof consume,"function");
        decisions.push("offer");
        if(await choose())return ()=>{decisions.push("read");return consume()};
      }:undefined
    });
  };
  async function ticket(){
    const {design:d}=await send("design",{goal:"按行拆分"});
    const values={version:d.version,inputs:{[d.fields[0].id]:"sample_a\nsample_b"}};
    await send("run",values);
    time+=86400000;
    const {cycle}=await send("run",values);
    assert.equal(cycle.canStudy,true);
    return {version:d.version,runId:cycle.runId};
  }
  return {engine,run,send,commit,ticket,setup,consent,train,batches,decisions,
    advance:n=>time+=n,tamper:()=>changed=true};
}

test("Node 低层训练与正式训练同样筛选，公开合成输入也要单独验收，预览不可篡改",async t=>{
  const f=fixture(t);
  await assert.rejects(f.run("train",{samples}),/独立验收/);
  await assert.rejects(f.run("train",{samples,anchors,private:true}));
  await assert.rejects(f.run("train",{samples,anchors,activate:true}));
  await assert.rejects(f.run("train",{samples:samples.map(row=>({...row,role:"learn"})),anchors}));
  const collision=[...anchors];collision[1]={...anchors[1],answer:"合成 解５？"};
  await assert.rejects(f.commit("train",{samples,anchors:collision}),/去重|验收/);
  const repeated=[...samples];repeated[0]={...samples[0],question:"合成 题５!"};
  await assert.rejects(f.commit("train",{samples:repeated,anchors}),/去重/);
  const unsafe=[...samples];unsafe[0]={...samples[0],answer:"https://example.invalid/demo"};
  await assert.rejects(f.commit("train",{samples:unsafe,anchors}));
  const proposal=await f.run("train",{samples,anchors});
  assert.equal(proposal.preview.activate,false);
  proposal.preview.samples[0].answer="篡改";
  assert.equal(f.batches.length,0);
  const status=await f.run("confirm",{token:proposal.token});
  assert.equal(status.selected,"");
  assert.deepEqual(f.batches,[{approved:samples,review:anchors}]);
  await assert.rejects(f.run("confirm",{token:proposal.token}));
  assert.equal(f.engine.trainingReview(),undefined);
});

for(const [effect,first] of [["gain","RE2"],["regression","RE9"]]){
  test("LoRA 独立实答 "+effect+" 经过单独确认只改变本轮排序，工作模块不启动训练",async t=>{
    const f=fixture(t);await f.setup();
    const ticket=await f.ticket();
    assert.equal(f.engine.trainingReview(),undefined);
    const round=await f.train(effect);
    assert.equal(round.activated,effect==="gain");
    assert.equal(round.progress.pass,effect==="gain");
    const {study}=await f.send("study",ticket);
    assert.equal(study.priority[0],first);
    assert.ok(study.factors.includes("adapter-"+effect));
    assert.doesNotMatch(JSON.stringify(study),/合成题|独立实答|新答|digest|suiteId|vsParent|candidate|[0-9a-f]{24}/);
    assert.deepEqual(f.decisions,["offer","read"]);
    assert.equal(f.engine.trainingReview(),undefined);
    await f.send("studyStop",ticket);
    const again=await f.send("study",ticket);
    assert.ok(!again.study.factors.some(x=>x.startsWith("adapter-")));
    assert.equal(f.batches.length,1);
  });
}
test("跳过 LoRA 结论仍能继续本机研究，拒绝合成训练不自动授予任何新权限",async t=>{
  const f=fixture(t);await f.setup();
  const ticket=await f.ticket();await f.train();
  await assert.rejects(f.send("studyTrain",ticket),/合成训练/);
  assert.deepEqual(f.decisions,[]);
  const {study}=await f.send("study",ticket,()=>false);
  assert.equal(study.state,"running");
  assert.ok(!study.factors.some(x=>x.startsWith("adapter-")));
  assert.deepEqual(f.decisions,["offer"]);
  assert.equal(f.engine.trainingReview(),undefined);
  assert.equal(f.batches.length,1);
});
test("无研究许可、平分、模型换版、过期、用户撤销、暂停后恢复均无法带入 LoRA 结论",async t=>{
  for(const why of ["denied","flat","changed","expired","withdrawn","stopped"]){
    await t.test(why,async t=>{
      const f=fixture(t);
      await f.setup(why!=="denied");
      await f.train(why==="flat"?"flat":"gain");
      if(["denied","flat"].includes(why)){
        assert.equal(f.engine.trainingReview(),undefined);return;
      }
      const present=f.engine.trainingReview(),claim=present();
      assert.equal(present(),undefined);
      if(why==="expired")f.advance(3600000);
      if(why==="changed")f.tamper();
      if(why==="withdrawn"){await f.consent(false);await f.consent(true)}
      if(why==="stopped"){await f.run("stop");await f.commit("resumeWork")}
      assert.equal(claim(),undefined);
      assert.equal(f.engine.trainingReview(),undefined);
    });
  }
});
test("确认期间研究授权变化，最终复核不再读取 LoRA 结果",async t=>{
  const f=fixture(t);await f.setup();
  const ticket=await f.ticket();await f.train();
  await assert.rejects(f.send("study",ticket,async()=>{await f.consent(false);return true}));
  assert.deepEqual(f.decisions,["offer"]);
  assert.equal(f.batches.length,1);
});
