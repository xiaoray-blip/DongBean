"use strict";

// An isolated startup through electron/main.cjs, preload, companion and the
// compiled service. The native window remains hidden. Only its focus and
// visibility are simulated. Never approve dialogs or use an existing profile.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {fileURLToPath}=require("node:url");
const {randomUUID}=require("node:crypto");
const {spawnSync}=require("node:child_process");
const {setTimeout:delay}=require("node:timers/promises");
const root=path.resolve(__dirname,"..");
const tmp=fs.realpathSync.native(os.tmpdir());
function owned(dir){
  const real=fs.realpathSync.native(dir);
  assert.equal(path.resolve(dir),real);
  assert.equal(path.dirname(real),tmp);
  assert.match(path.basename(real),/^dongbean-main-[a-zA-Z0-9_-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}

if(!process.versions.electron){
  for(const name of ["dist/index.html","release/engine/serviceAgent.cjs","release/engine/engine.cjs"])
    assert.ok(fs.existsSync(path.join(root,name)),"Run npm run build:desktop first.");
  const dist=process.env.ELECTRON_OVERRIDE_DIST_PATH||path.join(root,"node_modules","electron","dist");
  const exe=path.join(dist,process.platform==="win32"?"electron.exe":process.platform==="darwin"?"Electron.app/Contents/MacOS/Electron":"electron");
  const profile=owned(fs.mkdtempSync(path.join(tmp,"dongbean-main-")));
  const env={...process.env};
  for(const key of Object.keys(env))
    if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_|PLAYMATE_)/i.test(key))delete env[key];
  env.ELECTRON_LOG_FILE=path.join(profile,"session.log");
  env.HF_HUB_OFFLINE=env.TRANSFORMERS_OFFLINE="1";
  try{
    const child=spawnSync(exe,[__filename,"--user-data-dir="+profile],{
      cwd:root,env,stdio:"inherit",windowsHide:true,timeout:55000
    });
    if(child.error)throw child.error;
    assert.equal(child.status,0);
    assert.equal(fs.readFileSync(path.join(profile,"verified.txt"),"utf8"),"passed");
  }finally{
    fs.rmSync(owned(profile),{recursive:true,maxRetries:8,retryDelay:120});
  }
  return;
}

const {app,dialog}=require("electron");
const profile=owned(app.commandLine.getSwitchValue("user-data-dir"));
const appData=path.join(profile,"data");
fs.mkdirSync(appData);
app.setPath("appData",appData);
app.setPath("userData",profile);
app.setPath("sessionData",profile);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.enableSandbox();
let phase="startup",finished=false;
function fail(){
  if(finished)return;
  finished=true;
  console.error("Desktop service check failed at",phase);
  app.exit(1);
}
setTimeout(fail,39000).unref();
process.on("uncaughtException",fail);
process.on("unhandledRejection",fail);
dialog.showErrorBox=fail;
dialog.showMessageBox=async()=>{fail();return {response:0}};
app.on("session-created",s=>{
  s.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(_,cb)=>cb({cancel:true}));
});

async function exercise(win,visible){
  const wc=win.webContents;
  phase="profile, entry and sandbox";
  assert.equal(path.resolve(app.getPath("userData")),profile);
  assert.equal(path.resolve(app.getPath("sessionData")),profile);
  assert.equal(path.resolve(fileURLToPath(wc.getURL())),path.join(root,"dist","index.html"));
  const prefs=wc.getLastWebPreferences();
  assert.ok(prefs.contextIsolation&&prefs.sandbox&&prefs.webSecurity&&!prefs.nodeIntegration);
  phase="renderer mount";
  for(let i=0;i<80;i++){
    if(await wc.executeJavaScript('!!document.querySelector("#root button,#root input,#root textarea")'))break;
    await delay(100);
  }
  assert.ok(!visible()&&await wc.executeJavaScript('!!document.querySelector("#root button,#root input,#root textarea")&&typeof window.dongBeanEngine?.dispatch==="function"&&typeof require==="undefined"&&typeof process==="undefined"'));
  const taskId=randomUUID();
  const call=(event,values={})=>{
    const req={op:"serviceAgent",action:"platform",taskId,event,...values};
    return wc.executeJavaScript("window.dongBeanEngine.dispatch("+JSON.stringify(req)+")");
  };
  phase="new task from the main frame";
  const first=await call("design",{goal:"逐行去重"});
  assert.equal(first.ok,true);
  const {version,fields,steps}=first.design;
  const args={version,inputs:{[fields[0].id]:"sample A\nsample B\nsample A"}};
  const run=()=>call("run",args);
  phase="foreground delivery";
  const result=await run();
  assert.equal(result.verified,true);
  assert.equal(result.outputs[steps.at(-1).id],"sample A\nsample B");
  assert.ok(result.cycle.runId);
  assert.equal(result.cycle.outcome,"unknown");
  phase="same revision reuse";
  const next=await run();
  assert.deepEqual(next.outputs,result.outputs);
  assert.equal(next.cycle.reused,steps.length);
  assert.notEqual(next.cycle.runId,result.cycle.runId);
  phase="old, current and spent receipts";
  const answer=runId=>call("satisfied",{version,runId});
  assert.equal((await answer(result.cycle.runId)).ok,false);
  assert.equal((await answer(next.cycle.runId)).cycle.outcome,"met");
  assert.equal((await answer(next.cycle.runId)).ok,false);
  phase="leave invalidates the old command";
  assert.equal((await call("leave")).ok,true);
  assert.equal((await run()).ok,false);
  phase="privacy transition";
  const changed=await call("design",{goal:"逐行去重"});
  assert.ok(changed.design&&changed.design.version!==version);
  assert.equal((await call("run",{...args,version:changed.design.version,private:true})).ok,false);
  assert.equal((await call("run",{...args,version:changed.design.version})).ok,false);
  assert.ok(!visible());
  fs.writeFileSync(path.join(profile,"verified.txt"),"passed",{flag:"wx"});
  console.log("PASS desktop main entry, sandbox, installed IPC, verified result reuse, one-time receipt and invalidation");
  finished=true;
  app.exit(0);
}

app.once("browser-window-created",(_,win)=>{
  const visible=win.isVisible.bind(win);
  win.show=win.showInactive=()=>{};
  win.isVisible=win.isFocused=()=>true;
  win.webContents.setAudioMuted(true);
  win.webContents.once("render-process-gone",fail);
  win.webContents.once("did-fail-load",fail);
  win.webContents.once("did-finish-load",()=>exercise(win,visible).catch(fail));
});
require("../electron/main.cjs");
