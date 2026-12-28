"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path"),os=require("node:os"),fs=require("node:fs");
const {randomUUID}=require("node:crypto");
const {openEngine}=require("../release/engine/engine.cjs");
const {createCore}=require("../release/engine/core.cjs");

async function fixture(t){
  let now=+new Date(2026,11,21,9,15);
  const clock=()=>now;
  const host=openEngine({clock});
  t.after(()=>host.close());
  const send=(op,p={})=>host.dispatch({op,...p});
  const approve=async(op,p)=>send("confirm",{token:(await send(op,p)).token});
  await approve("settings",{learn:true,needs:true,level:3});
  const initial=await send("needStart");
  const answer=await send("needAnswer",{sessionId:initial.sessionId,turn:0,text:"工作日 09:00 看书，然后写代码"});
  const draft=await send("needDraft",{sessionId:answer.sessionId,turn:answer.turn});
  const setup=await approve("needApply",{sessionId:draft.sessionId,turn:draft.turn});
  const board=setup.board;
  const start=(aim,args={})=>approve("cyclePreview",{board,aim,...args});
  const keep=t=>approve("cycleDecide",{trial:t.trial,decision:"keep",helped:true});
  const reject=t=>send("cycleDecide",{trial:t.trial,decision:"reject"});
  const state=()=>send("cycleStatus");
  const docs=async()=>{
    for(const [name,text] of [["生态甲","项目,值,单位\n功率,1,W\n延迟,4,ns"],["生态乙","项目,值,单位\n延迟,6,ns\n功率,1000,mW"]])
      await approve("resource",{name,text});
    return (await send("status")).resources.map(r=>r.id);
  };
  return {host,send,approve,start,keep,reject,board,setup,state,docs,clock,advance:n=>now+=n};
}
test("onboarding → real friction → try → preserve → three verified rounds → scoped reuse and rollback",async t=>{
  const {host,send,approve,start,keep,reject,board,setup,state,docs}=await fixture(t);
  await send("needFeedback",{id:setup.trials[0],outcome:"failed",reason:"readability"});
  const c=await send("needContext");
  assert.equal(c.opportunities[0].aim,"compare");
  const ids=await docs();
  const a=await start("compare",{ids});
  assert.equal(a.method,"read");
  assert.equal(a.evidence.rows[0].left[0].key,"延迟");
  assert.equal((await state()).retained.length,0);
  await assert.rejects(send("cycleDecide",{decision:"keep",trial:a.trial}));
  const proposal=await send("cycleDecide",{trial:a.trial,decision:"keep",helped:true});
  assert.deepEqual((await state()).retained,[]);
  await send("confirm",{token:proposal.token});
  assert.deepEqual((await send("needContext")).opportunities,[]);
  const b=await start("compare",{ids,advance:true});
  assert.equal(b.evidence.stats.matched,2);
  assert.equal(b.evidence.rows[0].right[0].key,"延迟");
  await keep(b);
  const v3=await start("compare",{ids,advance:true});
  assert.equal(v3.evidence.stats.equal,1);
  assert.equal(v3.evidence.stats.different,1);
  assert.equal(v3.evidence.stats.converted,1);
  await reject(v3);
  assert.equal((await state()).retained[0].baseline,"align");
  const accepted=await keep(await start("compare",{ids,advance:true}));
  assert.deepEqual(accepted.accepted,["read","align","units"]);
  const again=await start("compare",{ids});
  assert.equal(again.method,"units");
  assert.equal(again.evidence.rows[0].left[0].raw,"延迟,6,ns");
  await reject(again);
  assert.equal((await send("needContext")).current.methods[0].baseline,"units");
  const local=JSON.stringify(host.initialVaultState().experience38);
  assert(!local.includes(ids[0])&&!local.includes("生态")&&!local.includes("功率"));
  await approve("cycleUndo",{board,aim:"compare"});
  assert.equal((await state()).retained[0].baseline,"align");
  await approve("cycleForget",{board,aim:"compare"});
  assert.deepEqual((await state()).retained,[]);
});
test("practice cannot enroll from an incorrect answer, advancement requires an independent result",async t=>{
  const {start,send,reject,keep,state}=await fixture(t);
  const q={skill:"ratio"},begin=()=>start("learn",{...q,advance:true});
  const bad=await begin();
  assert.deepEqual(Object.keys(bad.evidence).sort(),["hint","prompt"]);
  assert.equal((await send("cycleAnswer",{trial:bad.trial,answer:"0"})).correct,false);
  await assert.rejects(keep(bad));
  await assert.rejects(send("cycleAnswer",{trial:bad.trial,answer:"1"}));
  await reject(bad);
  for(const method of ["hint","solo","transfer"]){
    const task=await begin();
    assert.equal(task.method,method);
    assert.equal(Boolean(task.evidence.hint),method==="hint");
    await assert.rejects(keep(task));
    const [a,b,c,d]=task.evidence.prompt.match(/\d+/g).map(Number);
    const solved=method==="transfer"?a+(c-a)/b*d:b/a*c;
    const result=await send("cycleAnswer",{trial:task.trial,answer:String(solved)});
    assert.equal(result.correct,true);
    assert.equal((await keep(task)).baseline,method);
  }
  const other=await start("learn",{skill:"percent"});
  assert.equal(other.method,"hint");
  assert.equal((await state()).retained.length,1);
});
test("rest retains no active timers or text, defers suggestions, offers an optional reading position",async t=>{
  const {host,send,start,keep,approve,board,state,docs,advance}=await fixture(t);
  const [resource]=await docs();
  await keep(await start("rest",{minutes:5}));
  assert((await state()).quiet);
  advance(6*60000);
  assert.equal((await state()).quiet,false);
  const p=await start("rest",{advance:true,resource,offset:9});
  assert.equal(p.method,"bookmark");
  await keep(p);
  const q=await start("rest",{advance:true});
  assert.equal(q.method,"choose");assert.equal(q.evidence.autoOpen,false);
  await keep(q);
  const resume=await send("cycleResume",{board,aim:"rest"});
  assert(!JSON.stringify(resume).includes("延迟"));
  const r=await send("confirm",{token:resume.token});
  assert.equal(r.offset,9);
  assert.equal(r.excerpt,(await send("read",{resource})).text.slice(9,609));
  await send("cycleEnd");
  assert(!(await state()).quiet);
  assert.equal((await state()).retained[0].resumeAvailable,true);
  await approve("settings",{needs:false});
  assert.equal(host.initialVaultState().experience38,undefined);
  await assert.rejects(send("cycleResume",{board,aim:"rest"}));
});
test("expiry, changed state, wrong tokens and refusal are never positive feedback",async t=>{
  const {host,send,board,start,state,advance,keep,approve}=await fixture(t);
  const p=await send("cyclePreview",{board,aim:"rest",minutes:1});
  await assert.rejects(send("confirm",{token:p.token,grant:true}));
  await assert.rejects(send("confirm",{token:p.token}));
  const s=await start("rest",{minutes:1});
  const active=await send("cycleDecide",{trial:s.trial,decision:"keep",helped:true});
  advance(61000);
  await assert.rejects(send("confirm",{token:active.token}));
  assert.equal(host.initialVaultState().experience38,undefined);
  const old=await start("rest",{minutes:1});
  await send("cycleDecide",{trial:old.trial,decision:"once"});
  assert.deepEqual((await state()).retained,[]);
  await send("cycleEnd");
  const t1=await start("layout",{mode:"cards"});
  assert.equal((await send("board",{board})).preferredLayout,"cards");
  await keep(t1);
  const t2=await start("layout",{mode:"single",advance:true});
  await send("cycleDecide",{trial:t2.trial,decision:"reject"});
  assert.equal((await send("board",{board})).preferredLayout,"cards");
  const locked=(await send("spaceRead")).space;
  await send("spaceWrite",{space:{...locked,locked:[board]}});
  await assert.rejects(start("layout",{mode:"plane",advance:true}));
  assert.equal((await send("board",{board})).preferredLayout,undefined);
  await approve("needForget");
  assert.deepEqual((await state()).retained,[]);
  assert(!(await send("needs")).enabled);
});
test("encrypted vault reload restores verified levels but never approvals or exercise handles",async t=>{
  const {host,send,start,keep,docs,clock}=await fixture(t);
  const ids=await docs();
  await keep(await start("compare",{ids}));
  const data=host.initialVaultState();
  const altered=structuredClone(data);
  altered.experience38.records[0].versions[0].method="units";
  assert.throws(()=>createCore({clock}).resume(altered));
  const injected=structuredClone(data);
  injected.experience38.records[0].grant=true;
  assert.throws(()=>createCore({clock}).resume(injected));
  const tmp=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(tmp,"db-exp38-"));
  const vault={directory:dir,password:randomUUID()};
  let instance;
  try{
    instance=openEngine({clock,vault,initial:data});
    const test=await instance.dispatch({op:"cyclePreview",aim:"compare",board:data.experience38.records[0].board,ids,advance:true});
    instance.close();
    instance=openEngine({clock,vault});
    await assert.rejects(instance.dispatch({op:"confirm",token:test.token}));
    assert.equal((await instance.dispatch({op:"cycleStatus"})).retained[0].baseline,"read");
    assert.equal(Object.hasOwn(await instance.snapshot(),"experience38"),false);
    await send("stop");
  }finally{
    instance?.close();
    assert.equal(fs.realpathSync.native(dir),dir);
    assert.equal(path.dirname(dir),tmp);assert.match(path.basename(dir),/^db-exp38-[\w-]{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  }
});
test("quiet keeps explicit due reminders available and can end even during keep approval",async t=>{
  const {send,approve,state}=await fixture(t);
  const {board}=await approve("setup36",{
    alias:"",identity:{hair:"rose",eyes:"blue",personality:"curious",coat:"hood",presence:true},
    level:3,learn:false,favorites:[],start:"schedule",tone:"linen",motion:false,dock:false,
    flows:[{title:"生活",at:"18:00",day:1,mode:"grid",level:-1,steps:[
      {kind:"life",label:"提醒"},{kind:"pad",label:"记录"}]}]
  });
  const b=await send("board",{board});
  const cell=b.design.cells.find(c=>c.kind==="life");
  b.values[cell.id]=JSON.stringify({version:1,enabled:true,events:[
    {id:"remind1",when:"2026-12-21T09:15",title:"准时提醒",note:"",notify:true,done:false,seen:false}
  ]});
  await send("spaceWrite",{boardData:b});
  const before=(await send("status")).due;
  assert.equal(before[0].title,"准时提醒");
  const {trial}=await approve("cyclePreview",{board,aim:"rest",minutes:5});
  assert.equal((await state()).quiet,true);
  assert.deepEqual((await send("status")).due,before);
  const pending=await send("cycleDecide",{trial,decision:"keep",helped:true});
  await send("cycleEnd");
  assert.equal((await state()).quiet,false);
  await assert.rejects(send("confirm",{token:pending.token}));
  assert.deepEqual((await state()).retained,[]);
});
