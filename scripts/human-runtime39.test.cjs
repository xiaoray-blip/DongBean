"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const {openEngine}=require("../release/engine/engine.cjs");
const {createCore}=require("../release/engine/core.cjs");
const ops=rows=>rows.map(x=>x.op);
async function user(t,options={}){
  let now=+new Date(2026,11,21,9,15);
  const clock=()=>now,advance=n=>now+=n;
  const app=options.ask?createCore({clock,ask:options.ask}):openEngine({clock});
  t.after(()=>app.close?.());
  const send=(op,p={})=>app.dispatch({op,...p});
  const confirm=async p=>send("confirm",{token:(await p).token});
  const allow=(op,p)=>confirm(send(op,p));
  const add=async(text="项目,值,单位\n功率,1,W")=>{
    const p=await send("resource",{text,name:"未公开的材料"});
    await confirm(p);return p.preview.id;
  };
  const ids=[await add(),await add("项目,值,单位\n功率,1000,mW")];
  assert.equal((await send("humanStatus")).start,"needStart");
  await allow("settings",{learn:options.learn!==false,needs:options.learn!==false,level:3});
  const onboard=async text=>{
    const next=(p,op,args)=>send(op,{sessionId:p.sessionId,turn:p.turn,...args});
    const s=await send("needStart");
    const a=await next(s,"needAnswer",{text});
    const d=await next(a,"needDraft");
    return confirm(next(d,"needApply"));
  };
  const created=await onboard("工作日 09:00 阅读资料，然后写代码");
  const {board}=created;
  const status=()=>send("humanStatus",{board});
  const start=(goal,p)=>send("humanStart",{board,goal,...p});
  const keep=(r,p)=>allow("humanReview",{round:r.id,decision:"keep",helped:true,benefit:"easier",...p});
  const read=(resource=ids[0],p)=>send("read",{resource,...p});
  return {send,allow,add,clock,app,confirm,advance,created,board,ids,status,start,keep,read,onboard};
}

test("approved methods guide a fresh run, carry only current inputs and never override a different present intention",async t=>{
  const {send,confirm,created,board,ids,status,start,keep,read,allow,app,onboard}=await user(t);
  const {round:r}=await start("阅读资料，然后写代码");
  assert.deepEqual(ops(r.proposed),["read","experiment"]);
  await assert.rejects(send("play",{moves:[],action:"hint",step39:r.next.ticket}));
  await read(ids[0],{step39:r.next.ticket});
  await assert.rejects(read(ids[0],{step39:r.next.ticket}));
  const step=(await send("needContext")).journey.round.next;
  assert.equal(step.op,"experiment");
  assert.deepEqual(step.inputs,{resource:ids[0]});
  const preview=await send("experiment",{mode:"js",step39:step.ticket});
  assert.deepEqual(ops((await status()).round.completed),["read"]);
  await assert.rejects(keep(r));
  await confirm(preview);
  const plan=await keep(r);
  assert.deepEqual(ops(plan.steps),["read","experiment"]);
  assert.equal((await send("needContext")).journey.start.first.op,"read");
  const snapshot=app.initialVaultState();
  assert(!JSON.stringify(snapshot.methods39).includes(ids[0]));
  assert(!JSON.stringify(snapshot.methods39).includes("未公开"));
  assert(!("methods39" in await app.snapshot()));
  const next=await start("阅读资料");
  assert.equal(next.round.key,plan.key);
  assert.equal(next.round.next.inputs,undefined);
  await read(ids[1]);
  assert.equal((await status()).round.next.inputs.resource,ids[1]);
  await send("humanReview",{round:next.round.id,decision:"reject"});
  const override=await start("只阅读资料，不要写代码");
  assert(!ops(override.round.proposed).includes("experiment"));
  assert.equal(override.round.key,undefined);
  const again=await send("humanUse",{board,key:plan.key});
  await read();
  await send("play",{moves:[],action:"hint"});
  const second=await keep(again.round);
  assert.equal(second.version,2);
  assert.equal((await status()).methods.length,1);
  await allow("humanUndo",{board,key:plan.key});
  assert.deepEqual(ops((await status()).methods[0].steps),["read","experiment"]);
  const other=await onboard("工作日 15:00 阅读资料，然后写代码");
  assert.notEqual(other.board,created.board);
  assert.deepEqual((await send("humanStatus",{board:other.board})).methods,[]);
  await assert.rejects(send("humanUse",{board:other.board,key:plan.key}));
  await allow("humanForget",{board,key:plan.key});
  assert.equal(app.initialVaultState().methods39,undefined);
});

