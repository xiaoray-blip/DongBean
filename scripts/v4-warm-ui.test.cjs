"use strict";
// node --test scripts/v4-warm-ui.test.cjs
// Production renderer, preload, main, companion and compiled service/engine.
// Window focus and dialogs are simulated, the optional browsing server is
// disabled and an isolated CPU-only Python worker emits synthetic replies.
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
  assert.match(path.basename(real),/^db-warm-ui-[\w-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}

const synthetic=String.raw`import json, os, sys, time
from pathlib import Path
model = Path(os.environ["DONGBEAN_MODEL"])
assert (model / "model.safetensors").read_bytes() == b"synthetic"
assert os.environ["HF_HUB_OFFLINE"] == os.environ["DONGBEAN_CPU"] == "1"
assert "DONGBEAN_ADAPTER" not in os.environ
pid = os.getpid()
def log(name):
    with (model / "events").open("a", encoding="utf-8") as out:
        out.write(name + " " + str(pid) + "\n")
def send(**msg):
    print(json.dumps(msg), flush=True)
def wait(key):
    for _ in range(1200):
        if (model / (key + str(pid))).exists():
            return
        time.sleep(0.01)
    raise TimeoutError()
if os.environ.get("DONGBEAN_PREPARE_BASE") == "1":
    log("warm")
    wait("release-")
    log("ready")
    send(type="prepared", model="synthetic", device="CPU")
else:
    log("cold")
for line in sys.stdin:
    req = json.loads(line)
    assert req["type"] == "ask" and req["messages"][-1]["role"] == "user"
    assert "静态扇贝" in req["messages"][-1]["content"]
    log("ask")
    if (model / "hold").exists():
        wait("answer-")
    send(id=req["id"], type="chunk", text="合成回答")
    send(id=req["id"], type="done", model="synthetic", device="CPU")
`;

if(!process.versions.electron){
  require("node:test").test("OB 真实桌面预热与问答，授权、中止、复用、失效、无宿主",async t=>{
    const root=path.resolve(__dirname,"..");
    const exe=path.join(process.env.ELECTRON_OVERRIDE_DIST_PATH||path.join(root,"node_modules/electron/dist"),
      process.platform==="win32"?"electron.exe":process.platform==="darwin"?"Electron.app/Contents/MacOS/Electron":"electron");
    const py=process.env.DONGBEAN_PYTHON||execFileSync("python",["-I","-B","-c","import sys;print(sys.executable)"],
      {encoding:"utf8",windowsHide:true,timeout:10000}).trim();
    assert.ok(path.isAbsolute(py)&&fs.statSync(py).isFile()&&fs.statSync(exe).isFile());
    const profile=checked(fs.mkdtempSync(path.join(tmp,"db-warm-ui-")));
    t.after(()=>fs.rmSync(checked(profile),{recursive:true,maxRetries:10,retryDelay:120}));
    const runtime=path.join(profile,"release","engine"),host=path.join(profile,"electron");
    const model=path.join(profile,"model");
    fs.mkdirSync(host);
    fs.mkdirSync(model);
    for(const file of ["config.json","tokenizer.json","tokenizer_config.json"])
      fs.writeFileSync(path.join(model,file),"{}");
    fs.writeFileSync(path.join(model,"model.safetensors"),"synthetic");
    for(const file of fs.readdirSync(path.join(root,"electron"),{withFileTypes:true})){
      if(file.isFile()&&/^[\w-]+\.cjs$/.test(file.name))
        fs.copyFileSync(path.join(root,"electron",file.name),path.join(host,file.name));
    }
    await require(path.join(root,"scripts/compile-engine.cjs")).compile(runtime);
    fs.writeFileSync(path.join(runtime,"companion/worker.py"),synthetic);
    const env={...process.env};
    for(const key of Object.keys(env))
      if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_TEST_CONTEXT|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_|PLAYMATE_|PYTHONPATH|PYTHONHOME)/i.test(key))
        delete env[key];
    env.HOME=env.USERPROFILE=env.APPDATA=env.LOCALAPPDATA=profile;
    env.ELECTRON_LOG_FILE=path.join(profile,"session.log");
    env.HF_HUB_OFFLINE=env.TRANSFORMERS_OFFLINE=env.DONGBEAN_CPU="1";
    env.DONGBEAN_PYTHON=py;
    env.DONGBEAN_MODEL=model;
    execFileSync(process.execPath,[path.join(root,"node_modules/vite/bin/vite.js"),"build","--outDir",
      path.join(profile,"dist"),"--logLevel","error"],{cwd:root,env:{...env,VITE_DESKTOP:"1"},windowsHide:true,timeout:120000});
    const child=spawnSync(exe,[__filename,"--user-data-dir="+profile],{
      cwd:profile,env,stdio:"inherit",windowsHide:true,timeout:75000
    });
    if(child.error)throw child.error;
    assert.equal(child.status,0);
    assert.equal(fs.readFileSync(path.join(profile,"verified"),"utf8"),"passed");
  });
  return;
}

