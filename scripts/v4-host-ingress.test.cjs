"use strict";
// Measure from host IPC ingress, including creation of the service and the engine.
// All OS, model, user profile, document and UI dependencies stay in memory.
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const {EventEmitter}=require("node:events");
const {randomUUID}=require("node:crypto");

function load(name,modules){
  const file=require.resolve("../electron/"+name+".cjs");
  const target={exports:{}};
  new Function("module","require","__dirname",fs.readFileSync(file,"utf8"))(target,id=>{
    const key=path.isAbsolute(id)?path.basename(id):id;
    assert.ok(Object.hasOwn(modules,key),"unexpected dependency "+key);
    return modules[key];
  },path.dirname(file));
  return target.exports;
}

const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");
function fixture(t,stall){
  let tick=9000,started=0;
  t.mock.method(performance,"now",()=>tick);
  const agent=createServiceAgent();
  const ipc=new Map();
  const entry="file:///fixture/index.html",root=path.resolve("synthetic-root");
  const wc=Object.assign(new EventEmitter(),{getURL:()=>entry,isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{webContents:wc,isDestroyed:()=>false,
    isVisible:()=>true,isMinimized:()=>false,isFocused:()=>true});
  const desktop=load("companion",{
    "node:crypto":require("node:crypto"),"node:path":path,
    "node:fs":{existsSync:()=>false,realpathSync:{native:file=>file},lstatSync(file){
      if(file===root||root.startsWith(file+path.sep))return {isDirectory:()=>true,isSymbolicLink:()=>false};
      throw Object.assign(Error("not present"),{code:"ENOENT"});
    }},
    "./projectRead.cjs":{createReader:()=>({reset(){},async read(){started++;return {}}})},
    "./modelBridge.cjs":require("../electron/modelBridge.cjs"),
    "serviceAgent.cjs":{createServiceAgent:()=>{tick+=stall;return agent}},
    "feedbackCenter.cjs":{privateText:()=>false},
    "engine.cjs":{openEngine(){tick+=stall;return {
      async interactive(){started++;tick+=12;return {response:"done"}},close(){}}}}
  }).installCompanion({
    app:{isPackaged:false,getPath:()=>root},safeStorage:{isEncryptionAvailable:()=>false},
    ipcMain:{handle:(key,fn)=>ipc.set(key,fn)},dialog:{}
  });
  t.after(()=>{desktop.close();agent.reset()});
  desktop.bind(win,entry);
  const invoke=req=>ipc.get("dongbean:engine")({sender:wc,senderFrame:wc.mainFrame},req,"notice-v1");
  return {invoke,agent,started:()=>started};
}

test("T6、T7 原生宿主计算第一次调用服务和启动问答引擎的时间，后续请求只计本轮",async t=>{
  const {invoke,started}=fixture(t,510);
  const request={op:"ask",text:"synthetic",answerId:randomUUID()};
  const first=await invoke(request);
  assert.equal(first.response,"done");
  assert.equal(first.serviceTurn.elapsedMs,1032);
  assert.equal(first.serviceTurn.withinFirst,false);
  assert.equal(first.serviceTurn.withinFinish,true);
  const second=await invoke({...request,answerId:randomUUID()});
  assert.equal(second.serviceTurn.elapsedMs,12);
  assert.equal(second.serviceTurn.withinFirst,true);
  assert.equal(started(),2);
});

test("T6 首次规划包含装载服务的等待，消息参数不能覆盖宿主时钟",async t=>{
  const {invoke}=fixture(t,420);
  const request={op:"serviceAgent",action:"plan",text:"帮我安排学习"};
  const result=await invoke(request);
  assert.equal(result.serviceTurn.elapsedMs,420);
  assert.equal(result.serviceTurn.withinFirst,false);
  assert.equal(result.serviceTurn.withinFinish,true);
  const late=await invoke({...request,entered:500_000,at:Date.now()});
  assert.ok(!late.serviceTurn||late.serviceTurn.elapsedMs===0);
});

test("T7 已超过本机读取硬期限时不再调用文件宿主",async t=>{
  const {invoke,started}=fixture(t,7100);
  await invoke({op:"readFiles",sessionId:randomUUID(),names:["sample.txt"]}).catch(()=>{});
  assert.equal(started(),0);
});
