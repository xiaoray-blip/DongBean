"use strict";
// Black-box contracts for release/engine. These use a synthetic clock and
// in-memory resources only. No model, network, desktop, or real user profile.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {openEngine}=require("../release/engine/engine.cjs");
const {createCore}=require("../release/engine/core.cjs");

function session(t){
  let now=new Date(2026,11,21,9,15).getTime();
  const clock=()=>now;
  const host=openEngine({clock});
  t.after(()=>host.close());
  const send=(op,params={})=>host.dispatch({op,...params});
  const confirm=p=>send("confirm",{token:p.token});
  const approve=async(op,params)=>confirm(await send(op,params));
  const setup=(title="资料对照",at="09:00")=>approve("setup36",{
    alias:"",identity:{hair:"rose",eyes:"blue",personality:"curious",coat:"hood",presence:true},
    level:3,learn:false,favorites:[],start:"schedule",tone:"linen",motion:false,dock:false,
    flows:[{title,at,day:1,mode:"grid",level:-1,steps:[
      {kind:"library",label:"阅读说明"},{kind:"terminal",label:"检查数据"}]}]
  });
  const rest=board=>send("cyclePreview",{board,aim:"rest",minutes:5});
  return {host,clock,send,confirm,approve,setup,rest,advance:ms=>now+=ms};
}

test("same apps on different boards keep separate trials and a missing capability never changes layout",async t=>{
  const {send,approve,setup}=session(t);
  await approve("settings",{learn:true,needs:true,level:3});
  const a=await setup("整理样本"),b=await setup("阅读工具","15:00");
  assert.notEqual(a.board,b.board);
  assert.equal(a.trials.length,1);
  assert.equal(b.trials.length,1);
  assert.notEqual(a.trials[0],b.trials[0]);
  const before=await send("needContext");
  assert.equal(before.trials.length,2);
  for(const result of [a,b]){
    const trial=before.trials.find(row=>row.id===result.trials[0]);
    assert.equal(trial.target,result.plans[0]);
    assert.deepEqual(trial.apps,["study","code"]);
  }
  const first=await send("board",{board:a.board}),second=await send("board",{board:b.board});
  await send("needFeedback",{id:a.trials[0],outcome:"failed",reason:"missing"});
  const after=await send("needContext");
  assert.deepEqual(after.issues.map(x=>[x.board,x.plan,x.reason]),[[a.board,a.plans[0],"missing"]]);
  assert.deepEqual(after.trials,[before.trials.find(row=>row.id===b.trials[0])]);
  assert(!after.suggestions.some(row=>row.kind==="design"||row.retryBoard));
  assert.deepEqual(await send("board",{board:a.board}),first);
  assert.deepEqual(await send("board",{board:b.board}),second);
});

test("temporary rest works without learning and defers an actually due offline job until expiry",async t=>{
  const {host,send,approve,setup,rest,confirm,advance}=session(t);
  const {board}=await setup();
  await approve("resource",{name:"测试材料",text:"这是用于验证后台任务暂缓的本机合成样本。"});
  const state=await send("status");
  assert.equal(state.learn,false);
  assert.equal(state.needs.enabled,false);
  const mission=await approve("mission",{ids:[state.resources[0].id],model:false,delayMinutes:0});
  assert.equal(mission.status,"scheduled");
  const preview=await rest(board);
  assert.ok(preview.token&&preview.preview);
  assert(!(await send("needContext")).quiet);
  const result=await confirm(preview);
  assert.ok(typeof result.trial==="string"&&result.trial.length);
  assert.equal((await send("needContext")).quiet,true);
  assert.equal((await send("tick",{id:mission.id,singleStage:true})).idle,true);
  assert.equal((await send("missionStatus",{id:mission.id})).stage,mission.stage);
  advance(5*60000-1);
  assert.equal((await send("needContext")).quiet,true);
  advance(2);
  assert(!(await send("needContext")).quiet);
  assert.equal((await send("status")).learn,false);
  assert.equal((await send("needs")).enabled,false);
  assert.equal(host.initialVaultState().experience38,undefined);
  await send("tick",{id:mission.id,singleStage:true});
  assert.notEqual((await send("missionStatus",{id:mission.id})).stage,mission.stage);
});

test("cycle requests reject private calls and unknown fields before any approval",async t=>{
  const {send,setup}=session(t);
  const {board}=await setup();
  for(const extra of [{private:true},{execute:"unexpected"},{learn:true}]){
    await assert.rejects(send("cyclePreview",{board,aim:"rest",minutes:5,...extra}));
  }
  assert(!(await send("needContext")).quiet);
  assert.equal((await send("status")).learn,false);
});

test("cycle decisions also reject permission fields and private calls",async t=>{
  const {send,approve,confirm,setup,rest}=session(t);
  await approve("settings",{learn:true,needs:true,level:3});
  const {board}=await setup();
  const {trial}=await confirm(await rest(board));
  const decision={trial,decision:"keep",helped:true};
  await assert.rejects(send("cycleDecide",{...decision,execute:"unexpected"}));
  await assert.rejects(send("cycleDecide",{...decision,private:true}));
});

test("a competing approval stays valid and stop or privacy invalidates pending cycle tokens",async t=>{
  const {send,confirm,setup,rest}=session(t);
  const {board}=await setup();
  const settings=await send("settings",{learn:true,needs:true,level:3});
  await assert.rejects(rest(board));
  await confirm(settings);
  assert.equal((await send("needs")).enabled,true);
  for(const end of [()=>send("stop"),()=>send("status",{private:true})]){
    const preview=await rest(board);
    assert.ok(preview.token);
    await end();
    await assert.rejects(confirm(preview));
    assert(!(await send("needContext")).quiet);
  }
});

test("keep persists only the approved recipe in the local vault and restores no live trial or timer",async t=>{
  const {host,clock,send,approve,confirm,setup,rest}=session(t);
  await approve("settings",{learn:true,needs:true,level:3});
  const {board}=await setup();
  const {trial}=await confirm(await rest(board));
  assert.equal((await send("needContext")).quiet,true);
  const decision={trial,decision:"keep",helped:true};
  const proposal=await send("cycleDecide",decision);
  assert.ok(proposal.token&&proposal.preview);
  await confirm(proposal);
  const seed=host.initialVaultState();
  assert.ok(seed.experience38);
  assert.equal(Object.hasOwn(await host.snapshot(),"experience38"),false);
  const restored=createCore({clock,ask:async()=>assert.fail("restore must not start model inference")});
  restored.resume(structuredClone(seed));
  assert.deepEqual(restored.snapshot().experience38,seed.experience38);
  assert(!(await restored.dispatch({op:"needContext"})).quiet);
  await assert.rejects(restored.dispatch({op:"cycleDecide",...decision}));
  await assert.rejects(restored.dispatch({op:"confirm",token:proposal.token}));
  assert.equal(Object.hasOwn(await restored.dispatch({op:"backup"}),"experience38"),false);
});
