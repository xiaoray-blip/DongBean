"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {openEngine}=require("../release/engine/engine.cjs");
const query="我之前习惯把看视频和做笔记安排在哪个时段？只答上午、下午或晚上。";

async function create(t){
  const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"db-preference-"));
  const vault={directory:fs.mkdtempSync(path.join(root,"vault-")),password:randomUUID()};
  let host,now=new Date(2026,4,13,12).valueOf(),allow=true;
  const requests=[];
  const load=()=>{
    host?.close();
    host=openEngine({vault,clock:()=>now,approveDesktop:async()=>allow,
      routeModel:async payload=>{requests.push(payload);return "provider"}});
    return host;
  };
  load();
  t.after(()=>{host.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5})});
  const call=(op,fields)=>host.dispatch({op,...fields});
  const send=(action,fields)=>host.feedbackCenter({action,...fields});
  const configure=(memory,includePreferences=false)=>send("configure",{enabled:true,habits:true,memory,includePreferences});
  const confirm=async(op,fields)=>call("confirm",{token:(await call(op,fields)).token});
  const next=(s,op,fields)=>call(op,{sessionId:s.sessionId,turn:s.turn,...fields});
  const plan=async(when="下午三点")=>{
    const a=await next(await call("needStart"),"needAnswer",{text:"周末"+when+"看视频，然后做笔记，窗口并排"});
    const stage=await next(await next(a,"needDraft"),"needApply");
    await call("confirm",{token:stage.token});
    now+=86400000;
  };
  await confirm("settings",{learn:true,needs:true,level:3});
  await configure(false);
  return {call,send,configure,plan,confirm,load,requests,consent:v=>{allow=v},web:name=>host.webMemory(name)};
}
test("应用后实时生效，独立授权，不调用外部提供方，重启保留，撤回和改选立即生效",async t=>{
  const {call,send,plan,load,requests,configure,consent}=await create(t);
  const ask=()=>call("ask",{text:query,excerpt:"咚豆界面 · 工作台。"});
  await plan();await plan();
  assert.equal((await send("status")).ready,0);
  assert.equal((await ask()).response,"provider");
  consent(false);await assert.rejects(configure(true));
  assert.equal((await send("status")).memory,false);
  consent(true);await configure(true);
  const result=await ask();
  assert.equal(result.via,"preference");assert.equal(result.response,"下午");
  assert.equal(result.memoryUsed,true);
  assert.equal(requests.length,1);
  load();assert.equal((await ask()).response,"下午");
  await configure(false,true);
  assert.equal((await send("status")).ready,4);
  assert.equal((await ask()).response,"provider");
  await configure(true,true);await plan("上午九点");
  assert.equal((await ask()).response,"provider");
  await plan("上午九点");assert.equal((await ask()).response,"上午");
  await send("forget",{key:"time:media:home"});
  assert.equal((await ask()).response,"provider");
  assert.equal((await send("status")).ready,3);
});
test("私密、暂停、附件、网页和外部路由隔离，不能通过普通请求枚举偏好",async t=>{
  const {call,send,configure,plan,requests,web}=await create(t);
  await configure(true);await plan();await plan();
  const original=process.env.DONGBEAN_PYTHON;
  try{
    process.env.DONGBEAN_PYTHON="absent";
    const host=await create(t);
    await host.configure(true);await host.plan();await host.plan();
    await assert.rejects(host.call("ask",{text:query,private:true}),/Python/);
    assert.equal(host.requests.length,0);
  }finally{if(original===undefined)delete process.env.DONGBEAN_PYTHON;else process.env.DONGBEAN_PYTHON=original}
  await assert.rejects(call("webMemory",{engine:"needs"}));
  assert.equal(web("needs"),null);assert.equal(web("recommendations"),null);
  for(let i=0;i<3;i++)await send("rate",{engine:"recommendations",vote:"up",itemId:randomUUID(),theme:"music"});
  assert.match(web("recommendations").context,/音乐/);
  assert.doesNotMatch(web("recommendations").context,/视频|笔记/);
  for(const fields of [{text:query,surface:"webAssistant"},{text:query,excerpt:"附带的材料"},{text:"帮我规划视频任务"}]){
    assert.equal((await call("ask",fields)).response,"provider");
    assert.doesNotMatch(requests.at(-1).system,/过往偏好|视频|笔记|音乐|下午/);
  }
  await call("pauseWork");
  assert.equal(web("recommendations"),null);
  assert.equal((await call("ask",{text:query})).response,"provider");
  await send("clear");assert.equal((await send("status")).memory,false);
});
