"use strict";
// Exercises the assembled host. Run after node scripts/compile-engine.cjs.
// The JSON round-trip uses the host's local document runtime (DONGBEAN_DOC_PYTHON).
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {openEngine}=require("../release/engine/engine.cjs");

const uppercase={v:1,version:1,name:"大写整理",stateful:false,steps:[{kind:"upper"}],
  tests:[{input:"hi",expected:"HI"}]};
const clean={...uppercase,name:"逐行整理",steps:[{kind:"clean"}],tests:[{input:" a ",expected:"a"}]};
const ops=steps=>steps.map(s=>s.op);

async function session(t,goal,programs=[]){
  const engine=openEngine({clock:()=>+new Date(2026,11,21,9,15),programs});
  t.after(()=>engine.close());
  const send=(op,args={})=>engine.dispatch({op,...args});
  const confirm=({token})=>send("confirm",{token});
  const accept=async(op,args)=>confirm(await send(op,args));
  const {board}=await accept("setup36",{
    alias:"",identity:{hair:"rose",eyes:"blue",personality:"curious",coat:"hood",presence:true},
    level:3,learn:true,favorites:[],start:"schedule",tone:"linen",motion:false,dock:false,
    flows:[{title:"资料整理",at:"09:00",day:1,mode:"grid",level:-1,steps:[
      {kind:"library",label:"查阅资料"},{kind:"terminal",label:"检查结果"}]}]
  });
  const status=()=>send("humanStatus",{board});
  const round=async()=>(await status()).round;
  const completed=async()=>ops((await round()).completed);
  assert.equal((await send("needs")).enabled,true);
  const start=await send("humanStart",{board,goal});
  const decision={board,round:start.round.id,decision:"keep",helped:true,benefit:"easier"};
  const requestKeep=()=>send("humanReview",decision);
  async function keep(){
    const before=await completed();
    const preview=await requestKeep();
    assert.equal(preview.kind,"humanKeep");
    assert.deepEqual((await status()).methods,[]);
    assert.deepEqual(ops(preview.preview.steps),before);
    const result=await confirm(preview);
    assert.equal(result.retained,true);
    assert.deepEqual(ops((await status()).methods[0].steps),before);
    return result;
  }
  async function add(text){
    await accept("resource",{name:"合成样例",text});
    return (await send("status")).resources[0].id;
  }
  return {engine,board,send,confirm,accept,status,round,completed,requestKeep,keep,add};
}

test("personal software → checked output → local JSON → approved method contains no input or execution authority",async t=>{
  const {engine,board,send,confirm,accept,status,round,completed,requestKeep,keep}=await session(t,"运行软件，然后导出报告");
  const preview=await send("importSoftware",{app:uppercase});
  assert.deepEqual(await completed(),[]);
  assert.deepEqual((await send("software")).apps,[]);
  const {id}=await confirm(preview);
  assert.deepEqual(await completed(),["importSoftware"]);
  const text="synthetic-ink-431";
  const before=await send("useSoftware",{id,text,keep:true});
  assert.equal(before.preview.text,text.toUpperCase());
  assert.deepEqual(await completed(),["importSoftware"]);
  await send("discard");
  await assert.rejects(confirm(before));
  assert.deepEqual((await send("status")).resources,[]);
  await assert.rejects(send("useSoftware",{id:"unknown",text}));
  assert.equal((await round()).issue.op,"useSoftware");
  assert.equal((await round()).canKeep,false);
  await assert.rejects(requestKeep());
  const next=(await round()).next;
  assert.equal(next.op,"useSoftware");
  const result=await accept("useSoftware",{id,text,keep:true,step39:next.ticket});
  assert.equal(result.text,text.toUpperCase());
  assert.equal((await round()).issue,undefined);
  assert.deepEqual(await completed(),["importSoftware","useSoftware"]);
  const exportStep=(await round()).next;
  assert.equal(exportStep.op,"exchange");
  assert.deepEqual(exportStep.inputs,{resource:result.resource});
  const converted=await send("exchange",{...exportStep.inputs,format:"json",step39:exportStep.ticket});
  const data=JSON.parse(Buffer.from(converted.base64,"base64").toString("utf8"));
  assert.equal(data.text,text.toUpperCase());
  assert.deepEqual(await completed(),["importSoftware","useSoftware","exchange"]);
  const method=await keep();
  const snapshot=JSON.stringify(engine.initialVaultState().methods39);
  for(const token of [id,result.resource,text,text.toUpperCase(),next.ticket,exportStep.ticket,converted.base64])
    assert(!snapshot.includes(token));
  const replay=await send("humanUse",{board,key:method.key});
  assert.deepEqual(replay.round.completed,[]);
  assert.equal(replay.round.next.op,"importSoftware");
  assert.equal(replay.round.next.requiresUser,true);
  assert.equal(replay.round.next.inputs,undefined);
  assert.equal((await send("software")).apps.length,1);
  assert.equal((await send("status")).resources.length,1);
  assert.equal((await status()).methods.length,1);
});