const {app,BrowserWindow,dialog}=require("electron");
const profile=checked(app.commandLine.getSwitchValue("user-data-dir"));
const model=path.join(profile,"model"),file=name=>path.join(model,name);
const entry=pathToFileURL(path.join(profile,"dist/index.html")).href;
assert.equal(process.env.DONGBEAN_MODEL,model);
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
  console.error("Desktop warmup failed at",phase,error?.code||"",error?.stack?.match(/v4-warm-ui\.test\.cjs:\d+/g));
  app.exit(1);
}
setTimeout(fail,62000).unref();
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
const log=()=>fs.existsSync(file("events"))?fs.readFileSync(file("events"),"utf8").trim().split(/\r?\n/).filter(Boolean):[];
const events=name=>log().filter(x=>x.startsWith(name+" ")).map(x=>Number(x.split(" ")[1]));
function exited(pid){
  assert.ok(Number.isSafeInteger(pid)&&pid>0);
  try{process.kill(pid,0);return false}
  catch(e){if(e.code==="ESRCH")return true;throw e}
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
  const send=async()=>{
    await js(()=>{
      const el=document.querySelector("[data-bean-input]");
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,"静态扇贝是什么颜色？");
      el.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await click("[data-bean-send]");
  };
  return {js,visible,click,state,show,control,send};
}

async function exercise(win,visible){
  const p=page(win);
  const warm="[data-base-warmup] button";
  const assertState=state=>until(async()=>await p.state()===state);
  const answered=()=>until(()=>p.js(()=>document.querySelector("[data-bean-reply]")?.textContent==="合成回答"));
  const approve=async index=>{
    const one=consent();
    await p.click(warm);
    await one.started.promise;
    one.result.resolve(1);
    const pid=await until(()=>events("warm")[index]);
    assert.equal((await p.control("status")).state,"preparing");
    await assertState("preparing");
    return pid;
  };

  phase="trusted desktop";
  const prefs=win.webContents.getLastWebPreferences();
  assert.ok(!visible()&&prefs.contextIsolation&&prefs.sandbox&&prefs.webSecurity&&!prefs.nodeIntegration);
  assert.equal(win.webContents.getURL(),entry);
  assert.ok(await p.js(()=>typeof window.dongBeanEngine?.dispatch==="function"&&typeof require==="undefined"));
  await p.show();
  await assertState("idle");
  assert.deepEqual(log(),[]);
  assert.equal(prompts,0);

  phase="browser without bridge";
  const browser=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,sandbox:true,backgroundThrottling:false,nodeIntegration:false}});
  const b=page(browser);
  await browser.loadURL(entry);
  await b.show();
  assert.ok(await b.js(()=>!window.dongBeanEngine&&!document.querySelector("[data-base-warmup]")));
  browser.destroy();
  phase="untrusted renderer";
  const other=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,preload:path.join(profile,"electron/preload.cjs")}});
  await other.loadURL(entry);
  assert.ok(await page(other).js(()=>typeof window.dongBeanEngine?.dispatch==="function"));
  await assert.rejects(page(other).control("queue"));
  other.destroy();
  assert.deepEqual(log(),[]);
  assert.equal(prompts,0);
  console.log("PASS visible desktop button, hidden browser button, untrusted renderer blocked");

  phase="background window";
  focused=false;
  assert.equal((await p.control("queue")).accepted,false);
  focused=true;
  phase="renderer cannot grant its own consent";
  const forged=await p.js(()=>window.dongBeanEngine.dispatch({op:"serviceAgent",action:"prepareBase",event:"queue",accepted:true}));
  assert.equal(forged.ok,false);
  assert.equal(prompts,0);
  phase="native refusal";
  const deny=consent();
  await p.click(warm);
  await deny.started.promise;
  await assertState("confirming");
  deny.result.resolve(0);
  await assertState("idle");
  assert.equal((await p.control("status")).state,"idle");
  assert.deepEqual(log(),[]);
  phase="cancel pending approval";
  const late=consent();
  await p.click(warm);
  const signal=await late.started.promise;
  await assertState("confirming");
  await p.click(warm);
  await until(()=>signal.aborted);
  late.result.resolve(1);
  await assertState("idle");
  await delay(180);
  assert.equal((await p.control("status")).state,"idle");
  assert.equal(prompts,2);
  assert.deepEqual(log(),[]);
  console.log("PASS foreground gate, refusal, stop during confirmation, late approval discarded");

  phase="stop in progress";
  const first=await approve(0);
  assert.deepEqual(log(),["warm "+first]);
  await p.click(warm);
  await assertState("idle");
  await until(()=>exited(first));
  assert.equal((await p.control("status")).state,"idle");
  assert.deepEqual(log(),["warm "+first]);
  console.log("PASS confirmed preparation starts no question, stop terminates worker");

  phase="cold question";
  await p.send();
  await answered();
  const cold=events("cold")[0];
  assert.ok(cold);
  assert.deepEqual(events("ask"),[cold]);
  await p.show();
  await until(()=>exited(cold));
  await assertState("idle");

  phase="foreground handoff";
  const second=await approve(1);
  await p.send();
  await until(async()=>(await p.control("status")).state==="deferred");
  const invalidStop=await p.js(()=>window.dongBeanEngine.dispatch({
    op:"serviceAgent",action:"prepareBase",event:"stop",accepted:true
  }));
  assert.equal(invalidStop.ok,false);
  assert.ok(!exited(second));
  assert.deepEqual(events("ask"),[cold]);
  assert.deepEqual(events("ready"),[]);
  fs.writeFileSync(file("release-"+second),"");
  await answered();
  assert.deepEqual(events("cold"),[cold]);
  assert.deepEqual(events("ask"),[cold,second]);
  assert.notEqual((await p.control("status")).state,"ready");
  phase="isolated reload";
  await p.show();
  await until(()=>exited(second));
  await assertState("idle");
  console.log("PASS cold answer, foreground handoff without a restart, actual UI reply, navigation resets process");

  phase="preparation complete";
  const third=await approve(2);
  fs.writeFileSync(file("release-"+third),"");
  await assertState("ready");
  assert.ok(!await p.visible(warm));
  assert.ok(await p.js(()=>/已就绪|base ready/i.test(document.querySelector("[data-base-warmup] [aria-live]").textContent)));
  assert.equal((await p.control("status")).state,"ready");
  assert.deepEqual(events("ready"),[second,third]);
  assert.deepEqual(events("ask"),[cold,second]);
  phase="warm question";
  fs.writeFileSync(file("hold"),"");
  await p.send();
  await until(()=>events("ask").length===3);
  assert.deepEqual(events("ask"),[cold,second,third]);
  assert.equal((await p.control("queue")).accepted,false);
  fs.writeFileSync(file("answer-"+third),"");
  await answered();
  assert.equal(prompts,5);
  assert.deepEqual(events("warm"),[first,second,third]);
  assert.deepEqual(events("cold"),[cold]);
  assert.deepEqual(events("ask"),[cold,second,third]);
  console.log("PASS ready only after handshake, same worker answers, no extra prompt or load while busy");

  phase="model changed";
  fs.writeFileSync(file("model.safetensors"),"synthetic-new");
  assert.equal((await p.control("status")).state,"idle");
  await until(()=>exited(third));
  assert.ok(!visible()&&!decision);
  console.log("PASS model change invalidates readiness and terminates stale worker");
  // The isolated worker checks the exact fixture before it reads the first prompt.
  fs.writeFileSync(file("model.safetensors"),"synthetic");
  assert.equal((await p.control("status")).state,"idle");

  phase="partner panel";
  await p.click("[data-bean-hide]");
  await p.click("[data-haven-settings]");
  await until(()=>p.js(()=>{
    const el=[...document.querySelectorAll("[data-haven-sheet] button")].find(n=>n.textContent.includes("全部能力"));
    if(!el?.getClientRects().length)return false;
    el.click();return true;
  }));
  await p.click('[data-open-tool="partner"]');
  await until(()=>p.visible(".p36 "+warm));
  const fromPartner=consent();
  await p.click(".p36 "+warm);
  await fromPartner.started.promise;
  await assertState("confirming");
  fromPartner.result.resolve(0);
  await assertState("idle");
  assert.equal(prompts,6);
  assert.deepEqual(log(),["warm "+first,"cold "+cold,"ask "+cold,
    "warm "+second,"ready "+second,"ask "+second,"warm "+third,"ready "+third,"ask "+third]);
  console.log("PASS Partner36 entry requests independent native consent");

  phase="partner cancels the actual current question";
  const cancelledDraft="静态扇贝是什么颜色？";
  await p.js(value=>{
    const el=document.querySelector(".p36 textarea");
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);
    el.dispatchEvent(new Event("input",{bubbles:true}));
  },cancelledDraft);
  phase="partner sending";
  await p.click(".p36 .p36-primary");
  phase="partner model pending";
  const partnerPid=await until(()=>events("ask")[3]);
  assert.equal(await p.js(async()=>!!(await window.dongBeanEngine.dispatch({op:"cancelAnswer",answerId:crypto.randomUUID()})).cancelled),false);
  assert.equal(exited(partnerPid),false);
  phase="partner stopping";
  await p.click(".p36 [data-cancel-answer]");
  phase="partner worker exit";
  await until(()=>exited(partnerPid));
  phase="partner restore draft";
  await until(()=>p.js(value=>document.querySelector(".p36 textarea")?.value===value,cancelledDraft));
  assert.ok(!await p.js(()=>document.querySelector(".p36")?.textContent.includes("合成回答")));
  console.log("PASS scoped cancellation, foreign ticket refused, Partner36 draft retained");

  phase="help cancels a slow question and accepts an explicit next question";
  await p.show();
  await p.send();
  const delayed=await until(()=>events("ask")[4]);
  await until(()=>p.js(()=>/用时较长/.test(document.querySelector("[data-cancel-answer]")?.parentElement?.textContent)));
  await p.click("[data-cancel-answer]");
  phase="help worker exit";
  await until(()=>exited(delayed));
  phase="help restore draft";
  await until(()=>p.js(value=>document.querySelector("[data-bean-input]")?.value===value,cancelledDraft));
  assert.ok(!await p.visible("[data-bean-reply]"));
  assert.equal(events("ask").length,5);
  await p.click("[data-bean-send]");
  phase="help retry";
  const retry=await until(()=>events("ask")[5]);
  assert.notEqual(delayed,retry);
  fs.writeFileSync(file("answer-"+retry),"");
  await answered();
  console.log("PASS slow answer notice, scoped cancellation, draft restored, explicit retry delivered");

  phase="private session";
  fs.writeFileSync(file("model.safetensors"),"synthetic");
  await p.show();
  const fourth=await approve(3);
  await p.click("[data-bean-hide]");
  await p.click("[data-haven-settings]");
  await p.click("[data-open-workspace-settings]");
  await p.js(()=>{
    const confirm=window.confirm;
    window.confirm=message=>{window.confirm=confirm;return /进入隐私模式|Private mode ends/.test(message)};
  });
  await p.click('[data-consent="privacyMode"]');
  await until(()=>p.visible("[data-private-start]"));
  await until(()=>exited(fourth));
  assert.ok(await p.js(()=>!document.querySelector("[data-base-warmup]")));
  assert.equal((await p.control("queue")).accepted,false);
  assert.equal(prompts,7);
  assert.deepEqual(events("warm"),[first,second,third,fourth]);
  assert.deepEqual(events("ready"),[second,third]);
  assert.deepEqual(events("ask"),[cold,second,third,partnerPid,delayed,retry]);
  assert.ok(!visible()&&!decision);
  console.log("PASS entering private mode cancels pending load, hides control and rejects new requests");
  fs.writeFileSync(path.join(profile,"verified"),"passed",{flag:"wx"});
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
