"use strict";
// Only local-model completions are substituted, in this isolated build.
// All dispatch, confirmations, worker executions, sync and vaults are real.
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs"),os=require("node:os");
const {randomUUID}=require("node:crypto");
const {compile}=require("./compile-engine.cjs");
const tmp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(tmp,"dongbean-refine-"));
const subdir=()=>fs.mkdtempSync(path.join(root,"samples-"));
let open,transport;
before(async()=>{
  await compile(root);
  open=require(path.join(root,"engine.cjs")).openEngine;
  transport=require(path.join(root,"syncTransportV4.cjs")).createTransport;
  const bridge=require(path.join(root,"continuityV3.cjs")),connect=bridge.connect;
  bridge.connect=kwargs=>connect({...kwargs,ask:kwargs.options.reply});
});
after(()=>{
  assert.equal(fs.realpathSync.native(root),root);
  assert.equal(path.dirname(root),tmp);
  assert(!fs.lstatSync(root).isSymbolicLink());
  assert.match(path.basename(root),/^dongbean-refine-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:160});
});
function host(t,options={}){
  const calls=[],replies=[];
  const vault={directory:subdir(),password:randomUUID()};
  async function reply(system,question,local,signal){
    assert.equal(local,true);signal.throwIfAborted();
    calls.push({system,question});
    assert(replies.length,"意外的模型调用");
    const value=replies.shift();
    return typeof value==="function"?value(signal):value;
  }
  let h;
  function start(){h?.close();h=open({vault,...options,reply})}
  start();
  t.after(()=>h.close());
  const run=(op,args={})=>h.dispatch({op,...args});
  const confirm=proposal=>{assert(proposal.token);return run("confirm",{token:proposal.token})};
  const approve=async(op,args)=>confirm(await run(op,args));
  return {run,confirm,approve,start,calls,replies,vault,
    add:async app=>(await approve("importSoftware",{app})).id,
    status:()=>run("softwareChanges"),info:id=>run("softwareInfo",{id})};
}
const steps=(...kinds)=>JSON.stringify({steps:kinds});
const upper={v:1,version:1,name:"名录",steps:[{kind:"upper"}],stateful:false,
  tests:[{input:"old-test-857",expected:"OLD-TEST-857"}]};
const feedback={text:"保留大写，去除首尾空白，忽略空行，去重。",
  tests:[{input:"  abc331\nABC331\n abc331 ",expected:"ABC331"}]};
const improved=steps("clean","upper","unique");
const brittle={...upper,name:"两倍",steps:[{kind:"js",code:"return Number(input)*2;"}],
  tests:[{input:"1.5",expected:"3"}]};
const fixed="function transform(input){const n=Number(input)*2;return Number.isFinite(n)?String(n):'输入无效';}";

test("点评经授权保存，重启后自动改进并复验旧测试，独立试用后批准或回退",async t=>{
  const a=host(t),id=await a.add(upper);
  const proposal=await a.run("softwareFeedback",{id,...feedback});
  assert.equal(proposal.preview.baseline.pass,false);
  assert.deepEqual((await a.status()).changes,[]);
  assert((await a.run("tick")).idle);
  const {draft}=await a.confirm(proposal);
  a.start();
  a.replies.push(improved);
  const ready=await a.run("tick");
  assert.equal(ready.draft,draft);
  assert.equal(ready.passed,2);
  assert.equal(ready.regressions,1);
  assert.equal(ready.status,"ready");
  assert.equal(a.calls.length,1);
  assert.match(a.calls[0].question,/upper/);
  assert.doesNotMatch(JSON.stringify(a.calls),/331|857/);
  a.start();
  assert.deepEqual((await a.info(id)).app,upper);
  assert.equal((await a.run("trialChange",{id:draft,text:" z\nZ\nz "})).text,"Z");
  const requested=await a.run("acceptChange",{id:draft});
  assert.equal(requested.kind,"installSoftware");
  assert.equal(requested.preview.proof.passed,2);
  assert.deepEqual(requested.preview.before,upper.steps);
  assert.deepEqual(requested.preview.additionalTests,feedback.tests);
  await a.run("discard");
  await assert.rejects(a.confirm(requested));
  assert.deepEqual((await a.info(id)).app,upper);
  const installed=await a.approve("acceptChange",{id:draft});
  assert.equal(installed.version,2);
  assert.deepEqual((await a.status()).changes,[]);
  assert.equal((await a.approve("useSoftware",{id,text:" a\n A \nb"})).text,"A\nB");
  assert.equal((await a.approve("rollbackSoftware",{id})).version,1);
  assert.deepEqual((await a.info(id)).app,upper);
});