test("granted program checks syntax without executing input, failures cannot be kept, new grants never come from history",async t=>{
  const {send,round,completed,accept,confirm,requestKeep,keep,add}=await session(t,"检查本地程序，整理数据表",["syntax","table"]);
  const csv=await add("chip,value\na,14");
  await assert.rejects(send("program",{action:"archive",ids:[csv]}));
  assert.equal((await round()).issue.op,"program");
  assert.deepEqual(await completed(),["resource"]);
  await assert.rejects(requestKeep());
  const preview=await send("program",{action:"table",ids:[csv]});
  assert.deepEqual(await completed(),["resource"]);
  const converted=await confirm(preview);
  assert.equal(Buffer.from(converted.base64,"base64").toString("utf8").trim(),"chip\tvalue\r\na\t14");
  assert.equal(converted.receipt,null);
  assert.deepEqual(await completed(),["resource","program"]);
  assert.equal((await round()).issue,undefined);
  if((await send("programs")).some(p=>p.action==="syntax"&&p.available)){
    const bad=await add("const += 21;");
    const invalid=await accept("program",{action:"syntax",ids:[bad]});
    assert.equal(invalid.valid,false);
    assert.equal((await round()).issue.op,"program");
    assert.deepEqual(await completed(),["resource","program","resource"]);
    const good=await add("const answer = 21 + 21;");
    assert.equal((await round()).canKeep,false);
    await assert.rejects(requestKeep());
    const checked=await accept("program",{action:"syntax",ids:[good]});
    assert.equal(checked.valid,true);
    assert.equal(checked.receipt,null);
    assert.deepEqual(await completed(),["resource","program","resource","resource","program"]);
    t.diagnostic("Checked invalid and valid synthetic modules with the pinned Node executable");
  }else t.diagnostic("Pinned Node unavailable. Exercised the local TSV program adapter.");
  await keep();
  await assert.rejects(send("program",{action:"archive",ids:[csv]}));
});

test("repeated consented work → local composition → separate trial and adoption → real handoff",async t=>{
  const {send,accept,confirm,round,completed,keep}=await session(t,"通过反复使用个人软件逐步简化跨应用工作流");
  await accept("practicePolicy",{enabled:true,rounds:1});
  assert.deepEqual(await completed(),[]);
  const first=await accept("importSoftware",{app:uppercase});
  const second=await accept("importSoftware",{app:clean});
  for(const text of [" a1 "," b2 "," c3 "]){
    const out=await accept("useSoftware",{id:first.id,text});
    const combined=await accept("useSoftware",{id:second.id,text:out.text});
    assert.equal(combined.text,text.trim().toUpperCase());
  }
  const manual=["importSoftware","importSoftware",...Array(6).fill("useSoftware")];
  assert.deepEqual(await completed(),manual);
  const job=await send("tick");
  assert.equal(job.origin,"composition");
  assert(job.localOnly&&job.passed>=3);
  assert.deepEqual(await completed(),manual);
  assert.equal((await send("software")).apps.length,2);
  const trial=await send("tryPractice",{id:job.draft,text:" next "});
  assert.equal(trial.text,"NEXT");
  const proposal=await send("adoptPractice",{id:job.draft});
  assert.deepEqual(await completed(),[...manual,"tryPractice"]);
  assert.equal((await send("software")).apps.length,2);
  const combined=await confirm(proposal);
  assert.equal((await send("software")).apps.length,3);
  const handoff=await accept("desktopTransfer",{source:{text:" next "},software:[combined.id]});
  assert.equal(handoff.text,trial.text);
  assert.deepEqual(await completed(),[...manual,"tryPractice","desktopTransfer"]);
  assert.equal((await round()).canKeep,true);
  const method=await keep();
  assert.equal(method.steps.at(-1).op,"desktopTransfer");
  assert.equal(JSON.stringify(method).includes(combined.id),false);
});

test("retrying one failed capability leaves the earlier failure unresolved until its own successful retry",async t=>{
  const {send,round,completed,requestKeep,keep,add}=await session(t,"阅读资料并导出报告");
  const resource=await add("alpha,42");
  await assert.rejects(send("read",{resource:"missing"}));
  await assert.rejects(send("exchange",{resource,format:"unsupported"}));
  assert.deepEqual(await completed(),["resource"]);
  await assert.rejects(requestKeep());
  const out=await send("exchange",{resource,format:"json"});
  assert.equal(JSON.parse(Buffer.from(out.base64,"base64").toString("utf8")).text,"alpha,42");
  assert.deepEqual(await completed(),["resource","exchange"]);
  assert.equal((await round()).issue?.op,"read");
  assert.equal((await round()).canKeep,false);
  await assert.rejects(requestKeep());
  assert.equal((await send("read",{resource})).text,"alpha,42");
  assert.equal((await round()).issue,undefined);
  assert.equal((await round()).canKeep,true);
  assert.deepEqual(await completed(),["resource","exchange","read"]);
  await keep();
});
