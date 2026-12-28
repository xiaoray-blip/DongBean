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
  assert.match(path.basename(real),/^dongbean-detail-[\w-]{6}$/);
  assert.equal(path.resolve(dir),real);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  assert.ok(fs.existsSync(entry),"Build the desktop renderer first");
  const dist=process.env.ELECTRON_OVERRIDE_DIST_PATH||path.join(root,"node_modules","electron","dist");
  const exe=path.join(dist,process.platform==="win32"?"electron.exe":process.platform==="darwin"?"Electron.app/Contents/MacOS/Electron":"electron");
  assert.ok(fs.existsSync(exe),"Install Electron before running the offline smoke test");
  const sandbox=checked(fs.mkdtempSync(path.join(tmp,"dongbean-detail-")));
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
  throw Error("Timed out at "+name+" (detail requests "+requests.length+")");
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
const requests=[],executions=[],approvals=[],exportsSaved=[];
let hideLegacy=false;
const holds=[];
function hold(action){
  let release;
  const wait=new Promise(resolve=>{release=resolve});
  const gate={action,wait,release,hit:false};
  holds.push(gate);
  return gate;
}
async function respond(action,value){
  const gate=holds.find(row=>!row.hit&&row.action===action);
  if(gate){gate.hit=true;await gate.wait}
  return value;
}
let clock=Date.now();
const data={examples:[],feedback:{enabled:true,habits:true,memory:true,includePreferences:false,
  ratings:{},signals:{},recent:[],usage:{}}};