test("只提供点评时先确认模型拟题，再确认测试，拒绝草稿后不会自动重复开发",async t=>{
  const a=host(t),id=await a.add(upper);
  const p=await a.run("softwareFeedback",{id,text:feedback.text});
  assert.equal(p.kind,"suggestCases");assert.equal(a.calls.length,0);
  a.replies.push(JSON.stringify(feedback.tests[0]),improved);
  const q=await a.confirm(p);
  assert.equal(q.preview.suggested,true);
  assert.deepEqual(q.preview.tests,feedback.tests);
  assert.deepEqual((await a.status()).changes,[]);
  const {draft}=await a.confirm(q);
  await a.run("tick");
  const gone=await a.approve("rejectChange",{id:draft});
  assert(gone.rejected);
  await assert.rejects(a.run("acceptChange",{id:draft}));
  assert.deepEqual((await a.info(id)).app,upper);
  assert((await a.run("tick")).idle);
  assert.equal(a.calls.length,2);
});

test("未授权不记录。两次真实运行异常后，仅用固定合成数据自动复现并起草修复",async t=>{
  const a=host(t),id=await a.add(brittle);
  const raw="用户未授权的业务资料-3210037";
  const fail=()=>assert.rejects(a.run("useSoftware",{id,text:raw}),/隔离计算/);
  await fail();await fail();
  assert.deepEqual(await a.status(),{watches:[],changes:[]});
  assert((await a.run("tick")).idle);
  await a.approve("softwareWatch",{id,enabled:true});
  await a.approve("useSoftware",{id,text:"20"});
  await fail();
  assert((await a.run("tick")).idle);
  a.start();
  await assert.rejects(a.run("desktopTransfer",{source:{text:raw},software:[id]}),/隔离计算/);
  const state=await a.status();
  assert.equal(state.watches[0].failures.text,2);
  assert.equal(state.watches[0].success,1);
  assert.equal(state.changes[0].source,"diagnosis");
  assert.equal(state.watches[0].remaining,0);
  a.replies.push(steps("js"),fixed);
  const {draft,passed}=await a.run("tick");
  assert.equal(passed,4);
  assert.equal((await a.run("trialChange",{id:draft,text:"y"})).text,"输入无效");
  await fail();
  const p=await a.run("acceptChange",{id:draft});
  assert.deepEqual(p.preview.additionalTests.map(x=>x.input),["x","hello","1e308"]);
  assert(!JSON.stringify([p,state,a.calls,await a.run("continuity")]).includes(raw));
  assert(!JSON.stringify(a.calls).includes("hello"));
  await a.confirm(p);
  assert.deepEqual(await a.status(),{watches:[],changes:[]});
  assert.equal((await a.approve("useSoftware",{id,text:raw})).text,"输入无效");
  assert.equal((await a.approve("desktopTransfer",{source:{text:"3"},software:[id]})).text,"6");
});

