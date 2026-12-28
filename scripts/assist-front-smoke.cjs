"use strict";
// Run after build:desktop. Uses the actual preload, renderer and compiled
// service agent with a disposable profile. No apps, models or external sites.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {spawnSync}=require("node:child_process");
const {setTimeout:delay}=require("node:timers/promises");
const root=path.resolve(process.env.DONGBEAN_TEST_ROOT||path.join(__dirname,".."));
const entry=path.join(root,"dist/index.html");
const tmp=fs.realpathSync.native(os.tmpdir());
function checked(dir){
  const real=fs.realpathSync.native(dir);
  assert.equal(path.dirname(real),tmp);
  assert.match(path.basename(real),/^dongbean-assist-[\w-]{6}$/);
  assert.equal(path.resolve(dir),real);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  assert.ok(fs.existsSync(entry),"Build the desktop renderer first");
  const dist=process.env.ELECTRON_OVERRIDE_DIST_PATH||path.join(root,"node_modules","electron","dist");
  const exe=path.join(dist,process.platform==="win32"?"electron.exe":process.platform==="darwin"?"Electron.app/Contents/MacOS/Electron":"electron");
  assert.ok(fs.existsSync(exe),"Install Electron before running the offline smoke test");
  const sandbox=checked(fs.mkdtempSync(path.join(tmp,"dongbean-assist-")));
  const env={...process.env};
  for(const name of Object.keys(env))if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_)/.test(name))delete env[name];
  env.DONGBEAN_TEST_ROOT=root;
  try{
    const result=spawnSync(exe,[__filename,sandbox],{env,stdio:"inherit",windowsHide:true,timeout:75000});
    if(result.error)throw result.error;
    assert.equal(result.status,0);
  }finally{
    fs.rmSync(checked(sandbox),{recursive:true,maxRetries:8,retryDelay:120});
  }
  return;
}

const {app,ipcMain,BrowserWindow,session}=require("electron");
const profile=checked(process.argv[2]);
app.setPath("userData",profile);
app.setPath("sessionData",profile);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.enableSandbox();

let win;
const js=(fn,...args)=>win.webContents.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")");

async function until(name,probe){
  for(let i=0;i<175;i++){
    if(await probe())return;
    await delay(60);
  }
  const panels=await js(()=>Array.from(document.querySelectorAll("[data-service-assist]")).map(item=>item.innerText.slice(0,90)));
  throw Error("Timed out at "+name+" ("+requests.slice(-6).map(req=>req.kind+"."+req.event).join(", ")+") "+panels.join(" "));
}
const visible=(selector,text="")=>until(selector,()=>js((s,t)=>[...document.querySelectorAll(s)]
  .some(el=>el.getClientRects().length&&!el.matches(":disabled")&&el.textContent.includes(t)),selector,text));
async function click(selector,text=""){
  await visible(selector,text);
  await js((s,t)=>[...document.querySelectorAll(s)].find(n=>n.getClientRects().length&&!n.matches(":disabled")&&n.textContent.includes(t)).click(),selector,text);
}
async function edit(selector,value){
  await visible(selector);
  await js((s,v)=>{
    const el=document.querySelector(s);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,v);
    el.dispatchEvent(new Event("input",{bubbles:true}));
  },selector,value);
}
const requests=[],approvals=[],executions=[],outcomes=[];
let keys,denyControl=false,delayReading=true,releaseReading;
const clock=Date.now();
const data={examples:[],feedback:{enabled:true,habits:true,memory:true,includePreferences:false,
  ratings:{},signals:{},recent:[],usage:{}}};
