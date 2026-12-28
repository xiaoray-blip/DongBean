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
  assert.match(path.basename(real),/^dongbean-adaptive-[\w-]{6}$/);
  assert.equal(path.resolve(dir),real);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  assert.ok(fs.existsSync(entry),"Build the desktop renderer first");
  const dist=process.env.ELECTRON_OVERRIDE_DIST_PATH||path.join(root,"node_modules","electron","dist");
  const exe=path.join(dist,process.platform==="win32"?"electron.exe":process.platform==="darwin"?"Electron.app/Contents/MacOS/Electron":"electron");
  assert.ok(fs.existsSync(exe),"Install Electron before running the offline smoke test");
  const sandbox=checked(fs.mkdtempSync(path.join(tmp,"dongbean-adaptive-")));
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
  throw Error("Timed out at "+name+" (composition requests "+requests.length+")");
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
const requests=[],cancelled=new Set(),pending=new Map();
let hold=false;
async function stopped(index){
  const id=requests[index]?.operationId;
  assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i);
  await until("host cancellation "+index,()=>cancelled.has(id));
}
async function run(){
  session.defaultSession.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},
    (_,done)=>done({cancel:true}));
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
  ipcMain.handle("playmate:get-server-config",()=>null);
  ipcMain.handle("playmate:get-local-server",()=>null);
  ipcMain.handle("playmate:learning",()=>null);
  ipcMain.handle("playmate:set-web-proxy",()=>({ok:true}));
  const interview=turn=>({sessionId:"test",turn,ready:false,canUndo:false,question:{text:"目标",choices:[]},draft:{flows:[],reasons:[]},links:[]});
  const state=op=>op==="needStart"?interview(0):op==="needAnswer"?interview(1):
    op==="needContext"?{suggestions:[],trials:[],opportunities:[]}:op==="cycleStatus"?{retained:[]}:op==="status"?{boards:[],plans:[]}:op==="humanStatus"?{methods:[]}:
    op==="spaceRead"?{}:op==="continuity"?{persistence:true,missions:[]}:op==="recovery36"?{safeStart:false}:op==="feedbackCenter"?{feedback:{items:[],enabled:false}}:null;
  const agent=require(path.join(root,"release/engine/serviceAgent.cjs")).createServiceAgent();
  ipcMain.handle("dongbean:engine",async(_,req)=>{
    if(req.op!=="serviceAgent")return state(req.op);
    if(req.action==="composeBoard")requests.push(req);
    const result=await agent.handle(req,{id:randomUUID,sensitive:()=>false,blocked:()=>false,
      read:async op=>state(op),guard(){},feedback:async()=>({enabled:false,items:[]})});
    if(req.action==="cancelBoard"){
      if(result.cancelled)cancelled.add(req.operationId);
      pending.get(req.operationId)?.();
      pending.delete(req.operationId);
    }
    // Hold a reply until its own cancellation reaches the host. A renderer
    // that sends cancellation through the same queue will time out.
    if(req.action==="composeBoard"&&hold){
      hold=false;
      await new Promise(resolve=>pending.set(req.operationId,resolve));
    }
    // These two paths can legitimately need no assessment without a model.
    // Supply identifiable evidence to exercise each renderer hand-off.
    if(result.ok&&["plan","resources"].includes(req.action)){
      result.allocation={mode:"hybrid",source:"local",calls:1,budget:2,reused:false,reason:"fixture-"+req.action,
        steps:[{name:"step",mode:"tool",passed:1,total:2,ms:1,verified:true}]};
    }
    return result;
  });
  win=new BrowserWindow({show:false,width:1040,height:780,webPreferences:{
    offscreen:true,backgroundThrottling:false,sandbox:true,
    preload:path.join(root,"electron/preload.cjs"),contextIsolation:true,nodeIntegration:false
  }});
  win.webContents.setAudioMuted(true);
  await win.loadFile(entry);
  await js(()=>{localStorage.setItem("db.arrival.seen","1");localStorage.setItem("db.home.view","island")});
  await win.loadFile(entry);
  await click("[data-haven-guide]");
  await edit("[data-bean-input]","帮我建一座3D小屋");
  await click("[data-bean-send]");
  await visible('[data-world-preview][data-part-count="2"]');
  assert.equal(requests.length,1);
  assert.equal(requests[0].preset,"house");
  assert.ok(!JSON.stringify(requests[0]).includes("帮我"));
  await click(".wd-evidence summary");
  await visible('[data-allocation="tool"]',"能力未知");
  await click("[data-world-pattern] summary");
  await click("[data-world-repeat]");
  await visible('[data-world-preview][data-part-count="6"]');
  await click("[data-world-backstep]");
  await visible('[data-world-preview][data-part-count="2"]');
  await click("[data-world-repeat]");
  await click("[data-world-apply]");
  await visible("[data-world-validation]","已应用");
  await click("[data-world-close]");
  await stopped(0);
  await click("[data-haven-settings]");
  await click("[data-world-build]");
  await visible('[data-world-preview][data-part-count="6"]');
  await click("[data-world-undo]");
  await until("undone",()=>js(()=>!document.querySelector("[data-world-preview]")));
  win.setContentSize(380,640);
  await click("[data-world-compose] summary");
  await click("[data-world-shape=box]");
  await click("[data-world-custom]");
  await visible('[data-world-preview][data-part-count="3"]');
  assert.equal(requests.length,2);
  assert.equal(requests[1].preset,"custom");
  assert.deepEqual(requests[1].recipe.shapes,["cylinder","sphere","box"]);
  assert.ok(await js(()=>{const el=document.querySelector(".wd-studio main");return el.scrollWidth<=el.clientWidth+1}));
  await click("[data-world-cancel]");
  await stopped(1);
  hold=true;
  await click("[data-world-preset=tree]");
  await until("pending preview",()=>pending.size===1);
  await click("[data-world-stop]");
  await stopped(2);
  await until("stale preview ignored",()=>js(()=>!document.querySelector("[data-world-preview]")));
  await click("[data-world-preset=house]");
  await visible('[data-world-preview][data-part-count="2"]');
  await click("[data-world-preset=rocket]");
  await stopped(3);
  await visible('[data-world-preview][data-part-count="3"]');
  await click("[data-world-close]");
  await stopped(4);
  hold=true;
  await click("[data-haven-settings]");
  await click("[data-world-build]");
  await click("[data-world-preset=bridge]");
  await until("pending close",()=>pending.size===1);
  await click("[data-world-close]");
  await stopped(5);
  await click("[data-haven-settings]");
  await click("[data-haven-switch]");
  await visible("[data-haven][data-simple=true]");
  await click("[data-haven-settings]");
  await click("[data-world-build]");
  await click("[data-world-preset=house]");
  await click("[data-world-apply]");
  await visible(".wd-studio [role=status]","回到 3D 小岛");
  await click("[data-world-close]");
  await stopped(6);
  assert.equal(new Set(requests.map(r=>r.operationId)).size,requests.length);
  assert.equal(cancelled.size,requests.length);
  await visible("[data-haven][data-simple=true]");
  await click("[data-haven-guide]");
  await edit("[data-bean-input]","比较两张表格");
  await click("[data-bean-send]");
  await click("[data-module-overview]");
  await click("[data-decision=plan] summary");
  await visible("[data-decision=plan] [data-allocation]","fixture-plan");
  await click(".tr-modules button","返回");
  await click("[data-resource-more]");
  await click("[data-decision=resources] summary");
  await visible("[data-decision=resources] [data-allocation]","fixture-resources");
  await click("[data-return-desk]");
  assert.ok(await js(()=>!document.querySelector("[data-world-studio]")));
  console.log("Adaptive renderer OK: assignment receipts, assembly, apply, undo, fast and pending cancellation, compact and lightweight views.");
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1)});
