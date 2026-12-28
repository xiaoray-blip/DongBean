"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {create}=require("../electron/feedbackCenter.cjs");
const base={enabled:true,habits:true,memory:true,platformMemory:true,includePreferences:false};
const one={accepted:1,dismissed:0,failed:0,days:1};

function fixture(){
  let data={paused:false,examples:[]},center,resets=0,time=new Date(2026,0,10,12).getTime();
  const env={learningAllowed:true,needsAllowed:true,level:3},prompts=[];
  const controls={quiet:false,fail:false,approve(){}};
  function reopen(){
    data=JSON.parse(JSON.stringify(data));
    center=create({data,persistence:true,now:()=>time,context:()=>env,quiet:()=>controls.quiet,
      capabilities:{convert:{domain:"workflow",kind:"action"}},
      resetFeedback:()=>resets++,
      save(){if(controls.fail)throw Error("写入失败")},
      async approve(kind,info){prompts.push({kind,...info});controls.approve()}});
  }
  reopen();
  const send=(action,patch)=>center.handle({action,...patch});
  const configure=patch=>send("configure",{...base,...patch});
  const grant=()=>configure({platformResearch:true});
  const read=async(event="read",patch)=>(await send("platformSignals",{agent:true,event,
    domain:"workflow",code:"convert",input:"text",output:"lines",capability:"local.clean",
    ...(event==="read"?{}:{token:randomUUID()}),...patch})).platform;
  return {get data(){return data},get resets(){return resets},get center(){return center},
    env,prompts,controls,reopen,send,configure,grant,read,next:(days=1)=>time+=days*86400000};
}

test("本机建议策略研究默认关闭，需单独确认工作模块记忆与研究用途",async()=>{
  const f=fixture();
  assert.equal((await f.send("status")).platformResearch,false);
  assert.equal((await f.configure()).platformResearch,false);
  assert.equal((await f.read("complete")).research,false);
  await assert.rejects(f.configure({platformResearch:"true"}));
  await assert.rejects(f.configure({platformResearch:true,platformMemory:false}));
  await assert.rejects(f.read("complete",{research:true}));
  await assert.rejects(f.read("complete",{agent:false}));
  assert.equal(f.prompts.length,1);
  f.controls.approve=()=>{throw Error("取消")};
  await assert.rejects(f.grant(),/取消/);
  assert.equal((await f.read()).research,false);
  f.controls.approve=()=>{f.env.needsAllowed=false};
  await assert.rejects(f.grant(),/权限已改变/);
  f.env.needsAllowed=true;
  f.controls.approve=()=>{};
  const ready=await f.grant();
  assert.equal(f.prompts.at(-1).kind,"feedbackConsent");
  assert.match(f.prompts.at(-1).notice,/允许本机建议策略研究。.*本次授权后.*不外发.*不用于训练/);
  assert.equal(ready.platformResearch,true);
  assert.equal(ready.includePreferences,false);
  assert.equal((await f.read()).researchSample,undefined);
  assert.deepEqual(f.data.examples,[]);
});

test("既往记录、同日改写与撤销独立于研究样本，重启后仍按授权区分",async()=>{
  const f=fixture();
  await f.configure();
  await f.read("dismissed");
  f.next();
  await f.read("failed");
  f.reopen();
  await f.grant();
  const token=randomUUID();
  const fresh=await f.read("complete",{token});
  assert.deepEqual(fresh.researchSample,one);
  assert.deepEqual(fresh.actions.convert,{...one,days:2,dismissed:1});
  assert.deepEqual((await f.read("failed",{token})).researchSample,one);
  const undone=await f.read("undo",{token});
  assert.equal(undone.researchSample,undefined);
  assert.deepEqual(undone.actions.convert,{accepted:0,dismissed:1,failed:1,days:2});
  await f.read("complete");
  f.next();
  await f.read("failed");
  f.reopen();
  assert.deepEqual((await f.read()).researchSample,{...one,days:2,failed:1});
  assert.equal((await f.read("read",{capability:"local.other"})).researchSample,undefined);
  assert.equal((await f.read("read",{output:"table"})).researchSample,undefined);
  assert.ok(!JSON.stringify(f.data).includes(token));
  assert.ok(!JSON.stringify(f.data).includes("local.clean"));
  assert.ok(!Object.hasOwn(await f.send("status"),"researchSample"));
  assert.equal(f.center.recall("workflow","整理一下")?.context,"");
  await f.configure({includePreferences:true});
  assert.equal((await f.read()).research,true);
  assert.deepEqual(f.data.examples,[]);
  f.next(29);
  assert.deepEqual((await f.read()).researchSample,{...one,accepted:0,failed:1});
  f.next();
  assert.equal((await f.read()).researchSample,undefined);
});

