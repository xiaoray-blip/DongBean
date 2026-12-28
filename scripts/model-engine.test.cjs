"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {openEngine}=require("../release/engine/engine.cjs");

// No real provider, model download, retained profile, timer or personal files.
function rig(t,respond=()=> "synthetic answer"){
  const calls=[];
  const engine=openEngine({clock:()=>new Date(2026,11,21,12).getTime(),routeModel:async(payload,signal)=>{
    assert.ok(signal instanceof AbortSignal);
    calls.push(payload);
    return respond(payload,signal);
  }});
  t.after(()=>engine.close());
  const send=(op,args={})=>engine.dispatch({op,...args});
  const confirm=async p=>send("confirm",{token:(await p).token});
  const next=(p,op,args)=>send(op,{sessionId:p.sessionId,turn:p.turn,...args});
  return {calls,send,confirm,next,engine,engines:()=>calls.map(c=>c.engine)};
}

test("API chat omits automatic recall and only the web assistant can select a web surface",async t=>{
  const {calls,send,confirm,engines}=rig(t);
  await confirm(send("settings",{memory:true}));
  await confirm(send("remember",{text:"演示颜色为私有记号甲乙。"}));
  assert.ok((await send("recall",{text:"演示颜色"})).length);
  const result=await send("ask",{text:"演示颜色"});
  assert.equal(result.response,"synthetic answer");
  assert.deepEqual(result.used,[]);
  assert.doesNotMatch(JSON.stringify(calls),/私有记号/);
  await send("ask",{surface:"webAssistant",text:"整理",excerpt:"本次选择的摘录"});
  assert.match(calls[1].user,/本次选择的摘录/);
  for(const invalid of [{surface:"learning"},{engine:"vision"},{tag:"software"}])
    await assert.rejects(send("ask",{text:"test",...invalid}),/路由/);
  await assert.rejects(send("design",{surface:"webAssistant",text:"test"}),/路由/);
  assert.deepEqual(engines(),["companion","webAssistant"]);
});

test("Private dispatch and raw built-in service calls never ask an external model",async t=>{
  const {calls,send,engine}=rig(t);
  const prior=process.env.DONGBEAN_PYTHON;
  // Use a second host with a deliberately absent interpreter.
  process.env.DONGBEAN_PYTHON=path.join(__filename,"not-a-python-interpreter");
  let local;
  try{local=rig(t,()=>null)}
  finally{
    if(prior===undefined)delete process.env.DONGBEAN_PYTHON;
    else process.env.DONGBEAN_PYTHON=prior;
  }
  await assert.rejects(local.send("ask",{private:true,text:"private"}),/Python/);
  await assert.rejects(local.send("ask",{private:true,surface:"webAssistant",text:"private"}),/Python/);
  await assert.rejects(local.engine.askBuiltin("test","fixture",new AbortController().signal),/Python/);
  assert.deepEqual(local.calls,[]);
  await assert.rejects(local.send("ask",{text:"fallback"}),/Python/);
  assert.deepEqual(local.engines(),["companion"]);
  await send("ask",{text:"non-private"});
  assert.equal(calls.length,1);
  engine.close();
  await assert.rejects(engine.askBuiltin("test","fixture",new AbortController().signal),/关闭/);
});

test("Only explicit null uses built-in inference and errors never silently change the provider",async t=>{
  const {calls,send}=rig(t,({user})=>{
    if(user==="throw")throw Error("provider failed");
    return user==="empty"?"  ":undefined;
  });
  await assert.rejects(send("ask",{text:"throw"}),/provider failed/);
  for(const text of ["empty","invalid"])await assert.rejects(send("ask",{text}),/为空或过长/);
  assert.equal(calls.length,3);
});

test("Stop aborts routed inference and blocks built-in reentry until the first call finishes",async t=>{
  const ready=Promise.withResolvers();
  const {send,engine}=rig(t,async(_,s)=>{
    ready.resolve();
    return new Promise((_,reject)=>s.addEventListener("abort",()=>reject(Error("cancelled")),{once:true}));
  });
  const result=send("ask",{text:"cancel test"});
  await ready.promise;
  await assert.rejects(engine.askBuiltin("test","test",new AbortController().signal),/忙/);
  await Promise.all([assert.rejects(result),send("stop")]);
});

test("Need hints, personal interview and design remain separate from chat",async t=>{
  const {send,next,engines,calls}=rig(t,({engine})=>engine==="needs"?"pad":"{}");
  const s=await send("needStart");
  const draft=await next(s,"needAnswer",{text:"阅读示例甲乙资料"});
  const hinted=await next(draft,"needHint",{index:0});
  assert.doesNotMatch(calls[0].user,/示例甲乙/);
  await next(hinted,"needEnd");
  await send("guide",{text:"看书",model:true});
  await send("design",{text:"画画",model:true});
  assert.deepEqual(engines(),["needs","personalization","design"]);
});

