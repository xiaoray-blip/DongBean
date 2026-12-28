"use strict";
// Manual offline desktop timing with a real local model. Always start in a
// clean synthetic home. Only this fixture simulates focus and warmup consent.
// Nothing from the current person's desktop, chats or preferences is imported.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {execFileSync,spawnSync}=require("node:child_process");
const {setTimeout:delay}=require("node:timers/promises");
const tmp=fs.realpathSync.native(os.tmpdir());
function checked(dir){
  const real=fs.realpathSync.native(dir);
  assert.equal(real,path.resolve(dir));
  assert.equal(path.dirname(real),tmp);
  assert.match(path.basename(real),/^db-clock-ui-[\w-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}

const {exact,open}=require("./qa-conversation-cases.cjs");
const flags=process.argv.slice(2);
const mode=flags.includes("--cold")?"cold":"prepared";
const quick=flags.includes("--short");
if(!process.versions.electron){
  const root=path.resolve(__dirname,"..");
  assert.ok(flags.every(key=>["--cold","--short","--show","--require-exact","--require-deadlines"].includes(key)));
  const model=process.env.DONGBEAN_MODEL,py=process.env.DONGBEAN_PYTHON;
  for(const v of [py,model])assert.ok(v&&path.isAbsolute(v)&&!/^[/\\]{2}/.test(v),"need absolute local Python and model paths");
  assert.ok(fs.statSync(py).isFile()&&fs.statSync(model).isDirectory());
  assert.ok(fs.statSync(path.join(model,"config.json")).isFile());
  const exe=path.join(process.env.ELECTRON_OVERRIDE_DIST_PATH||path.join(root,"node_modules/electron/dist"),
    process.platform==="win32"?"electron.exe":process.platform==="darwin"?"Electron.app/Contents/MacOS/Electron":"electron");
  const profile=checked(fs.mkdtempSync(path.join(tmp,"db-clock-ui-")));
  try{
    const host=path.join(profile,"electron");
    fs.mkdirSync(host);
    for(const file of fs.readdirSync(path.join(root,"electron"),{withFileTypes:true})){
      if(file.isFile()&&/^[\w-]+\.cjs$/.test(file.name))
        fs.copyFileSync(path.join(root,"electron",file.name),path.join(host,file.name));
    }
    const env={...process.env};
    for(const key of Object.keys(env))
      if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_TEST_CONTEXT|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_|PLAYMATE_|PYTHONPATH|PYTHONHOME|HF_TOKEN|WANDB_)/i.test(key))delete env[key];
    env.HOME=env.USERPROFILE=env.APPDATA=env.LOCALAPPDATA=profile;
    env.ELECTRON_LOG_FILE=path.join(profile,"session.log");
    env.HF_HOME=path.join(profile,"hf");
    env.HF_HUB_OFFLINE=env.TRANSFORMERS_OFFLINE=env.HF_HUB_DISABLE_TELEMETRY=env.WANDB_DISABLED="1";
    env.DONGBEAN_PYTHON=py;env.DONGBEAN_MODEL=model;
    const options={cwd:root,env,windowsHide:true,timeout:120000};
    execFileSync(process.execPath,[path.join(root,"scripts/compile-engine.cjs"),path.join(profile,"release/engine")],options);
    execFileSync(process.execPath,[path.join(root,"node_modules/vite/bin/vite.js"),"build","--outDir",
      path.join(profile,"dist"),"--logLevel","error"],{...options,env:{...env,VITE_DESKTOP:"1"}});
    const child=spawnSync(exe,[__filename,"--user-data-dir="+profile,...flags],
      {cwd:profile,env,stdio:"inherit",windowsHide:true,timeout:270000});
    if(child.error)throw child.error;
    assert.equal(child.status,0);
    const report=JSON.parse(fs.readFileSync(path.join(profile,"result.json"),"utf8"));
    for(const entry of report.surfaces){
      const {samples,...summary}=entry;
      if(flags.includes("--show"))for(const x of samples)console.log(JSON.stringify({surface:entry.surface,...x}));
      console.log(JSON.stringify({mode,...summary}));
    }
    if(flags.includes("--require-exact"))for(const row of report.surfaces)assert.equal(row.exact,row.exactCount);
    if(flags.includes("--require-deadlines"))for(const row of report.surfaces){
      assert.equal(row.t6,row.count);
      assert.equal(row.t7,row.count);
    }
  }finally{fs.rmSync(checked(profile),{recursive:true,maxRetries:10,retryDelay:120})}
  return;
}