test("撤权取消服务并移除研究资格，保留普通记忆，再次开启不补采",async()=>{
  const f=fixture();
  await f.grant();
  const token=randomUUID();
  await f.read("complete",{token});
  const before=f.resets;
  const status=await f.configure({platformResearch:false});
  assert.equal(f.resets,before+1);
  assert.equal(status.platformResearch,false);
  assert.equal(status.platformMemory,true);
  assert.equal(f.prompts.length,1);
  assert.doesNotMatch(JSON.stringify(f.data.feedback.platformHistory),/research/);
  f.reopen();
  assert.equal((await f.read()).research,false);
  assert.deepEqual((await f.read()).actions.convert,one);
  await f.grant();
  assert.equal((await f.read("undo",{token})).researchSample,undefined);
  assert.deepEqual((await f.read()).actions.convert,one);
  await f.read("complete");
  assert.equal((await f.configure({platformMemory:false})).platformResearch,false);
  assert.equal(f.data.feedback.platformHistory,undefined);
  assert.equal((await f.configure()).platformResearch,false);
  assert.equal((await f.read()).researchSample,undefined);
});

test("暂停、私密、遗忘、保存失败和清空均阻止不合规研究",async()=>{
  const f=fixture();
  await f.grant();
  await f.read("complete");
  await assert.rejects(f.read("read",{private:true}));
  f.controls.quiet=true;
  await assert.rejects(f.read());
  f.controls.quiet=false;
  assert.equal((await f.read("pause")).researchSample,undefined);
  assert.equal((await f.read("failed")).researchSample,undefined);
  assert.deepEqual((await f.read("resume")).researchSample,one);
  f.controls.fail=true;
  await assert.rejects(f.read("failed"),/写入失败/);
  f.controls.fail=false;
  assert.deepEqual((await f.read()).researchSample,one);
  const before=f.resets;
  await f.send("forget",{key:"platform:workflow"});
  assert.equal(f.resets,before+1);
  assert.equal((await f.read()).researchSample,undefined);
  await f.read("complete");
  f.data.paused=true;
  await assert.rejects(f.read());
  assert.equal((await f.configure({platformResearch:false})).platformResearch,false);
  await assert.rejects(f.grant());
  f.data.paused=false;
  await f.grant();
  await f.read("complete");
  assert.equal((await f.send("clear")).platformResearch,false);
  assert.equal(f.data.feedback,undefined);
  assert.equal((await f.read()).research,false);
});

test("撤回上游习惯学习或需求发现授权时同步清理服务研究",async()=>{
  for(const key of ["learningAllowed","needsAllowed"]){
    const f=fixture();
    await f.grant();
    await f.read("complete");
    const before=f.resets;
    f.env[key]=false;
    assert.equal((await f.read()).research,false);
    f.center.record({op:"confirm"},{applied:true});
    assert.equal(f.resets,before+1);
    assert.equal(f.data.feedback.platformResearch,false);
    assert.equal(f.data.feedback.platformHistory,undefined);
    f.env[key]=true;
    assert.equal((await f.read()).research,false);
  }
});
