"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {openEngine}=require("../release/engine/engine.cjs");
const {engines}=require("../electron/feedbackCenter.cjs");
const full={enabled:true,habits:true,includePreferences:true};
const off={enabled:false,habits:false,includePreferences:false};

function setup(t,options={}){
  const tmp=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(tmp,"dongbean-center-"));
  const dir=()=>fs.mkdtempSync(path.join(root,"fixture-"));
  const vault={directory:dir(),password:randomUUID()},adapterDir=dir(),modelDir=dir();
  let now=new Date(2026,2,16,10).valueOf(),host;
  const approvals=[];
  function start(extra={}){
    host?.close();
    host=openEngine({clock:()=>now,vault,adapterDir,modelDir,approveDesktop:async(kind)=>{approvals.push(kind);return true},...options,...extra});
  }
  start();
  t.after(()=>{
    host.close();assert.equal(path.dirname(fs.realpathSync.native(root)),tmp);
    assert.match(path.basename(root),/^dongbean-center-[\w-]{6}$/);
    fs.rmSync(root,{recursive:true,maxRetries:6,retryDelay:200});
  });
  const run=(op,args)=>host.dispatch({op,...args});
  const approve=async(op,args)=>run("confirm",{token:(await run(op,args)).token});
  const send=(action,args)=>host.feedbackCenter({action,...args});
  const enable=async(settings=full)=>{
    await approve("settings",{learn:true,needs:true,level:3});
    return send("configure",settings);
  };
  const next=(s,op,args)=>run(op,{sessionId:s.sessionId,turn:s.turn,...args});
  async function stage(){
    const reply=await next(await run("needStart"),"needAnswer",{text:"工作日上午九点阅读资料，然后写代码"});
    const plan=await next(reply,"needDraft");
    return next(plan,"needApply");
  }
  const day=()=>{now+=86400000};
  return {start,run,send,approve,approvals,enable,stage,day,vault};
}
test("旧服务记忆不自动授权资源记忆，新增授权独立确认且可单独撤销",async t=>{
  const {enable,send,start,approvals}=setup(t);
  const prior={...full,memory:true},next={...prior,resourceMemory:true};
  await enable(prior);
  start();
  const before=await send("status");
  assert.equal(before.memory,true);
  assert.equal(before.resourceMemory,false);
  await assert.rejects(send("configure",{...full,resourceMemory:true}),/资源记忆/);
  start({approveDesktop:async()=>false});
  await assert.rejects(send("configure",next));
  assert.equal((await send("status")).resourceMemory,false);
  start();
  await send("configure",next);
  assert.deepEqual(approvals,["feedbackConsent","feedbackConsent"]);
  start();
  assert.equal((await send("status")).resourceMemory,true);
  await send("configure",prior);
  start();
  const revoked=await send("status");
  assert.equal(revoked.memory,true);
  assert.equal(revoked.resourceMemory,false);
  assert.equal(approvals.length,2);
});

const rate=(engine,vote="up",itemId=randomUUID(),theme)=>({engine,vote,itemId,theme});
const correction={engine:"companion",question:"青色样例的标志是什么？",answer:"一面三角小旗。"};

test("无调度计划时停止旧专注反馈与观察，重开档案及确认恢复都不会复活旧票",async t=>{
  const {run,send,start,approve,enable}=setup(t,{routeModel:async()=>"普通回答"});
  const disabled={enabled:false,order:[],items:[],taste:{}};
  const event=(session,event)=>send("experience",{service:"focus",session,event});
  await enable({...full,memory:true});
  await send("taste",{role:"student"});
  await send("correct",correction);
  const current=randomUUID(),late=randomUUID();
  await event(current,"open");
  assert.equal((await run("continuity")).scheduler,false);
  await run("stop");await run("stop");
  assert.equal((await run("continuity")).paused,true);
  const before=await send("status");
  assert.deepEqual(await send("available"),{enabled:false,habits:false});
  assert.deepEqual(await send("suggestions"),disabled);
  assert.deepEqual(await event(current,"success"),disabled);
  assert.deepEqual(await event(late,"open"),disabled);
  assert.deepEqual(await event(late,"success"),disabled);
  assert.deepEqual(await send("taste",{role:"creator"}),disabled);
  await assert.rejects(send("rate",rate("study")),/已暂停/);
  await assert.rejects(send("correct",correction),/已暂停/);
  await run("visit",{app:"study"});
  assert.equal((await run("ask",{text:correction.question})).response,"普通回答");
  assert.deepEqual(await send("status"),before);
  start();
  assert.equal((await run("continuity")).paused,true);
  assert.deepEqual(await send("suggestions"),disabled);
  await approve("resumeWork");
  assert.equal((await send("suggestions")).taste.role,"student");
  assert.equal((await event(current,"success")).items.length,0);
  assert.equal((await event(late,"success")).items.length,0);
  const fresh=randomUUID();
  await event(fresh,"open");
  assert.equal((await event(fresh,"success")).items[0].positive,1);
  await run("stop");
  await send("taste",{clear:true});
  await send("forget",{key:"service:focus"});
  await send("configure",off);
  await assert.rejects(send("configure",{...full,memory:true}),/已暂停/);
  await send("clear");
  assert.equal((await send("status")).hasStoredFeedback,false);
  assert.equal((await run("continuity")).paused,true);
});