const {app,BrowserWindow,dialog}=require("electron");
const profile=checked(app.commandLine.getSwitchValue("user-data-dir"));
const entry=pathToFileURL(path.join(profile,"dist/index.html")).href;
app.setPath("appData",profile);
app.setPath("userData",profile);
app.setPath("sessionData",profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.enableSandbox();
let phase="startup",finished=false,focused=true,main,decision;
let prompts=0;
function fail(error){
  if(finished)return;
  finished=true;
  console.error("Desktop timing failed at",phase,error?.code||"",error?.stack?.match(/verify-desktop-local\.cjs:\d+/g));
  app.exit(1);
}
setTimeout(fail,245000).unref();
process.on("uncaughtException",fail);
process.on("unhandledRejection",fail);
dialog.showErrorBox=fail;
dialog.showMessageBox=async(win,opts)=>{
  if(!decision||win!==main||opts.type!=="question"||opts.defaultId!==0||opts.cancelId!==0||
     opts.buttons?.length!==2||!opts.signal||!/(基础模型|base model)/i.test(opts.message)||
     !/(不联网|No network)/i.test(opts.detail)||!/(不带入对话|No messages)/i.test(opts.detail)){
    fail();return {response:0};
  }
  const answer=decision;
  decision=undefined;
  prompts++;
  answer.started.resolve(opts.signal);
  return {response:await answer.result.promise};
};
app.on("session-created",s=>{
  s.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(_,cb)=>cb({cancel:true}));
  s.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
});
function consent(){
  assert.equal(decision,undefined);
  const next=decision={started:Promise.withResolvers(),result:Promise.withResolvers()};
  return next;
}
async function until(check,ms=6500){
  const end=performance.now()+ms;
  do{
    const value=await check();
    if(value)return value;
    await delay(35);
  }while(performance.now()<end);
  assert.fail("deadline");
}
function page(win){
  const wc=win.webContents;
  const js=(fn,...args)=>wc.executeJavaScript("("+fn+")(..."+JSON.stringify(args)+")");
  const visible=selector=>js(s=>!!document.querySelector(s)?.getClientRects().length,selector);
  const click=selector=>until(()=>js(s=>{
    const el=document.querySelector(s);
    if(!el?.getClientRects().length||el.disabled)return false;
    el.click();return true;
  },selector));
  const state=()=>js(()=>document.querySelector("[data-base-warmup]")?.dataset.baseWarmup);
  const show=async()=>{
    await js(()=>{localStorage.setItem("db.arrival.seen","1");localStorage.setItem("db.home.view","simple")});
    await win.loadURL(entry);
    await click("[data-haven-guide]");
    await until(()=>visible("[data-bean-input]"));
  };
  const control=event=>js(e=>window.dongBeanEngine.dispatch({op:"serviceAgent",action:"prepareBase",event:e}),event);
  return {js,visible,click,state,show,control};
}

