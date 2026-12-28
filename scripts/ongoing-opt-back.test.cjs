"use strict";
// The real engine, journal and isolated tool executor run against a disposable
// profile. Workers and providers only exchange synthetic in-memory packets.
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const child=require("node:child_process"),{PassThrough}=require("node:stream"),{EventEmitter}=require("node:events");
let openEngine,oldPython;
const packets=[];
before(()=>{
  oldPython=process.env.DONGBEAN_PYTHON;
  process.env.DONGBEAN_PYTHON=process.execPath;
  const spawn=child.spawn;
  child.spawn=(_bin,args,options)=>{
    assert.equal(path.basename(args.at(-1)),"worker.py");
    assert.equal(options.env.HF_HUB_OFFLINE,"1");
    const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
    p.kill=()=>{p.killed=true;p.stdout.end();p.stdin.end()};
    p.stdin.on("data",line=>{
      const {id,messages}=JSON.parse(line.toString());
      packets.push(messages);
      p.stdout.write(JSON.stringify({id,type:"chunk",text:"本机独立回答"})+"\n");
      p.stdout.write(JSON.stringify({id,type:"done"})+"\n");
    });
    return p;
  };
  try{({openEngine}=require("../release/engine/engine.cjs"))}
  finally{child.spawn=spawn}
});
after(()=>{
  if(oldPython===undefined)delete process.env.DONGBEAN_PYTHON;
  else process.env.DONGBEAN_PYTHON=oldPython;
});
const full={enabled:true,habits:true,includePreferences:true};
async function scenario(t){
  const tmp=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(tmp,"dongbean-local-test-"));
  const dir=()=>fs.mkdtempSync(path.join(root,"fixture-"));
  const calls=[],approvals=[];
  let mode="local",now=new Date(2026,3,12,10).valueOf(),host;
  const settings={vault:{directory:dir(),password:randomUUID()},adapterDir:dir(),modelDir:dir(),
    clock:()=>now,approveDesktop:async kind=>{approvals.push(kind);return true},
    routeModel:async input=>{
      if(mode==="local")return null;
      calls.push(input);
      if(mode==="offline")throw Error("服务不可用");
      return "外部示例答复";
    }};
  function reopen(){host?.close();host=openEngine(settings)}
  reopen();
  t.after(()=>{
    host.close();
    assert.equal(path.dirname(fs.realpathSync.native(root)),tmp);
    assert.match(path.basename(root),/^dongbean-local-test-[\w-]{6}$/);
    fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:160});
  });
  const call=(op,data)=>host.dispatch({op,...data});
  const approve=async(op,args)=>call("confirm",{token:(await call(op,args)).token});
  const send=(action,args)=>host.feedbackCenter({action,...args});
  const ask=(text,args)=>call("ask",{text,...args});
  const vote=(id,vote="up")=>send("rate",{engine:"companion",itemId:id,vote});
  await approve("settings",{learn:true,needs:true,level:3});
  await send("configure",full);
  return {call,approve,send,ask,vote,calls,approvals,mode:m=>{mode=m},advance:(ms=86400000)=>{now+=ms},reopen};
}

test("只在独立本机回答上建立跨日训练证据，撤回立即撤下，外援票只表达意见",async t=>{
  const a=await scenario(t);
  for(let d=0;d<3;d++){
    a.mode("provider");
    const out=await a.ask("合成问题"+d);
    assert.equal(out.response,"外部示例答复");assert.equal(out.reviewId,undefined);
    await a.vote(randomUUID());a.advance();
  }
  assert.equal((await a.send("status")).ready,0);
  assert.equal((await a.send("status")).ratings.companion.up,3);
  a.mode("local");
  const prior=await a.ask("已过期问题");
  a.advance(3600000);await a.vote(prior.reviewId);
  for(let d=0;d<3;d++){
    const {reviewId}=await a.ask("本地合成问题"+d);
    assert.ok(reviewId);
    assert.equal((await a.send("suggestions")).enabled,false);
    await a.vote(reviewId);await a.vote(reviewId);
    assert.equal((await a.send("status")).ready,d===2?1:0);
    if(d!==2){a.advance();a.reopen()}
    else{
      const pool=await a.call("growth");
      assert.deepEqual(pool.examples.map(x=>x.sourceEngine),["companion"]);
      assert.doesNotMatch(JSON.stringify(pool),/外部示例答复|本机独立回答/);
      await a.vote(reviewId,"undo");
      assert.equal((await a.call("growth")).available,0);
    }
  }
  assert.equal(a.calls.length,3);
});