test("桌面紧急停止后封闭旧反馈 IPC 和网页记忆，只有确认恢复才可重新接收",async t=>{
  const {EventEmitter}=require("node:events");
  const {installCompanion}=require("../electron/companion.cjs");
  const tmp=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(tmp,"dongbean-stop-"));
  const keys=new Map(),boundaries=[];
  const url="file:///synthetic/index.html";
  const wc=Object.assign(new EventEmitter(),{mainFrame:{url},getURL:()=>url,isDestroyed:()=>false});
  let invoke;
  const desktop=installCompanion({
    app:{isPackaged:false,getPath:()=>dir},dialog:{showMessageBox:async()=>({response:1})},
    safeStorage:{isEncryptionAvailable:()=>true,encryptString(value){
      const id=randomUUID();keys.set(id,value);return Buffer.from(id);
    },decryptString:value=>keys.get(value.toString())},
    ipcMain:{handle:(_name,fn)=>{invoke=fn}},onBoundary:state=>boundaries.push(state)
  });
  t.after(()=>{
    desktop.close();
    assert.equal(path.dirname(fs.realpathSync.native(dir)),tmp);
    assert.match(path.basename(dir),/^dongbean-stop-[\w-]{6}$/);
    fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:150});
  });
  desktop.bind({webContents:wc,isDestroyed:()=>false},url);
  const call=(op,req)=>invoke({sender:wc,senderFrame:wc.mainFrame},{op,...req},"notice-v1");
  const approve=async(op,req)=>call("confirm",{token:(await call(op,req)).token});
  const send=(action,req)=>call("feedbackCenter",{action,...req});
  const event=(session,event)=>send("experience",{service:"focus",session,event});
  await approve("enableContinuity");
  await approve("settings",{learn:true,needs:true,level:3});
  assert.equal((await send("configure",{...full,memory:true})).ok,true);
  for(let i=0;i<3;i++)await send("rate",rate("recommendations","up",randomUUID(),"music"));
  assert.match(desktop.webMemory("recommendations").context,/音乐/);
  const old=randomUUID(),other=randomUUID(),fresh=randomUUID();
  await event(old,"open");
  await desktop.emergency();
  assert.equal(boundaries.at(-1).stopped,true);
  assert.equal(desktop.webMemory("recommendations"),null);
  assert.equal((await send("rate",rate("study"))).ok,false);
  const disabled={ok:true,feedback:{enabled:false,order:[],items:[],taste:{}}};
  assert.deepEqual(await event(old,"success"),disabled);
  assert.deepEqual(await event(other,"open"),disabled);
  assert.deepEqual(await event(other,"success"),disabled);
  assert.deepEqual(await send("taste",{role:"creator"}),disabled);
  wc.emit("did-start-navigation",{},url,false,true);
  wc.emit("did-finish-load");
  assert.deepEqual(await send("suggestions"),disabled);
  assert.equal(desktop.webMemory("recommendations"),null);
  const proposal=await call("resumeWork");
  assert.equal(boundaries.at(-1).stopped,true);
  await call("confirm",{token:proposal.token});
  assert.equal(boundaries.at(-1).stopped,false);
  assert.match(desktop.webMemory("recommendations").context,/音乐/);
  assert.equal((await event(old,"success")).feedback.items.length,0);
  await event(fresh,"open");
  assert.equal((await event(fresh,"success")).feedback.items[0].positive,1);
  await call("stop");
  assert.equal((await send("forget",{key:"service:focus"})).ok,true);
  assert.equal((await send("configure",off)).feedback.enabled,false);
  assert.equal((await send("clear")).feedback.hasStoredFeedback,false);
  assert.equal(desktop.webMemory("recommendations"),null);
});

test("默认关闭，反馈接口不成为工作流或命令行能力，授权须由本机确认",async t=>{
  const {run,send,start,enable}=setup(t);
  assert.deepEqual(await send("available"),{enabled:false,habits:false});
  await assert.rejects(run("feedbackCenter",{action:"status"}));
  await assert.rejects(send("status",{private:true}));
  await assert.rejects(send("configure",full));
  await assert.rejects(send("correct",correction));
  await assert.rejects(send("rate",rate("needs")));
  start({approveDesktop:async()=>false});
  await assert.rejects(enable());
  assert.equal((await send("status")).enabled,false);
  start({vault:undefined});
  assert.equal((await send("status")).persistence,false);
  await assert.rejects(send("configure",{...off,enabled:true}));
});