// Begin at the user action, in the same monotonic time domain as the DOM
// observer. Do not subtract waiting for discovery, FIFO admission or IPC.
async function ask(p,surface,text){
  const partner=surface==="partner";
  const [input,button,reply]=partner?
    [".p36-compose textarea",".p36 .p36-primary",".p36 [data-role=assistant]"]:
    ["[data-bean-input]","[data-bean-send]","[data-bean-reply]"];
  await p.js((field,q)=>{
    const el=document.querySelector(field);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,q);
    el.dispatchEvent(new Event("input",{bubbles:true}));
  },input,text);
  await until(()=>p.js(b=>document.querySelector(b)?.disabled===false,button));
  const value=await p.js((b,row)=>new Promise((resolve,reject)=>{
    const el=document.querySelector(b);
    if(!el?.getClientRects().length||el.disabled||document.querySelector(row))return reject(Error("unclean page"));
    const stop=()=>{clearTimeout(timer);watch.disconnect()};
    const watch=new MutationObserver(()=>{
      const issue=document.querySelector("[data-bean-error]");
      if(issue?.textContent||row==="[data-bean-reply]"&&!document.querySelector("[data-bean-input]")?.getClientRects().length){
        stop();resolve({notice:issue?.textContent?"question rejected":"different service"});return;
      }
      const item=document.querySelector(row);
      const answer=item?.firstChild?.textContent?.trim();
      if(answer&&item.getClientRects().length){
        const ms=performance.now()-start;
        stop();resolve({ms,answer});
      }
    });
    const timer=setTimeout(()=>{
      const state=document.querySelector("[data-cancel-answer]")?"still waiting":
        document.querySelector("[data-bean-date-choice]")?"date choice":"no full reply";
      stop();resolve({notice:state});
    },60000);
    watch.observe(document.body,{childList:true,subtree:true,characterData:true});
    const start=performance.now();
    el.click();
  }),button,reply);
  if(value.notice){console.error("Observation",value.notice);throw Error("no full reply")}
  return value;
}
async function measure(p,surface,readyMs){
  const samples=[];
  const group=surface==="partner"?".p36":".bean-hints";
  const reply=surface==="partner"?".p36 [data-role=assistant]":"[data-bean-reply]";
  const items=quick?[exact[0],exact[1],exact[7],[open[0]],[open[5]]]:[...exact,...open.map(q=>[q])];
  for(const [i,[q,keys]] of items.entries()){
    phase=surface+" question "+i;
    const {ms,answer}=await ask(p,surface,q);
    assert.ok(ms>=0&&!/<\/?(?:think|analysis)>/i.test(answer));
    const sample={i,kind:keys?"exact":"manual",ok:keys?.includes(answer.toLowerCase()),
      ms:Math.round(ms),t6:ms<=330,t7:ms<=1080,answer};
    samples.push(sample);
    if(flags.includes("--show"))console.log("Observed",surface,i,sample.ms);
    phase=surface+" clear "+i;
    await until(()=>p.js(g=>{
      const el=[...document.querySelectorAll(g+" button")].find(x=>x.textContent==="清空对话"&&!x.disabled&&x.getClientRects().length);
      if(!el)return false;
      el.click();return true;
    },group));
    await until(async()=>!await p.visible(reply));
  }
  const count=samples.length,sorted=samples.map(x=>x.ms).sort((a,b)=>a-b);
  return {surface,readyMs,count,first:samples[0].ms,p50:sorted[Math.ceil(count*.5)-1],p95:sorted[Math.ceil(count*.95)-1],max:sorted.at(-1),
    exact:samples.filter(x=>x.ok).length,exactCount:samples.filter(x=>x.kind==="exact").length,
    t6:samples.filter(x=>x.t6).length,t7:samples.filter(x=>x.t7).length,samples};
}

async function exercise(win,visible){
  const p=page(win),warm="[data-base-warmup] button";
  phase="trusted desktop";
  const prefs=win.webContents.getLastWebPreferences();
  assert.ok(!visible()&&prefs.contextIsolation&&prefs.sandbox&&prefs.webSecurity&&!prefs.nodeIntegration);
  assert.equal(win.webContents.getURL(),entry);
  assert.ok(await p.js(()=>typeof window.dongBeanEngine?.dispatch==="function"&&typeof require==="undefined"));
  const surfaces=[];
  for(const key of ["home","partner"]){
    phase=key+" initial navigation";
    await p.show();
    await until(async()=>await p.state()==="idle");
    if(key==="partner"){
      await p.click("[data-bean-hide]");
      await p.click("[data-haven-settings]");
      await until(()=>p.js(()=>{
        const el=[...document.querySelectorAll("[data-haven-sheet] button")].find(n=>n.textContent.includes("全部能力"));
        if(!el?.getClientRects().length)return false;
        el.click();return true;
      }));
      await p.click('[data-open-tool="partner"]');
      await until(()=>p.visible(".p36 "+warm));
    }
    let readyMs=0;
    if(mode==="prepared"){
      phase=key+" prepare";
      const one=consent();
      await p.click(key==="partner"?".p36 "+warm:warm);
      await one.started.promise;
      const t=performance.now();
      one.result.resolve(1);
      await until(async()=>await p.state()==="ready",40000);
      readyMs=Math.round(performance.now()-t);
    }
    surfaces.push(await measure(p,key,readyMs));
    assert.ok(!visible()&&!decision);
  }
  assert.equal(prompts,mode==="prepared"?2:0);
  fs.writeFileSync(path.join(profile,"result.json"),JSON.stringify({surfaces}),{flag:"wx"});
  finished=true;
  app.exit(0);
}

app.once("browser-window-created",(_,win)=>{
  main=win;
  const visible=win.isVisible.bind(win);
  win.show=win.showInactive=win.focus=()=>{};
  win.isVisible=()=>true;
  win.isFocused=()=>focused;
  win.webContents.setAudioMuted(true);
  win.webContents.once("render-process-gone",fail);
  win.webContents.once("did-fail-load",fail);
  win.webContents.once("did-finish-load",()=>exercise(win,visible).catch(fail));
});
// This suite is offline. No browse server, ports or optional cloud routes.
// Production localServer.routeModel returns null before a server starts.
require(path.join(profile,"electron/localServer.cjs")).startLocalServer=async()=>{};
require(path.join(profile,"electron/main.cjs"));