// Optional deterministic UI fixture for testing the renderer independently
// of a service build. By default the real service owns decisions and receipts.
const simulated=process.env.ASSIST_UI_FIXTURE==="yes";
const tickets=new Map();
let paused=false;
function assistFixture({event,kind,topic,assistId,offerId,index=0}){
  if(event==="pause")paused=true;
  if(event==="resume")paused=false;
  const reply={ok:true,kind,mode:"silent",reason:"fixture",paused,persistent:false,assistId};
  if(paused)return reply;
  if(event==="apply")return tickets.get(offerId);
  if(!["ask","start","blocked"].includes(event))return reply;
  const action=topic||{compare:"review",study:"practice",create:"list",media:"clip"}[kind];
  const offer={id:randomUUID(),action,title:"下一步",detail:"先预览，再决定。",label:"试一下",verified:true,index};
  if(action==="list")offer.rules=["trim","compact","unique"];
  const result={...reply,mode:"guide",assistId:assistId||randomUUID(),offer};
  tickets.set(offer.id,result);
  return result;
}
async function setup(){
  session.defaultSession.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(_,done)=>done({cancel:true}));
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
  ipcMain.handle("dongbean:work-leave",()=>true);
  ipcMain.handle("playmate:get-server-config",()=>null);
  ipcMain.handle("playmate:get-local-server",()=>null);
  ipcMain.handle("playmate:learning",()=>null);
  ipcMain.handle("playmate:set-web-proxy",()=>({ok:true}));
  const interview=turn=>({sessionId:"test",turn,ready:false,canUndo:false,question:{text:"目标",choices:[]},draft:{flows:[],reasons:[]},links:[]});
  const state=op=>op==="needStart"?interview(0):op==="needAnswer"?interview(1):
    op==="needContext"?{suggestions:[],trials:[],opportunities:[]}:op==="cycleStatus"?{retained:[]}:op==="status"?{boards:[],plans:[]}:op==="humanStatus"?{methods:[]}:
    op==="spaceRead"?{}:op==="continuity"?{persistence:true,missions:[]}:op==="recovery36"?{safeStart:false}:op==="feedbackCenter"?{feedback:{items:[],enabled:false}}:null;
  const agent=require(path.join(root,"release/engine/serviceAgent.cjs")).createServiceAgent();
  const center=require(path.join(root,"electron/feedbackCenter.cjs")).create({
    data,persistence:true,now:()=>clock,context:()=>({learningAllowed:true,needsAllowed:true}),
    approve:async kind=>{approvals.push(kind)},save(){}
  });
  ipcMain.handle("dongbean:engine",async(_,req)=>{
    if(req.op==="feedbackCenter")return {ok:true,feedback:await center.handle(req)};
    if(req.op!=="serviceAgent")return state(req.op);
    if(req.action==="assist"){
      requests.push(req);
      if(denyControl&&req.event==="forget")return {ok:false};
      if(simulated)return assistFixture(req);
    }
    if(req.action==="resources")return {ok:false};
    if(delayReading&&req.action==="execute"&&req.kind==="study"){
      delayReading=false;
      await new Promise(resolve=>{releaseReading=resolve});
    }
    if(req.action==="execute")executions.push({kind:req.kind,assist:req.assist,used:!!req.appliedOfferId});
    const result=await agent.handle(req,{id:randomUUID,sensitive:()=>false,blocked:()=>false,
      read:async op=>state(op),guard(){},feedback:async event=>center.handle(event)});
    if(req.action==="execute"&&req.kind==="study")keys=result.result.cards.map(card=>card.key);
    if(req.action==="outcome")outcomes.push(req);
    if(simulated&&req.action==="execute"&&req.assist)return {...result,assistId:randomUUID()};
    return result;
  });
  win=new BrowserWindow({show:false,width:1080,height:780,webPreferences:{
    offscreen:true,backgroundThrottling:false,sandbox:true,
    preload:path.join(root,"electron/preload.cjs"),contextIsolation:true,nodeIntegration:false
  }});
  win.webContents.setAudioMuted(true);
  await win.loadFile(entry);
  await js(()=>{localStorage.setItem("db.arrival.seen","1");localStorage.setItem("db.home.view","simple")});
  await home();
}
async function home(){await win.loadFile(entry);await visible("[data-haven-settings]")}
async function drop(files,ready="[data-agent-route]"){
  await visible("[data-haven]");
  await js(list=>{
    const dt=new DataTransfer();
    for(const [name,text,type] of list)dt.items.add(new File([text],name,{type}));
    document.querySelector("[data-haven]").dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));
  },files);
  await visible(ready);
}
const ask=async (topic="")=>{
  await click("[data-bean-help]");
  const offset=requests.length;
  await click(topic?"[data-assist-topic="+topic+"]":"[data-assist-ask]");
  if(topic!=="resources"){
    await until("manual request",()=>requests.slice(offset).some(r=>r.event==="ask"||r.event==="start"));
    await visible("[data-assist-action]");
    await until("manual assistance receives focus",()=>js(()=>document.activeElement?.matches("[data-service-assist]")));
  }
};
async function saveFile(label){
  const count=outcomes.length;
  const download=new Promise((resolve,reject)=>session.defaultSession.once("will-download",(event,item,web)=>{
    const url=item.getURL();
    if(web!==win.webContents||!url.startsWith("blob:")){event.preventDefault();return reject(Error("unexpected download"))}
    item.setSavePath(path.join(profile,randomUUID()+".txt"));
    item.once("done",(_,status)=>status==="completed"?resolve(url):reject(Error(status)));
  }));
  await click("[data-service-export]",label);
  win.webContents.send("dongbean:local-download",await download,"saved");
  await until("file saved",()=>outcomes.slice(count).some(req=>req.event==="export"));
  return outcomes.slice(count).find(req=>req.event==="export");
}
async function run(){
  await setup();
  await drop([["note.md","月球围绕地球公转。\n地球绕太阳公转。\n水可以结成冰。","text/markdown"]],"[data-service-notes]");
  await until("study checks pending",()=>!!releaseReading);
  await js(()=>document.querySelector("[data-service-notes]").focus());
  releaseReading();
  await visible("[data-agent-route]");
  assert.ok(await js(()=>document.activeElement?.matches("[data-service-notes]")));
  await ask();
  assert.equal(requests.some(req=>req.kind==="study"&&req.event==="inspect"),false);
  const study=await js(()=>document.querySelector("[data-assist-action]").dataset.assistAction);
  assert.ok(["practice","excerpt"].includes(study));
  await click("[data-assist-action]");
  await visible("[data-assist-undo]");
  if(study==="practice")await visible("[data-service-quiz]");
  await click("[data-assist-undo]");
  await until("reading restored",()=>js(()=>!document.querySelector("[data-service-quiz]")));
  await ask("resources");
  await visible("[data-resource-shelf]");
  await click("[data-return-desk]");
  await click("[data-agent-practice]");
  assert.ok(keys?.[0]&&keys[1]);
  await edit("[data-service-answer]",keys[0]);
  await click("[data-service-check]");
  await visible("[data-service-quiz]","答对了");
  await until("independent recall",()=>outcomes.some(req=>req.event==="solved")&&requests.some(req=>req.event==="answered"&&req.index===0));
  await click("[data-service-quiz] button","下一题");
  await edit("[data-service-answer]","不匹配的答案");
  await click("[data-service-check]");
  await until("miss",()=>requests.some(r=>r.event==="blocked"&&r.index===1));
  if(!simulated){
    await visible("[data-assist-action=practice]");
    await edit("[data-service-answer]","再尝试一次");
    await click("[data-service-check]");
    await visible("[data-assist-action=excerpt]");
    assert.deepEqual(requests.filter(r=>r.kind==="study"&&r.event==="blocked").map(r=>r.index),[1,1]);
  }
  await ask();
  assert.equal(requests.filter(r=>r.event==="ask").at(-1).index,1);
  await click("[data-assist-action]");
  await visible("[data-assist-scaffold]");
  await edit("[data-service-answer]",keys[1]);
  await click("[data-service-check]");
  await visible("[data-service-quiz]","答对了");
  await until("answered",()=>requests.some(r=>r.event==="answered"&&r.index===1));
  assert.equal(outcomes.filter(r=>r.event==="solved").length,1);
  assert.equal(await js(()=>!!document.querySelector("[data-service-assist]")),false);
  await click("[data-service-close]");
  await drop([["left.csv","item,value\nb,2\na,3","text/csv"],["right.csv","item,value\na,4","text/csv"]]);
  win.setSize(432,710);
  await js(()=>{document.querySelector("[data-service-desk]").dataset.sdLarge="true"});
  await ask();
  await click("[data-assist-action]");
  await visible(".sd-table [data-assist-target=true]");
  assert.ok(await js(()=>{
    const row=document.querySelector(".sd-table [data-assist-target=true]");
    const panel=document.querySelector("[data-service-assist]");
    return panel?.innerText.includes(row.querySelector("[data-status]").textContent)&&panel.scrollWidth<=panel.clientWidth+1;
  }));
  await click("[data-assist-undo]");
  await ask();
  await click("[data-assist-quiet]");
  await click("[data-bean-help]");
  await click(".db-ask-task summary");
  await click("[data-assist-toggle=resume]");
  denyControl=true;
  await click(".db-ask-task details button","忘记这类帮助记录");
  await click("[data-assist-forget]");
  await visible(".db-ask-task [role=status]","未确认");
  denyControl=false;
  await visible("[data-assist-ask]");
  await click("[data-bean-hide]");
  win.setSize(1080,780);
  await click("[data-service-close]");
  await js(()=>window.dispatchEvent(new CustomEvent("dongbean:serve",{detail:{kind:"create"}})));
  const original="green    leaf\ngreen leaf\nblue    sky\nblue sky";
  await edit("[data-service-input]",original);
  await click("[data-service-run]");
  await visible("[data-service-result]");
  await ask();
  await click("[data-assist-action=list]");
  await visible("[data-assist-preview]");
  await js(()=>window.dispatchEvent(new Event("dongbean:assist-permission")));
  await visible("[data-service-result]");
  await click("[data-service-run]");
  await visible("[data-service-result]");
  await ask();
  await click("[data-assist-action=list]");
  await click("[data-assist-undo]");
  assert.equal(await js(()=>document.querySelector("[data-service-input]").value),original);
  await ask();
  await click("[data-assist-action=list]");
  await visible("[data-assist-undo]");
  await click("[data-service-run]");
  await visible("[data-service-result]");
  assert.equal(executions.at(-1).used,true);
  assert.equal((await saveFile("导出结果")).artifact,undefined);
  const tool=await saveFile("保存工具");
  assert.equal(tool.method,"list");assert.equal(tool.artifact,"tool");
  await click("[data-service-close]");
  win.setSize(432,710);
  await js(()=>window.dispatchEvent(new CustomEvent("dongbean:serve",{detail:{kind:"media"}})));
  await visible("[data-media-edit]");
  await ask("subtitle");
  assert.ok(await js(()=>{
    const panel=document.querySelector("[data-service-assist]");
    const button=panel.querySelector(".sd-primary");
    return getComputedStyle(panel).color==="rgb(22, 63, 60)"&&getComputedStyle(button).backgroundColor==="rgb(18, 97, 92)"&&panel.scrollWidth<=panel.clientWidth+1;
  }));
  await click("[data-service-close]");
  win.setSize(1080,780);
  await js(()=>window.dispatchEvent(new CustomEvent("dongbean:serve",{detail:{kind:"media",goal:"我想学视频剪辑"}})));
  await visible("[data-lesson-stage=select]");
  const before=requests.filter(r=>r.event==="start").length;
  await ask("resources");
  await visible("[data-resource-shelf]");
  await click("[data-return-desk]");
  assert.equal(requests.filter(r=>r.event==="start").length,before);
  for(const value of ["0","-1"]){
    const count=requests.length;
    await until("editable media",()=>js(()=>!!document.querySelector("[data-assist-anchor=media]")&&!document.querySelector("dialog[open]")));
    await js(()=>document.querySelector("[data-service-time='1']").focus());
    await edit("[data-service-time='1']",value);
    // The offscreen window itself never receives OS focus. Reproduce the
    // native focusout from finishing an edit on a real, visible window.
    await js(()=>{
      const end=document.querySelector("[data-service-time='1']");
      const start=document.querySelector("[data-service-time='0']");
      start.focus();
      if(!document.hasFocus())end.dispatchEvent(new FocusEvent("focusout",{bubbles:true,relatedTarget:start}));
    });
    await until("clip help",()=>requests.slice(count).some(r=>r.kind==="media"&&r.event==="blocked"));
    await visible("[data-assist-action=clip]");
  }
  const attempts=requests.filter(r=>r.kind==="media"&&r.event==="blocked");
  assert.equal(attempts.length,2);
  assert.equal(attempts[0].topic,"clip");assert.ok(attempts[1].assistId);
  await click("[data-assist-dismiss]");
  await edit("[data-service-time='1']","2");
  await ask("clip");
  await click("[data-assist-action=clip]");
  await visible("[data-service-notes]");
  await ask("subtitle");
  await click("[data-assist-action=subtitle]");
  await visible("label[data-assist-target=true]");
  await edit("[data-service-notes]","临时字幕");
  await visible("[data-assist-subtitle]","临时字幕");
  assert.ok(await js(()=>document.querySelector("video").paused));
  await visible("[data-lesson-stage=select]");
  await edit("[data-service-time='1']","1.5");
  await click("[data-service-run]");
  await visible("[data-lesson-stage=export]");
  await until("clip preview complete",()=>requests.some(r=>r.kind==="media"&&r.event==="complete"));
  const canRecord=await js(()=>!!document.querySelector("[data-service-record]"));
  if(canRecord){
    await click("[data-service-record]");
    await visible("[data-service-recording=true]");
    assert.equal(await js(()=>!!document.querySelector("[data-assist-anchor], [data-service-assist]")),false);
    await visible("[data-lesson-stage=done]");
  }
  for(const message of requests)assert.ok(Object.keys(message).every(k=>
    ["op","action","kind","event","assistId","offerId","index","topic"].includes(k)));
  assert.ok(executions.every(req=>req.assist===true));
  console.log("PASS "+(simulated?"UI fixture":"host")+" · focus, consecutive recall, local resources, narrow comparison, controls, reversible list, tool export, clip hints, subtitle lesson "+(canRecord?"done":"export (recording unavailable)"));
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e.message);app.exit(1)});