test("不能复现时不猜测结果，不传现场、不重复消耗模型，撤销诊断立即清除队列",async t=>{
  const a=host(t);
  const id=await a.add({...upper,steps:[{kind:"js",code:'if(input==="unique") throw Error(input);return input.toUpperCase();'}]});
  await a.approve("softwareWatch",{id,enabled:true});
  for(let i=0;i<2;i++)await assert.rejects(a.run("useSoftware",{id,text:"unique"}));
  const result=await a.run("tick");
  assert.equal(result.status,"failed");
  assert.match(result.issue,/复现/);
  assert((await a.run("tick")).idle);
  assert.equal(a.calls.length,0);
  await a.approve("softwareWatch",{id,enabled:false});
  assert.deepEqual(await a.status(),{watches:[],changes:[]});
});

test("拒绝退步、恶意代码与错误格式，最多一次重新授权，不自动覆盖软件",async t=>{
  const a=host(t),id=await a.add(upper);
  const {draft}=await a.approve("softwareFeedback",{id,...feedback});
  await assert.rejects(a.run("softwareFeedback",{id,...feedback}));
  a.replies.push('{"steps":[{"kind":"js","code":"return process.env;"}]}',steps("store"),'return "ABC331";');
  await assert.rejects(a.run("tick"),/未通过/);
  assert.equal((await a.status()).changes[0].status,"failed");
  assert((await a.run("tick")).idle);
  assert.equal(a.calls.length,3);
  await assert.rejects(a.run("acceptChange",{id:draft}));
  await a.approve("retryChange",{id:draft});
  a.replies.push("bad","bad","return globalThis;");
  await assert.rejects(a.run("tick"));
  await assert.rejects(a.run("retryChange",{id:draft}));
  assert.deepEqual((await a.info(id)).app,upper);
});

test("模型超时与环境故障分别提示，不保存内部异常与路径",async t=>{
  const a=host(t),id=await a.add(upper);
  const {draft}=await a.approve("softwareFeedback",{id,...feedback});
  a.replies.push(()=>{throw Error("本机模型超时。")},()=>{throw Error("PRIVATE_PATH")});
  await assert.rejects(a.run("tick"),/推理超时/);
  await a.approve("retryChange",{id:draft});
  await assert.rejects(a.run("tick"),/运行环境/);
  assert.doesNotMatch(JSON.stringify([await a.status(),await a.run("continuity")]),/PRIVATE_PATH/);
  assert.deepEqual((await a.info(id)).app,upper);
});

test("停止生成后不继续，手动更新、回退与停用均使原改进和诊断授权失效",async t=>{
  const a=host(t),id=await a.add(upper);
  await a.approve("softwareWatch",{id,enabled:true});
  const {draft}=await a.approve("softwareFeedback",{id,...feedback});
  let started;
  const waiting=new Promise(resolve=>{started=resolve});
  a.replies.push(signal=>new Promise((_,reject)=>{
    signal.addEventListener("abort",()=>reject(signal.reason),{once:true});started();
  }));
  const tick=assert.rejects(a.run("tick"));
  await waiting;await a.run("stop");await tick;
  a.start();
  assert.equal((await a.status()).changes[0].status,"interrupted");
  assert((await a.run("tick")).idle);
  await a.approve("retryChange",{id:draft});
  await a.approve("importSoftware",{id,app:{...upper,version:2}});
  assert.deepEqual(await a.status(),{changes:[],watches:[]});
  await assert.rejects(a.run("acceptChange",{id:draft}));
  for(const op of ["rollbackSoftware","disableSoftware"]){
    await a.approve("softwareFeedback",{id,...feedback});
    await a.approve(op,{id});
    assert.deepEqual((await a.status()).changes,[]);
  }
});