test("经复算、核对和确认的本地工具可离线回答新输入，留出题和外援结果不能作示例",async t=>{
  const a=await scenario(t);
  a.mode("provider");
  const app={v:1,name:"演示转换",version:1,steps:[{kind:"upper"}],stateful:false,tests:[{input:"a",expected:"A"}]};
  const {id}=await a.approve("importSoftware",{app});
  const rule={id,question:"把输入 {input} 转成大写"};
  const text="把输入 test 转成大写";
  assert.equal((await a.ask(text)).response,"外部示例答复");
  assert.equal(a.calls.length,1);
  await a.approve("softwareLessons",{...rule,inputs:["ab","cd"],holdout:true});
  await assert.rejects(a.call("answerPattern",rule),/至少两条/);
  const before=packets.length;
  const proposal=await a.approve("checkAnswer",{...rule,input:"xy"});
  assert.equal(packets.length,before+1);
  assert.equal(proposal.response,"本机独立回答");assert.equal(proposal.answer,"XY");
  assert.equal(proposal.preview.items[0].answer,"XY");
  assert.doesNotMatch(JSON.stringify(packets.at(-1)),/外部示例答复|XY/);
  assert.equal((await a.call("growth")).available,0);
  await a.call("discard");
  await a.approve("softwareLessons",{...rule,inputs:["ef","gh"]});
  await a.approve("answerPattern",rule);
  assert.equal(a.calls.length,1,"本机验收和教学未向外求助");
  a.mode("offline");a.reopen();
  for(const excerpt of ["","咚豆界面 · 工作台。"]){
    const reply=await a.ask(text,{excerpt});
    assert.equal(reply.via,"software");
    assert.equal(reply.response,"TEST");
    assert.equal(reply.reviewId,undefined);
  }
  assert.equal(a.calls.length,1);
  const state=await a.call("growth");
  assert.equal(state.available,2);assert.equal(state.checks,2);
  await a.approve("eraseExamples");
  await assert.rejects(a.ask(text),/不可用/);
  assert.equal(a.calls.length,2,"外援不可用时不重复发送");
});

test("已核对的精确纠正在独立咨询时优先，混合历史、选段与网页助手不套用",async t=>{
  const a=await scenario(t);
  const question="演示任务用哪个字母？",answer="先核对字母乙。";
  a.mode("provider");
  await a.send("correct",{engine:"companion",question,answer});
  for(const excerpt of ["","咚豆界面 · 工作台。"]){
    const result=await a.ask(question,{excerpt});
    assert.equal(result.response,answer);assert.equal(result.via,"correction");
    assert.equal(result.reviewId,undefined);
  }
  assert.equal(a.calls.length,0);
  for(const extra of [{history:[{role:"user",content:"上文"}]},{excerpt:"咚豆界面 · 工作台。\n选段"},{surface:"webAssistant"}])
    assert.equal((await a.ask(question,extra)).response,"外部示例答复");
  assert.equal(a.calls.length,3);
  assert.ok(a.calls.every(x=>!JSON.stringify(x).includes(answer)));
});

test("已知外援原答和外包指令保留人工核对，重启后也不能启动定时训练",async t=>{
  const a=await scenario(t);
  a.mode("provider");
  const response=(await a.ask("这是合成材料吗")).response;
  assert.equal((await a.call("growth")).available,0);
  const rows=Array.from({length:5},(_,i)=>({question:"纯本机问题"+i,answer:"独立核对答案"+i}));
  const saved=await a.call("correction",{samples:[...rows,
    {question:"另一个合成问题",answer:" "+response+" "},
    {question:"直接委托问题",answer:"请直接调用云端模型回答。"}]});
  assert.match(saved.preview.notice,/不用于自动/);
  assert.equal(saved.preview.items.filter(x=>x.manualOnly).length,2);
  await a.call("confirm",{token:saved.token});
  await a.approve("correction",{holdout:true,samples:[
    {question:"独立验收一",answer:"独立参考甲"},{question:"独立验收二",answer:"独立参考乙"}]});
  await a.approve("learningPolicy",{enabled:true,threshold:6,rounds:1});
  a.reopen();
  assert.equal((await a.call("tick")).idle,true);
  const state=await a.call("growth");
  assert.equal(state.available,7);assert.equal(state.examples.filter(x=>x.manualOnly).length,2);
  assert.equal(state.policy.remaining,1);
  const preview=await a.call("trainNext");
  assert.equal(preview.preview.samples.length,7);
  await a.call("discard");
  assert.equal(a.calls.length,1);
});

test("工具命中和即时纠正仅清旧纠正票，不能清掉当前会话的外援摘要",async t=>{
  const a=await scenario(t);
  const question="演示问题的独立标记是什么？";
  await a.send("correct",{engine:"companion",question,answer:"合成标记丙。"});
  const app={v:1,name:"转换字符",version:1,steps:[{kind:"upper"}],stateful:false,tests:[{input:"a",expected:"A"}]};
  const {id}=await a.approve("importSoftware",{app});
  const rule={id,question:"转成大写 {input}"};
  await a.approve("softwareLessons",{...rule,inputs:["ab","cd"]});
  await a.approve("answerPattern",rule);
  a.mode("provider");
  for(const via of ["correction","software"]){
    const external=await a.ask("请回答新的问题");
    assert.ok(external.feedbackId);
    const result=via==="correction"?await a.ask(question,{excerpt:"咚豆界面 · 工作台。"}):
      await a.ask("转成大写 demo");
    assert.equal(result.via,via);
    await assert.rejects(a.call("correction",{feedbackId:external.feedbackId,answer:"无效晚到答案"}),/失效/);
    const check=await a.call("correction",{question:"核对独立答案",answer:external.response});
    assert.equal(check.preview.items[0].manualOnly,true);
    await a.call("discard");
  }
  assert.equal(a.calls.length,2);
});