test("ordinary actions without humanStart inform the same loop, inactivity and privacy are never consent",async t=>{
  const {send,created,board,ids,status,advance,read,app,confirm,keep}=await user(t);
  const move=()=>send("play",{moves:[],action:"hint"});
  await read();await move();await read();await move();await read();
  const current=(await send("needContext")).journey;
  assert.equal(current.round.next.op,"play");
  assert.equal(current.round.explicit,false);
  assert.equal(app.initialVaultState().methods39,undefined);
  const offer=await send("humanReview",{round:current.round.id,decision:"keep",helped:true,benefit:"quality"});
  advance(61*60000);
  await assert.rejects(confirm(offer));
  assert(!(await status()).round);
  await read();
  const fresh=(await status()).round;
  await assert.rejects(keep(fresh,{helped:false}));
  await assert.rejects(send("humanStatus",{private:true}));
  await assert.rejects(keep(fresh));
  for(const op of ["read","board","search","pauseWork","undo","compose","humanStart","syncNow"])
    await assert.rejects(send(op,{private:true,board,resource:ids[0]}));
  const hidden=await send("status",{private:true});
  assert(!hidden.journey&&!hidden.resources&&!hidden.boards);
  assert.equal(app.initialVaultState().methods39,undefined);
  await send("needFeedback",{id:created.trials[0],outcome:"failed",reason:"readability"});
  const feedback=(await status()).round;
  assert.equal(feedback.source,"feedback");
  const change=await confirm(send("humanTry",{round:feedback.id,ids}));
  assert.equal(change.method,"read");
  assert.equal((await status()).methods.length,0);
  await send("cycleDecide",{trial:change.trial,decision:"reject"});
  assert.equal(app.initialVaultState().experience38,undefined);
});

test("quiet is previewed, temporary and able to work without any learning",async t=>{
  const {send,allow,status,start,keep,app,advance,read}=await user(t,{learn:false});
  const {round:r}=await start("我想休息十分钟，别催我");
  assert.equal(r.idea.aim,"rest");
  const p=await send("humanTry",{round:r.id});
  assert.equal(p.preview.minutes,10);
  assert.equal((await status()).quiet,false);
  await send("confirm",{token:p.token});
  assert.equal((await send("status")).quiet,true);
  assert.equal((await send("needContext")).opportunities.length,0);
  await read();
  assert.deepEqual((await status()).round.completed,[]);
  advance(10*60000);
  assert.equal((await status()).quiet,false);
  await read();
  await assert.rejects(keep(r));
  assert(!app.initialVaultState().methods39);
  await allow("settings",{learn:true,needs:true});
  await send("humanEnd");
});

test("an authorized mission contributes only when a reviewed report exists",async t=>{
  const {send,allow,start,status,keep,board,add}=await user(t);
  const resource=await add("教学材料甲。在同一环境中测量功耗。第一轮为 12 瓦，第二轮为 11 瓦。样本均为 8 组。");
  const {round:r}=await start("研究任务");
  const job=await allow("mission",{board,ids:[resource],model:false});
  assert.equal(job.status,"scheduled");
  assert.equal((await status()).round.pendingResearch,true);
  assert.deepEqual((await status()).round.completed,[]);
  await assert.rejects(keep(r));
  await send("tick",{id:job.id,singleStage:true});
  assert.deepEqual((await status()).round.completed,[]);
  const result=await send("tick",{id:job.id});
  assert.equal(result.status,"done");
  assert((await send("status")).resources.some(x=>x.id===result.last.resource));
  assert.deepEqual(result.last.needsReview,[]);
  assert.deepEqual(ops((await status()).round.completed),["study"]);
  assert.equal((await keep(r)).retained,true);
});

test("the local model suggests only an allowed subsequence, never grants, claims or private prompts",async t=>{
  let prompt="",answer='{"ops":["read"],"grant":true}';
  const {send,start,status,read,keep,app}=await user(t,{ask:async s=>{prompt=s;return answer}});
  const a=await start("阅读资料再跑代码",{model:true});
  assert.equal(a.round.source,"local");
  assert(!prompt.includes("未公开"));
  assert.deepEqual(a.round.completed,[]);
  answer='{"ops":["read"]}';
  const b=await start("阅读资料再跑代码",{model:true});
  assert.equal(b.round.source,"model");
  assert.deepEqual(ops(b.round.modelFocus),["read"]);
  assert.deepEqual(ops(b.round.proposed),["read","experiment"]);
  await read();
  await send("ask",{text:"下一步呢"});
  assert.match(prompt,/运行隔离开发实验/);
  await send("ask",{text:"下一步呢",private:true});
  assert.doesNotMatch(prompt,/运行隔离开发实验/);
  assert.equal((await status()).round,undefined);
  await assert.rejects(keep(b.round));
  assert(!app.snapshot().methods39);
});