test("私有状态永远不参与试运行，状态动作也不能因模型给出新程序而发生变化",async t=>{
  const a=host(t),id=await a.add({...upper,stateful:true,steps:[{kind:"append"}],
    tests:[{input:"ok",expected:"ok",expectedState:"ok"}]});
  await a.approve("useSoftware",{id,text:"个人私有记录"});
  await assert.rejects(a.run("softwareWatch",{id,enabled:true}));
  const task={id,text:"去首尾空白后追加",tests:[{input:" a ",expected:"a",expectedState:"a"}]};
  const {draft}=await a.approve("softwareFeedback",task);
  a.replies.push(steps("trim","store"),steps("trim","append"));
  await assert.rejects(a.run("tick"));
  await a.approve("retryChange",{id:draft});
  await a.run("tick");
  const trial=await a.run("trialChange",{id:draft,text:" q ",state:"合成"});
  assert.equal(trial.state,"合成\nq");
  await a.approve("acceptChange",{id:draft});
  assert.equal((await a.approve("useSoftware",{id,text:" x "})).text,"个人私有记录\nx");
  assert.doesNotMatch(JSON.stringify(a.calls),/个人私有记录/);
});

test("私有改进不进入应用同步，授权升级后仅同步软件定义和验收用例",async t=>{
  const sync={directory:subdir(),password:randomUUID()};
  const a=host(t,{sync}),id=await a.add(upper);
  await a.approve("syncLink",{groups:["apps"]});
  await a.approve("softwareWatch",{id,enabled:true});
  await a.approve("softwareFeedback",{id,...feedback});
  a.replies.push(improved);
  const {draft}=await a.run("tick");
  await a.run("syncNow");
  const remote=async()=>JSON.stringify((await transport(sync).read()).data);
  assert.doesNotMatch(await remote(),/331|去除首尾空白|watches|diagnosis|refinement/);
  await a.approve("acceptChange",{id:draft});
  await a.run("syncNow");
  const synced=await remote();
  assert.match(synced,/331/);
  assert.doesNotMatch(synced,/去除首尾空白|watches|diagnosis|refinement/);
});

test("从桌面操作中演示学习的软件经过点评和升级仍保持本机专用",async t=>{
  const sync={directory:subdir(),password:randomUUID()};
  const a=host(t,{sync});
  await a.approve("syncLink",{groups:["apps"]});
  let lesson;
  for(const text of ["sample-a","sample-b","sample-c"]){
    const {ref}=await a.approve("desktopTransfer",{source:{text}});
    lesson=await a.approve("showWork",{id:lesson?.id,name:"私有演示",ref,expected:text.toUpperCase()});
  }
  a.replies.push(steps("upper"),improved);
  const generated=await a.run("tick");
  assert.equal(generated.localOnly,true);
  const {id}=await a.approve("adoptPractice",{id:generated.draft});
  const {draft}=await a.approve("softwareFeedback",{id,...feedback});
  await a.run("tick");
  const proposal=await a.run("acceptChange",{id:draft});
  assert.equal(proposal.preview.localOnly,true);
  assert.match(proposal.preview.synchronization,/仅限本机/);
  await a.confirm(proposal);
  assert.equal((await a.approve("desktopTransfer",{source:{text:" b\nb "},software:[id]})).text,"B");
  assert.deepEqual((await a.run("syncNow")).sent,[]);
  assert.equal((await a.run("software")).apps[0].localOnly,true);
});

test("拦截凭证、越权字段、测试篡改、重复或已满足的需求，无模型调用",async t=>{
  const a=host(t),id=await a.add(upper);
  for(const patch of [{private:true},{enabled:true},{text:"API_KEY=123"},{text:""},
    {tests:[{input:"abc",expected:"ABC"}]},{tests:[{input:"密码",expected:"x"}]},
    {tests:[{input:"abc",expected:"x",state:"s"}]},
    {tests:[{input:"old-test-857",expected:"x"}]},
    {tests:[{input:"abc",expected:"a",permissions:["network"]}]},
    {tests:Array.from({length:48},(_,i)=>({input:"t"+i,expected:"x"}))}]){
    await assert.rejects(a.run("softwareFeedback",{id,...feedback,...patch}));
  }
  await assert.rejects(a.run("softwareChanges",{private:true}));
  assert((await a.run("tick")).idle);
  assert.equal(a.calls.length,0);
});