async function setup(){
  session.defaultSession.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},
    (_,done)=>done({cancel:true}));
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
    if(req.op==="feedbackCenter"){
      const feedback=structuredClone(await center.handle(req));
      if(hideLegacy)
        for(const item of feedback.items??[])delete item.method;
      return respond(req.action,{ok:true,feedback});
    }
    if(req.op!=="serviceAgent")return state(req.op);
    if(req.action==="detail")requests.push(req);
    if(req.action==="execute")executions.push({kind:req.kind,rules:req.rules,baseline:req.baselineRules,
      baselineChoices:req.baselineChoices,choices:req.choices,quiet:req.quiet,explicit:req.explicit});
    if(req.action==="resources")return {ok:false};
    const result=await agent.handle(req,{id:randomUUID,sensitive:()=>false,blocked:()=>false,
      read:async op=>state(op),guard(){},feedback:async event=>center.handle(event)});
    if(req.action==="outcome"&&req.event==="export")exportsSaved.push({req,result});
    return respond(req.action,result);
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
const change=(selector,value)=>js((s,v)=>{
  const node=document.querySelector(s);
  node.value=v;node.dispatchEvent(new Event("change",{bubbles:true}));
},selector,value);
const enabled="[data-feedback-option=detailMemory]";
const apply="[data-feedback-apply]";
const width="[data-detail-width]";
const sample=[["reading-fixture.md","屏幕上的示例词语用于验证文稿阅读。\n正文无需写入偏好记录。","text/markdown"]];
const tables=[["base.csv","item,value\nb,2\na,3","text/csv"],["next.csv","item,value\nb,2\na,4","text/csv"]];
async function settings(){
  await click("[data-haven-settings]");
  await click(".hv-options button","学习与授权");
  await visible(enabled);
}
async function consent(value){
  await click(enabled);
  await click(apply);
  await until("consent applied",()=>js((s,v)=>!!document.querySelector(s)&&document.querySelector(s).checked===v&&
    !document.querySelector("[data-feedback-apply]"),enabled,value));
  assert.equal(!!data.feedback.detailMemory,value);
}
async function saveTable(beforeReceipt){
  const count=exportsSaved.length;
  const download=new Promise((resolve,reject)=>session.defaultSession.once("will-download",(event,item,web)=>{
    const url=item.getURL();
    if(web!==win.webContents||!url.startsWith("blob:")){event.preventDefault();return reject(Error("unexpected download"))}
    item.setSavePath(path.join(profile,randomUUID()+".csv"));
    item.once("done",(_,status)=>status==="completed"?resolve(url):reject(Error(status)));
  }));
  await click("[data-service-export]");
  const url=await download;
  if(beforeReceipt)await beforeReceipt();
  win.webContents.send("dongbean:local-download",url,"saved");
  await until("confirmed export",()=>exportsSaved.length===count+1);
  assert.ok(exportsSaved.at(-1).result.ok);
  return exportsSaved.at(-1).req;
}
async function legacyTables(){
  for(let day=0;day<2;day++){
    clock+=86400000;
    await home();await drop(tables);
    if(!await js(()=>document.querySelector("[data-service-changes]").checked))await click("[data-service-changes]");
    const req=await saveTable();
    assert.equal(req.method,"changes");
    assert.equal(req.snapshot,undefined);
    await click("[data-service-close]");
  }
  hideLegacy=true;
  await home();await drop(tables);
  await visible("[data-service-changes]:not(:checked)");
  await change("[data-detail-order]","name");
  hideLegacy=false;
  await js(()=>window.dispatchEvent(new Event("focus")));
  await visible("[data-service-changes]:checked");
  await visible("[data-service-preference]");
  assert.equal(await js(()=>document.querySelector("[data-detail-order]").value),"name");
  await click("[data-service-changes]");
  await js(()=>window.dispatchEvent(new Event("focus")));
  await visible("[data-service-changes]:not(:checked)");
  await click("[data-service-close]");
  await home();await drop(tables);
  await visible("[data-service-changes]:checked");
  await click("[data-service-close]");
}
async function pendingStudy(){
  const defaults=hold("suggestions"),run=hold("execute");
  const prior=requests.length;
  await drop(sample,width);
  await until("waiting for preferences",()=>defaults.hit);
  await change(width,"narrow");
  defaults.release();
  await until("waiting for result",()=>run.hit);
  const {baselineChoices,choices}=executions.at(-1);
  assert.equal(baselineChoices.width,"standard");
  assert.equal(choices.width,"narrow");
  await click("[data-detail-hints]");
  run.release();
  await visible("[data-agent-outline]");
  await until("reconciled in-flight change",()=>requests.slice(prior).some(r=>r.event==="change"&&r.choices.hints==="hidden"));
  await visible('[data-study-width="narrow"][data-study-side="false"]');
  await click("[data-detail-undo]");
  await visible('[data-study-side="true"]');
  await click("[data-service-close]");
}
async function refreshDuringTask(){
  const gate=hold("suggestions"),before=requests.length;
  await drop(sample,width);
  await until("suspended projection",()=>gate.hit);
  await js(()=>window.dispatchEvent(new Event("dongbean:detail-permission")));
  gate.release();
  await visible("[data-agent-outline]");
  assert.ok(executions.at(-1).quiet);
  await visible('[data-study-width="standard"]');
  await change(width,"wide");
  assert.ok(!await js(()=>document.querySelector("[data-detail-keep]")!==null));
  await click("[data-service-close]");
  assert.equal(requests.length,before);
}
async function importedTool(){
  const card={v:2,recipe:"list",name:"清单",params:[],numbered:true,rules:["trim","number"]};
  const counts=()=>data.feedback.details.rows["detail:create:number"]?.changes??0;
  const before=counts();
  await drop([["fixture.dbtool.json",JSON.stringify(card),"application/json"]],"[data-agent-rule=number][aria-pressed=true]");
  await edit("[data-service-input]","b\na");
  await click("[data-service-run]");
  await visible("[data-service-result]");
  assert.deepEqual(executions.at(-1).baseline,card.rules);
  assert.deepEqual(executions.at(-1).rules,card.rules);
  assert.equal(counts(),before);
  await click("[data-agent-rule=compact]");
  await click("[data-service-run]");
  await visible("[data-service-result]");
  assert.deepEqual(executions.at(-1).baseline,card.rules);
  assert.deepEqual(executions.at(-1).rules,["trim","compact","number"]);
  assert.equal(data.feedback.details.rows["detail:create:compact"].changes,1);
  await click("[data-service-close]");
  await click("[data-guard-draft][open] [data-discard]");
}
async function narrow(){
  win.setContentSize(375,695);
  await until("compact viewport",()=>js(()=>window.innerWidth<400));
  assert.ok(await js(()=>[...document.querySelectorAll(".sd-wrap,.sd-study,.sd-layout")].every(n=>
    n.scrollWidth<=n.clientWidth+1)),"Compact layout overflows");
  win.setContentSize(1080,780);
}
async function checkSample(){
  await js(()=>window.dispatchEvent(new CustomEvent("dongbean:serve",{detail:{kind:"compare"}})));
  await click("[data-agent-example]");
  await visible("[data-service-result]");
  await change("[data-detail-order]","name");
  await click("[data-service-changes]");
  assert.ok(await js(()=>!document.querySelector("[data-service-reset],[data-detail-keep]")));
  await click("[data-inspect-inputs]");
  for(const [index,file] of tables.entries())await edit("[data-service-sheet='"+index+"']",file[1]);
  await click("[data-service-run]");
  await visible("[data-service-result]");
  assert.ok(await js(()=>!document.querySelector("[data-detail-undo],[data-detail-keep]")));
  await change("[data-detail-order]","name");
  await until("current receipt",()=>js(()=>!!document.querySelector("[data-detail-keep]")));
  await js(()=>window.dispatchEvent(new Event("dongbean:detail-permission")));
  await until("previous receipt withdrawn",()=>js(()=>!document.querySelector("[data-detail-keep]")));
  await click("[data-inspect-inputs]");
  const count=executions.length;
  await click("[data-service-run]");
  await until("replacement receipt",()=>executions.length>count);
  await visible("[data-service-result]");
  await change("[data-detail-order]","difference");
  await visible("[data-detail-keep]");
  await click("[data-service-close]");
  await click("[data-guard-draft][open] [data-discard]");
}
async function run(){
  await setup();
  await drop(sample);
  await change(width,"narrow");
  await click("[data-detail-hints]");
  await click("[data-service-close]");
  await settings();
  assert.equal(requests.length,0);
  assert.ok(!await js(s=>document.querySelector(s).checked,enabled));
  await click(enabled);
  assert.equal(approvals.length,0);
  await click("[data-feedback-center] button","取消修改");
  assert.equal(approvals.length,0);
  await consent(true);
  assert.deepEqual(approvals,["feedbackConsent"]);
  await home();
  await drop(sample);
  await change(width,"wide");
  await visible('[data-study-width="wide"]');
  await narrow();
  await click("[data-detail-keep]");
  await visible("[data-detail-notice]","已保留");
  assert.deepEqual(requests.find(r=>r.event==="keep").choices,{width:"wide"});
  await click("[data-detail-hints]");
  await visible('[data-study-side="false"]');
  await click("[data-detail-undo]");
  await visible('[data-study-side="true"]');
  await until("undo side only",()=>requests.some(r=>r.event==="undo"));
  assert.deepEqual(requests.find(r=>r.event==="undo").choices,{hints:"shown"});
  await click("[data-service-close]");
  clock+=86400000;
  await drop(sample);
  await visible('[data-study-width="wide"][data-study-side="true"]');
  await click("[data-service-close]");
  await refreshDuringTask();
  await pendingStudy();
  await drop(tables);
  await change("[data-detail-order]","difference");
  await narrow();
  await until("sort applied",()=>js(()=>document.querySelector(".sd-table tbody td")?.textContent==="a"));
  await click("[data-service-changes]");
  await click("[data-detail-keep]");
  await visible("[data-detail-notice]","已保留");
  assert.deepEqual(requests.filter(r=>r.event==="keep").at(-1).choices,{view:"changes"});
  const saved=await saveTable(()=>change("[data-detail-order]","name"));
  assert.deepEqual(saved.snapshot,{view:"changes",order:"difference"});
  await click("[data-service-close]");
  await js(()=>window.dispatchEvent(new CustomEvent("dongbean:serve",{detail:{kind:"create"}})));
  await visible("[data-agent-rule=sort]");
  await edit("[data-service-input]","b\na\nb");
  await click("[data-agent-rule=sort]");
  await click("[data-service-run]");
  await visible("[data-service-result]");
  assert.deepEqual(executions.at(-1).baseline,["trim","unique"]);
  assert.deepEqual(executions.at(-1).rules,["trim","unique","sort"]);
  await click("[data-agent-rule=number]");
  assert.ok(await js(()=>!document.querySelector("[data-service-export],[data-agent-keep]")));
  await click("[data-detail-rules] summary");
  await click("[data-detail-restore-rules]");
  const undone=()=>requests.filter(r=>r.kind==="create"&&r.event==="undo").length;
  await until("undo verified steps",()=>undone()===1);
  await click("[data-agent-rule=sort]");
  await click("[data-service-run]");
  await visible("[data-service-result]");
  await click("[data-agent-rule=sort]");
  await until("direct rollback",()=>undone()===2);
  await click("[data-agent-rule=sort]");
  await click("[data-agent-rule=sort]");
  assert.equal(undone(),2);
  await click("[data-service-close]");
  await click("[data-guard-draft][open] [data-discard]");
  await importedTool();
  await checkSample();
  await settings();
  await click("[data-detail-history] summary");
  await visible("[data-detail-row=width] [data-detail-observation]");
  await click("[data-detail-forget=width]");
  await until("forget one item",()=>js(()=>!document.querySelector("[data-detail-row=width]")));
  await consent(false);
  const count=requests.length;
  await home();
  await drop(sample);
  await visible('[data-study-width="standard"]');
  await change(width,"narrow");
  await click("[data-service-close]");
  await settings();
  assert.equal(requests.length,count);
  assert.ok(!requests.some(r=>r.event==="active"),"Synthetic events must not simulate foreground use");
  for(const event of requests){
    assert.ok(Object.keys(event).every(k=>["op","action","kind","session","event","choices","rules"].includes(k)));
    assert.ok(!/reading-fixture|正文|示例词语|base\.csv/.test(JSON.stringify(event)));
  }
  await legacyTables();
  assert.equal(requests.length,count);
  // Keep a specific view opposite to the older export method, then give an
  // explicit goal that should win over both projections for one task only.
  await settings();await consent(true);
  await home();await drop(tables);
  await visible("[data-service-changes]:checked");
  await click("[data-service-changes]");
  await click("[data-detail-keep]");
  await visible("[data-detail-notice]","已保留");
  await click("[data-service-close]");
  await home();await drop(tables);
  await visible("[data-service-changes]:not(:checked)");
  await click("[data-service-close]");
  await click("[data-haven-guide]");
  await edit("[data-bean-input]","对比表格只看差异");
  await click("[data-bean-send]");
  for(const [index,file] of tables.entries())await edit("[data-service-sheet='"+index+"']",file[1]);
  await click("[data-service-run]");
  await visible("[data-service-changes]:checked");
  assert.deepEqual(executions.at(-1).explicit,["view"]);
  assert.equal(executions.at(-1).choices.view,"changes");
  console.log("PASS consent, in-flight layout, direct rollback, export snapshots, old methods and cross-day reuse");
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e.message);app.exit(1)});