test("encrypted restart retains scoped approvals only, rejects changes and forgets on withdrawal",async t=>{
  const tmp=fs.realpathSync.native(os.tmpdir());
  const directory=fs.mkdtempSync(path.join(tmp,"db-methods39-"));
  const vault={directory,password:randomUUID()};
  const {app,board,clock,read,status,keep}=await user(t);
  await read();
  const kept=await keep((await status()).round);
  const initial=app.initialVaultState();
  for(const extra of [{ops:["windowGrant"]},{ops:["__proto__"]},{token:"forged"},{ops:["confirm"]}]){
    const invalid=structuredClone(initial);
    Object.assign(invalid.methods39.rows[0].versions[0],extra);
    assert.throws(()=>createCore({clock}).resume(invalid));
  }
  let host;
  try{
    host=openEngine({clock,vault,initial});
    const old=await host.dispatch({op:"humanUse",board,key:kept.key});
    host.close();
    host=openEngine({clock,vault});
    const send=(op,p={})=>host.dispatch({op,...p});
    const restored=await send("humanStatus",{board});
    assert.equal(restored.methods.length,1);
    assert(!restored.round);
    await assert.rejects(send("read",{step39:old.round.next.ticket,resource:"stale"}));
    const p=await send("needForget");
    await send("confirm",{token:p.token});
    assert.deepEqual((await send("humanStatus",{board})).methods,[]);
    host.close();
    host=openEngine({clock,vault});
    assert.equal(host.initialVaultState().methods39,undefined);
  }finally{
    host?.close();
    assert.equal(fs.realpathSync.native(directory),directory);
    assert.equal(path.dirname(directory),tmp);
    assert.match(path.basename(directory),/^db-methods39-[\w-]{6}$/);
    fs.rmSync(directory,{recursive:true,force:true,maxRetries:6});
  }
});
test("privacy and stop revoke pending confirmations at both core and service layers",async t=>{
  const {send,board,ids,confirm,status}=await user(t);
  for(const end of [()=>send("status",{private:true}),()=>send("stop")]){
    const mission=await send("mission",{ids,board,model:false});
    await end();
    await assert.rejects(confirm(mission));
    assert.equal((await send("continuity")).missions.length,0);
    const p=await send("resource",{name:"不会写入",text:"不同意"});
    await end();
    await assert.rejects(confirm(p));
    assert.equal((await send("status")).resources.length,2);
    assert.equal((await status()).round,undefined);
  }
});
test("a learner's independent result and a human choice must both be present",async t=>{
  const {send,allow,start,board,app}=await user(t);
  const {round}=await start("想练习比例");
  const task=await allow("humanTry",{board,round:round.id});
  const approval={board,round:round.id,trial:task.trial,decision:"keep",helped:true};
  await assert.rejects(send("humanReview",approval));
  const [a,b,c]=task.evidence.prompt.match(/\d+/g).map(Number);
  const result=await send("cycleAnswer",{trial:task.trial,answer:String(b/a*c)});
  assert.equal(result.correct,true);
  assert(!app.initialVaultState().experience38);
  await assert.rejects(send("humanReview",{...approval,grant:true}));
  await allow("humanReview",approval);
  assert.equal((await send("needContext")).current.methods[0].baseline,"hint");
  const next=await start("想练习比例");
  const fresh=await allow("humanTry",{round:next.round.id,advance:true});
  assert.equal(fresh.method,"solo");
  assert(!fresh.evidence.hint);
});
test("a shorter sequence is evidence only, rejecting it keeps the previous starting point",async t=>{
  const {send,board,read,status,keep,start,allow}=await user(t);
  const {round}=await start("阅读资料然后一起玩游戏");
  const hint=()=>send("play",{action:"hint",moves:[]});
  await read();await read();await hint();
  const first=await keep(round);
  const second=await send("humanUse",{board,key:first.key});
  await read();await hint();
  const report=(await status()).round.review;
  assert.equal(report.stepDifference,-1);
  assert(report.needsHumanJudgement);
  await send("humanReview",{round:second.round.id,decision:"reject",reason:"看不清"});
  const third=await send("humanUse",{board,key:first.key});
  assert.deepEqual(ops(third.round.proposed),["read","read","play"]);
  await read();await hint();
  await keep(third.round);
  const fourth=await send("humanUse",{board,key:first.key});
  assert.deepEqual(ops(fourth.round.proposed),["read","play"]);
  const prev=(await send("needs")).metrics.observations;
  await allow("cyclePreview",{board,aim:"rest"});
  assert.equal((await send("visit",{app:"code"})).recorded,false);
  await hint();
  assert.equal((await send("needs")).metrics.observations,prev);
  assert.equal((await status()).round.next,undefined);
});