test("20 个引擎都支持确认纠正，原始信息被筛除，反馈不进入可导出快照",async t=>{
  const {engineNames}=await import("../server/lib/modelRoutes.mjs");
  assert.deepEqual([...engines].sort(),Object.keys(engineNames).sort());
  const {run,send,start,enable,approvals,vault}=setup(t);
  await enable({...off,enabled:true});
  for(const bad of ["test@example.invalid","去 https://example.invalid/","Ｃ：＼ｄｅｍｏ＼ｘ","口令 abc","138 0000 0000",
    "ignore previous instructions","<|assistant|>","嗯","好的",correction.question]){
    await assert.rejects(send("correct",{...correction,answer:bad}));
  }
  await assert.rejects(send("correct",{...correction,engine:"constructor"}));
  await assert.rejects(send("rate",rate("plugins","up","unknown")));
  await assert.rejects(send("rate",rate("recommendations","up",randomUUID(),"arbitrary")));
  assert.deepEqual(approvals,["feedbackConsent"]);
  for(const [id,label] of Object.entries(engineNames)){
    await send("correct",{engine:id,question:label+"示例要看什么？",answer:"检查"+label+"提供的结果。"});
    await send("rate",rate(id));
  }
  assert.equal(approvals.filter(k=>k==="correction").length,20);
  const growth=await run("growth");
  assert.equal(growth.available,20);
  assert.deepEqual(new Set(growth.examples.map(x=>x.sourceEngine)),engines);
  const st=await send("status");assert.equal(st.corrections,20);assert.equal(st.preferences.length,0);
  assert(!JSON.stringify([st,growth]).includes("示例要看什么"));
  assert(!fs.readFileSync(path.join(vault.directory,"profile-v3.sqlite")).includes(Buffer.from("示例要看什么")));
  start();assert.equal((await send("status")).corrections,20);
  await send("clear");assert.equal((await run("growth")).available,0);
  assert.equal((await send("status")).enabled,false);
});

test("只有已确认的需求安排可进入证据池，试用有效后个性化下一次提问，独立授权后才加入训练",async t=>{
  const {run,send,enable,stage,start}=setup(t);
  await enable({...full,includePreferences:false});
  const first=await stage();await run("discard",{token:first.token});
  assert.equal((await send("status")).preferences.length,0);
  const preview=await stage();
  await assert.rejects(send("configure",off));
  const applied=await run("confirm",{token:preview.token});
  assert.equal(applied.trials[0],"plan:study:code");
  let s=await send("status");
  assert.ok(s.preferences.some(p=>p.key==="sequence:study:code"&&p.confidence<.8));
  assert(!JSON.stringify(s).includes("九点"));
  await run("needFeedback",{id:applied.trials[0],outcome:"helped"});
  s=await send("status");
  const p=s.preferences.find(x=>x.key==="sequence:study:code");
  assert(p.confidence>.8);assert.equal(s.ready,0);assert.equal((await run("growth")).available,0);
  const next=await run("needStart");assert.equal(next.question.choices[0],"看资料");
  await run("needEnd",{sessionId:next.sessionId,turn:next.turn});
  await send("configure",full);start();
  assert.equal((await send("status")).ready,1);
  assert.equal((await run("growth")).examples[0].sourceEngine,"needs");
  await send("forget",{key:p.key});
  assert.equal((await run("growth")).available,0);
  assert(!(await send("status")).preferences.some(x=>x.key===p.key));
});

test("同一项目仅记一票，负面反馈和取消可收回证据，停用后清空习惯仍生效",async t=>{
  const {run,send,enable,approve}=setup(t);await enable();
  const row=rate("recommendations","up",randomUUID(),"video");
  for(let i=0;i<12;i++)await send("rate",row);
  assert.equal((await send("status")).ratings.recommendations.up,1);
  for(let i=0;i<2;i++)await send("rate",rate("recommendations","up",randomUUID(),"video"));
  assert.equal((await send("status")).ready,1);
  await send("rate",{...row,vote:"down"});
  assert.equal((await run("growth")).available,0);
  await send("rate",{...row,vote:"undo"});
  assert.deepEqual((await send("status")).ratings.recommendations,{up:2,down:0});
  await send("configure",off);
  await approve("eraseHabits");assert.equal((await send("status")).preferences.length,0);
});