test("Study, scheduled research and workflow keep their own routes through confirmations",async t=>{
  const {send,confirm,engines}=rig(t,()=>"[S1] 这是示范资料。");
  const source=await send("resource",{text:"示范资料的第一行。",name:"示范"});
  const id=source.preview.id;
  await confirm(source);
  await send("study",{ids:[id]});
  await send("discard");
  assert.deepEqual(engines(),["study","study"]);
  const {board}=await confirm(send("design",{text:"做笔记"}));
  await confirm(send("flow",{board,steps:["summarize"],text:"测试材料"}));
  await send("discard");
  assert.equal(engines().at(-1),"workflow");
  const mission=await confirm(send("mission",{ids:[id],text:"总结示范材料"}));
  await send("tick",{id:mission.id,singleStage:true});
  await send("tick",{id:mission.id,singleStage:true});
  assert.equal(engines().at(-1),"research");
});

test("Tool, planning and software calls cannot grant execution by returning text",async t=>{
  const {send,confirm,engines}=rig(t,({engine,system})=>{
    if(engine==="software")return system.includes("给需求拟定")?
      JSON.stringify({name:"大写",tests:[{input:"a",expected:"A"},{input:"b",expected:"B"}]}):
      JSON.stringify({steps:["upper"]});
    return "{}";
  });
  await assert.rejects(send("tool",{text:"用大写显示"}));
  await assert.rejects(send("assistTransfer",{goal:"整理",choices:[],outputs:[]}));
  const pending=await confirm(send("softwareBrief",{text:"拟定工具"}));
  assert.ok(pending.token);
  assert.deepEqual(engines(),["tools","planning","software","software"]);
  await send("discard");
});

test("Vision validates pixels before routing and keeps the desktop response shape",async t=>{
  const {send,calls}=rig(t,()=>"合成图像");
  const image={width:32,height:32,bgra:Buffer.alloc(32*32*4).toString("base64")};
  await assert.rejects(send("vision",{...image,bgra:"broken"}));
  assert.equal(calls.length,0);
  assert.deepEqual(await send("vision",{...image,question:"内容？"}),{text:"合成图像"});
  assert.equal(calls[0].engine,"vision");
  assert.deepEqual(calls[0].image,image);
  assert.equal(calls[0].user,"内容？");
});

test("Learning and refinement use independent models without disclosing reserved tests",async t=>{
  const {calls,send,confirm,engines}=rig(t,({engine})=>JSON.stringify({
    steps:engine==="learning"?["upper"]:["trim","upper"]
  }));
  let lesson;
  for(const text of ["sample-a","sample-b","reserved-final"]){
    const {ref}=await confirm(send("desktopTransfer",{source:{text}}));
    lesson=await confirm(send("showWork",{id:lesson?.id,name:"大写示例",method:"model",ref,expected:text.toUpperCase()}));
  }
  const generated=await send("tick");
  assert.ok(generated.localOnly);
  const {id}=await confirm(send("adoptPractice",{id:generated.draft}));
  await confirm(send("softwareFeedback",{id,text:"保留大写并去除首尾空格",
    tests:[{input:" sample-holdout ",expected:"SAMPLE-HOLDOUT"}]}));
  await send("tick");
  assert.deepEqual(engines(),["learning","refine"]);
  assert.doesNotMatch(JSON.stringify(calls),/reserved-final|sample-holdout/i);
});

test("Project planning routes before any native build or installation",async t=>{
  const builder=require("../release/engine/nativeBuildV7.cjs");
  // Inventing a brief checks compiler availability, but must not build yet.
  t.mock.method(builder,"describeNative",()=>({available:true,fingerprint:"test-only"}));
  t.mock.method(builder,"buildNative",()=>assert.fail("unexpected native build"));
  const fs=require("node:fs"),os=require("node:os");
  const nativeDir=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"dongbean-model-test-"));
  t.after(()=>fs.rmdirSync(nativeDir));
  const calls=[];
  const engine=openEngine({nativeDir,routeModel:async payload=>{
    calls.push(payload.engine);
    return JSON.stringify({name:"大写",tests:[{input:"a",expected:"A"},{input:"b",expected:"B"}]});
  }});
  t.after(()=>engine.close());
  const proposal=await engine.dispatch({op:"inventNative",text:"将字母转成大写"});
  assert.equal(proposal.kind,"nativeBrief");
  assert.deepEqual(calls,["projects"]);
});