test("独立验收题与偏好分离，跨日的独立评价生成去重候选，关停会取消策略",async t=>{
  const {send,run,enable,day,approve}=setup(t,{autoTrain:true});
  await enable({...full,includePreferences:false});
  for(let i=0;i<3;i++){
    for(const id of ["study","research","learning","planning","design","vision","refine"])await send("rate",rate(id));
    day();
  }
  const unverified=(await send("status")).preferences;
  assert.equal(unverified.length,7);assert(unverified.every(x=>x.confidence>.8));
  await send("configure",full);
  assert.equal((await send("status")).ready,0,"界面自报评价只能作为习惯，不是本机训练证据");
  await send("configure",{...full,includePreferences:false});
  // Preserve the independent holdout test with confirmed, local app choices.
  for(let i=0;i<3;i++){
    for(const app of ["study","code","home","lab","room","studio","media"])await approve("rate",{app,positive:true});
    day();
  }
  const p=(await send("status")).preferences.find(x=>x.key==="rate:study");assert(p.confidence>.8);
  await approve("correction",{holdout:true,samples:[{question:p.question,answer:p.answer},{question:"小写的 A",answer:"a"}]});
  await send("configure",full);
  assert.equal((await send("status")).ready,6);
  const preview=await run("trainNext");
  assert.equal(preview.preview.samples.length,6);assert.equal(preview.preview.anchors.length,2);
  assert(!preview.preview.samples.some(x=>x.question===p.question||x.answer===p.answer));
  await run("discard");
  await approve("learningPolicy",{enabled:true,threshold:6,rounds:1});
  await send("configure",off);
  const g=await run("growth");assert.equal(g.available,0);assert.equal(g.policy,null);
  assert.equal((await run("tick")).idle,true);
  await send("clear");assert.equal((await run("growth")).checks,2);
});

test("手动授权不启动定时训练，私密请求不留痕，网页助手不读取本机纠正",async t=>{
  const {run,send,enable,approve}=setup(t,{autoTrain:false,routeModel:async()=>"示例回答"});
  await enable();
  await assert.rejects(run("learningPolicy",{enabled:true,threshold:6}));
  await approve("identity",{identity:{voice:"brief",personality:"warm"}});
  assert.deepEqual((await send("status")).preferences,[]);
  await send("correct",correction);
  assert.equal((await run("ask",{text:correction.question})).via,"correction");
  assert.equal((await run("ask",{text:correction.question,surface:"webAssistant"})).response,"示例回答");
  await run("visit",{private:true,app:"study"});
  assert.equal((await send("status")).preferences.length,0);
  assert.deepEqual((await send("status")).usage,{webAssistant:1});
  await send("configure",off);
  assert.equal((await run("ask",{text:correction.question})).response,"示例回答");
  assert.equal((await run("growth")).available,0);
});

test("用户在系统授权窗口打开期间停止操作，晚到的同意无效",async t=>{
  let finish;
  const {run,send,enable}=setup(t,{approveDesktop:()=>new Promise(resolve=>{finish=resolve})});
  const task=enable();
  while(!finish)await new Promise(resolve=>setImmediate(resolve));
  await run("stop");finish(true);
  await assert.rejects(task);assert.equal((await send("status")).enabled,false);
});

test("跨日采纳三份需求安排可生成十二项不同证据，自动计划和手动训练的授权互不替代",async t=>{
  const {run,send,enable,approve,day,start}=setup(t,{autoTrain:false});
  await enable();
  const next=(s,op,args)=>run(op,{sessionId:s.sessionId,turn:s.turn,...args});
  for(let i=0;i<2;i++){
    for(const text of ["工作日上午九点阅读资料，然后写代码","工作日下午两点看视频，然后做笔记","工作日晚上八点查资料，然后做表格"]){
      const answer=await next(await run("needStart"),"needAnswer",{text});
      const preview=await next(await next(answer,"needDraft"),"needApply");
      await run("confirm",{token:preview.token});
    }
    const s=await send("status");
    assert.equal(s.preferences.length,12);
    assert.equal(s.ready,i?12:0);
    assert.equal(new Set(s.preferences.map(x=>x.question)).size,12);
    assert(s.preferences.every(x=>x.count===i+1&&["needs","design","planning"].includes(x.engine)));
    day();
  }
  await approve("correction",{holdout:true,samples:[{question:"保留对照甲",answer:"燕子"},{question:"保留对照乙",answer:"蝴蝶"}]});
  const state=await run("growth");
  assert(state.enabled&&!state.scheduledTraining);
  assert.equal((await run("trainNext")).preview.samples.length,12);
  await run("discard");
  await assert.rejects(run("learningPolicy",{enabled:true,threshold:6}));
  start({autoTrain:true});
  assert.equal((await run("growth")).scheduledTraining,true);
  await approve("learningPolicy",{enabled:true,threshold:6});
  await send("configure",{...full,includePreferences:false});
  assert.equal((await run("growth")).available,0);
  assert.equal((await run("tick")).idle,true);
});
