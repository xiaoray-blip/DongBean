"use strict";
// Run with npm run test:haven after npm run build:desktop.
// A disposable test profile, the actual preload and a compiled host. No external requests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const root = path.resolve(process.env.DONGBEAN_TEST_ROOT || path.join(__dirname, ".."));
const entry = path.join(root, "dist", "index.html");
const tmp = fs.realpathSync.native(os.tmpdir());
function checkedProfile(dir) {
  const real = fs.realpathSync.native(dir);
  assert.equal(path.dirname(real), tmp);
  assert.match(path.basename(real), /^dongbean-haven-[a-zA-Z0-9_-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink() && path.resolve(dir) === real);
  return real;
}
if (!process.versions.electron) {
  assert.ok(fs.existsSync(entry), "Build the desktop renderer first");
  const electron = require(require.resolve("electron", { paths: [root] }));
  const profile = checkedProfile(fs.mkdtempSync(path.join(tmp, "dongbean-haven-")));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  for(const name of Object.keys(env))if(/^(VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_)/.test(name))delete env[name];
  try {
    for (const phase of ["synthetic"]) {
      const result = spawnSync(electron, [__filename, profile, phase], {
        cwd: root, env, stdio: "inherit", windowsHide: true, timeout: 110000
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, "Platform smoke failed during " + phase);
    }
  } finally {
    fs.rmSync(checkedProfile(profile), { recursive: true, maxRetries: 8, retryDelay: 150 });
  }
  return;
}

const {app,ipcMain,BrowserWindow,safeStorage,session}=require("electron");
const profile=checkedProfile(process.argv[2]),out=profile,file=entry,lab=path.join(root,"release/engine");
const log=(label,value)=>console.log(label,label==="page"||label==="renderer error"?value:"");
const {pathToFileURL}=require("node:url");
app.setPath("userData",profile);app.setPath("sessionData",profile);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
app.enableSandbox();
let win,host;
const svc=require(path.join(root,"electron/localServer.cjs"));
const {modelVaultKey}=require(path.join(root,"electron/modelBridge.cjs"));
const js=(fn,...args)=>win.webContents.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")");
async function wait(name,probe,timeout=9000){const until=Date.now()+timeout;do{if(await probe())return;await delay(75)}while(Date.now()<until);throw Error("timeout "+name)}
const visible=(selector,text="")=>wait(selector+" "+text,()=>js((s,t)=>[...document.querySelectorAll(s)].some(el=>!el.disabled&&el.getClientRects().length&&el.textContent.includes(t)),selector,text));
async function click(selector,text=""){
 await wait("click "+selector+" "+text,()=>js((s,t)=>{
   const match=[...document.querySelectorAll(s)].find(el=>!el.disabled&&el.getClientRects().length&&el.textContent.includes(t));
   if(!match)return false;
   match.click();return true;
 },selector,text));
}
async function change(selector,value){await visible(selector);await js((s,v)=>{const el=[...document.querySelectorAll(s)].find(n=>n.getClientRects().length);Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,v);el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))},selector,value);await wait("value",()=>js((s,v)=>[...document.querySelectorAll(s)].some(el=>el.value===v),selector,value))}
const capture=async name=>{await delay(220);fs.writeFileSync(path.join(out,name+".png"),(await win.webContents.capturePage()).toPNG())};
const send=(op,args={})=>js(input=>window.dongBeanEngine.dispatch(input),{op,...args});
const submit=async(op,fields)=>send("confirm",{token:(await send(op,fields)).token});
const base=new Date(2026,2,16,10,0).getTime(),begin=Date.now();
let offset=0;
const clock=()=>base+offset+Date.now()-begin;
const advance=async(ms=86400000)=>{offset+=ms;log("virtual day advance",ms);await delay(70)};
const redact=p=>String(p).split(profile).join("<synthetic>").split(__dirname).join("<work>");
const engine=require(path.join(lab,"engine.cjs")),openEngine=engine.openEngine;
engine.openEngine=opts=>openEngine({...opts,clock});
const dialogs={showMessageBox:async(_,prompt)=>{
  assert.equal(prompt.message,"本机反馈与偏好授权");return {response:1};
}};
// Observe operation names at the real preload boundary without retaining inputs.
const operations=[];
const observedIPC={handle(channel,handler){
  ipcMain.handle(channel,(event,req)=>{
    if(channel==="dongbean:engine")operations.push(req.op==="serviceAgent"?"agent:"+req.action+":"+ (req.event||""):req.op);
    return handler(event,req);
  });
}};
function mockDiscovery(){
  const calls={apps:0,network:0,index:0,grants:0};
  ipcMain.handle("playmate:set-web-proxy",()=>({ok:true}));
  const resources=require(path.join(root,"electron/workDiscovery.cjs")).installWorkDiscovery({
    register:(name,handler)=>ipcMain.handle(name,handler),
    active:()=>true,canStart:()=>true,proxyReady:()=>true,windowRef:()=>win,userData:()=>profile,
    background:{signal:new AbortController().signal,revision:1,blocked:false},
    dialog:{showMessageBox:async()=>{calls.grants++;return {response:1}}},
    leave:key=>host?.leaveResources(key),apps:{list:async()=>{calls.apps++;return []}},
    crawler:{crawlSearch:()=>{calls.index++;return []},discoverWork:async()=>{
      assert.ok(calls.grants>0);calls.network++;return {ok:true,sites:[]};
    }}
  });
  return {calls,resources};
}
async function checkShelf(calls){
  await visible("[data-task-resources=compare] [data-resource-open]","ECharts");
  assert.ok(calls.index>0,"The task should prepare suggestions before opening its details");
  assert.equal(calls.apps+calls.network+calls.grants,0,"No silent app or network queries");
  await click("[data-service-shelf]");
  await visible("[data-resource-shelf] [data-access-apps]:not(:checked)");
  await visible("[data-resource-shelf] [data-access-network]:not(:checked)");
  await visible("[data-resource-shelf] [role=status]","仅查本机索引");
  await delay(550);
  assert.equal(calls.apps+calls.network+calls.grants,0,"Opening a list does not grant access");
  await click("[data-access-apps]");
  await wait("explicit app lookup",()=>calls.apps>0);
  assert.equal(calls.network,0);
  await click("[data-access-network]");
  await wait("explicit mock discovery",()=>calls.network>0);
  assert.equal(calls.grants,1);
  await js(()=>window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyJ",key:"j",ctrlKey:true,cancelable:true})));
  await change("[data-bean-input]","休息一下");await click("[data-bean-send]");
  await visible("[data-bean-error]","请先返回工作台，再休息");
  await click("[data-bean-hide]");
  await visible("[data-resource-shelf] [data-access-apps]:checked");
  await visible("[data-resource-shelf] [data-access-network]:checked");
  assert.equal(await js(()=>!!document.querySelector("[data-haven-resting]")),false);
  await click("[data-resource-shelf] [data-resource-revoke]");
  await visible("[data-resource-shelf] [role=status]","仅查本机索引");
  await visible("[data-access-apps]:not(:checked)");
  await visible("[data-access-network]:not(:checked)");
  await click("[data-return-desk]");
  await visible('[data-service-desk=compare] [data-service-result]',"奶油");
  log("proactive local suggestions and independently authorized app/network discovery OK");
}
async function checkRetry(drop,back,stats){
  const positive=async()=>(await stats()).items.find(x=>x.service==="study")?.positive||0;
  const before=await positive(),since=operations.length;
  await drop([["retry.md","月球绕着地球公转。","text/markdown"]]);
  await click("[data-agent-practice]");
  const question=()=>js(()=>document.querySelector("[data-service-quiz] blockquote").textContent);
  const first=await question();
  await change("[data-service-answer]","太阳");
  await click("[data-service-check]");await visible("[data-service-quiz]","和摘录不一致");
  await click("[data-service-quiz] button","回到原文");
  await click("[data-agent-practice]");
  assert.equal(await question(),first);
  await change("[data-service-answer]","月球");
  await click("[data-service-check]");await visible("[data-service-quiz]","答对了");
  await back();
  assert.equal(await positive(),before,"A correction is not a first-try answer");
  assert(!operations.slice(since).includes("agent:outcome:solved"),"Reopening a question must not reset the attempt");
  log("reopened quiz correction did not count as first-try mastery");
}
async function checkDraft(request,home){
  const goal="帮我做一个清单降序排序工具",since=operations.length;
  await request(goal);
  await visible("[data-bean-error]");await visible("[data-bean-forge]");
  assert.equal(await js(()=>document.querySelector("[data-bean-input]").value),goal);
  assert.equal(await js(()=>!!document.querySelector("[data-service-desk], [data-target=forge]")),false);
  await click("[data-bean-forge]");
  await visible("[data-target=forge] dialog[open] [data-forge-draft]");
  await wait("forge loaded",()=>operations.slice(since).includes("answerPatterns"));
  await visible('[data-target=forge] .room36[aria-busy=false] textarea[aria-label="工具需求"]:enabled');
  assert.equal(await js(()=>document.querySelector('[data-target=forge] textarea[aria-label="工具需求"]').value),goal);
  await click("[data-target=forge] dialog[open] [data-return-platform]");
  await home();await visible("[data-haven-guide]");
  assert.equal(await js(()=>!!document.querySelector("[data-target=forge], [data-service-desk]")),false);
  const calls=operations.slice(since);
  assert(calls.includes("agent:plan:"));
  assert.deepEqual(calls.filter(op=>["agent:execute:","ask","tool","use","invent","inventNative","importSoftware","softwareBrief","loadTool"].includes(op)),[],
    "A rejected goal can only become an editable draft");
  log("rejected descending order, original goal in forge, no execution, return OK");
}
async function growth(step){
  await delay(250);
  await visible("dialog[open] .room36[aria-busy=false] fieldset:not(:disabled)");
  if(step==="close")return click("dialog[open]:has(.room36) [data-return-platform]");
  for(const id of step==="consent"?["enabled","habits"]:["memory"]){
    const sel="[data-feedback-option="+id+"]";await visible(sel);
    if(!await js(s=>document.querySelector(s).checked,sel))await click(sel);
    await wait("enabled "+id,()=>js(s=>document.querySelector(s)?.checked,sel));
  }
  await click("[data-feedback-apply]");
  await wait("saved controls",async()=>{const f=(await send("feedbackCenter",{action:"status"}))?.feedback;return step==="consent"?f?.habits:f?.memory});
  await visible("dialog[open] .room36[aria-busy=false] [data-feedback-center]");
}
async function buildFromNeed(){
  await click('[data-haven-guide]');
  await change('[data-bean-input]','工作日 09:00 阅读资料，然后看视频');
  await click('[data-bean-schedule]');
  await visible('.db-talk textarea:enabled');
  assert.equal(await js(()=>document.querySelector('.db-talk textarea').value),'工作日 09:00 阅读资料，然后看视频');
  await click('.db-talk form button[type=submit]:enabled');
  await click('[data-preview]:enabled');
  await click('[data-build]:enabled');
  await click('.d36-review + footer button:enabled','确认本次操作');
  await visible('[data-enter-board]');
  await click('[data-leave-guide]:enabled');
  await visible('[data-haven-plan]');
  await visible('[data-haven-go=study]');
  await visible('[data-haven-go=media]');
  assert.deepEqual(await offered(),['study','media']);
  await send("undo");
  await win.loadFile(file);
  await visible('[data-haven][data-wall=dawn]');
  await delay(600);
  assert.deepEqual(await offered(),[]);
  log("confirmed plan changes the home, undo restores the empty home");
}
async function firstVisit(){
  // A reduced-motion desktop may skip the seed animation, but must still start quietly.
  await visible('[data-birth=seed], [data-birth=awake][data-still=true]');
  assert.equal(await js(()=>document.querySelector('[data-haven], [data-bean-help], [data-arrival-line], input[type=search], [data-haven-pick]')===null),true);
  await visible('[data-birth=awake]');
  await click('[data-awake-bean]');
  await click('[data-arrival-line="0"]','你好呀，我叫咚豆。');
  await click('[data-arrival-line="1"]','这里以后就是你的地方了。');
  await visible('[data-arrival-line="2"]','我们一起把它变成你喜欢的样子吧。');
  await click('[data-arrival-next]');
  await visible('[data-birth=scenes]');
  for(const scene of ['studio','dawn']){
    await click('[data-pick-scene='+scene+']');
    await visible('[data-wall-preview='+scene+'][data-wall='+scene+'] [data-pick-scene='+scene+'][aria-pressed=true]');
  }
  await click('[data-arrival-keep]');
  await visible('[data-haven][data-wall=dawn]');
  await delay(450);
  assert.deepEqual(await offered(),[],"Choosing a scene should not decide the user's task");
  await click('[data-haven-explore]');
  await visible('[data-haven-pick=study]');
  await visible('.hv-world[data-ready=true], [data-haven][data-simple=true] .hv-simple');
  assert.deepEqual(await offered(),['study']);
  await click('[data-haven-blank]');
  await visible('[data-haven-explore]');
  assert.deepEqual(await offered(),[]);
  log('quiet arrival, greeting, preview, single object and blank home OK');
}
// World labels and the active action can both refer to the same object.
const offered=()=>js(()=>[...new Set([...document.querySelectorAll('[data-haven-pick], [data-haven-go]')]
  .map(el=>el.dataset.havenPick||el.dataset.havenGo))]);
async function explore(kind){
  await click('[data-haven-explore]');
  const seen=new Set();
  while(seen.size<6){
    await visible('[data-haven-pick]');
    const [current,...others]=await offered();
    assert.equal(others.length,0,'Only one object should appear in exploration');
    if(current===kind)return click('[data-haven-pick='+kind+']');
    assert.ok(!seen.has(current),'Exploration repeated before '+kind+' was available');
    seen.add(current);
    await click('[data-haven-forward]');
    await wait('next object after '+current,()=>js(old=>[...document.querySelectorAll('[data-haven-pick]')].some(el=>el.dataset.havenPick!==old),current));
  }
  throw Error('Missing object '+kind);
}
async function run(){
 const dataDir=path.join(profile,"model-config");fs.mkdirSync(dataDir);
 const key=modelVaultKey(dataDir,safeStorage);assert(key);
 const info=await svc.startLocalServer({execPath:process.execPath,serverEntry:path.join(root,"server/server.mjs"),dataDir,models:{key,webMemory:(...args)=>host.webMemory(...args),askBuiltin:(...args)=>host.askBuiltin(...args)}});
 assert(info.ready);
 session.defaultSession.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(d,done)=>done({cancel:!d.url.startsWith(info.baseUrl+"/")}));
 session.defaultSession.setPermissionRequestHandler((wc,p,done)=>done(false));
 ipcMain.handle("playmate:get-server-config",()=>null);ipcMain.handle("playmate:get-local-server",()=>info);
 win=new BrowserWindow({show:false,width:1300,height:940,webPreferences:{offscreen:true,backgroundThrottling:false,sandbox:true,preload:path.join(root,"electron/preload.cjs"),contextIsolation:true,nodeIntegration:false}});
 win.webContents.setAudioMuted(true);
 const discovery=mockDiscovery();
 host=require(path.join(root,"electron/companion.cjs")).installCompanion({app,safeStorage,dialog:dialogs,ipcMain:observedIPC,routeModel:svc.routeModel,resources:discovery.resources});
 ipcMain.handle("playmate:learning",(_event,action,arg)=>{if(action==="privacy"&&arg===true)host.privacy(true);return null});
 host.bind(win,pathToFileURL(file).href);
 const errs=[];
 win.webContents.on("console-message",(ev,...a)=>{if((ev.level==="error"||a[0]===3)&&!String(ev.message||a[1]).includes("ERR_")){errs.push(String(ev.message||a[1]).slice(0,180));log("renderer error",errs.at(-1))}});
 require(path.join(root,"electron/homeSession.cjs")).bindLocalDownloads(win);
 const exports=[];let cancelNext=false;
 session.defaultSession.on('will-download',(ev,item)=>{
   if(cancelNext){cancelNext=false;item.cancel();return}
   const dest=path.join(out,"check-"+exports.length+"-"+path.basename(item.getFilename()));item.setSavePath(dest);
   item.once('done',(_,state)=>{if(state==='completed')exports.push(dest);log("save",state)});
 });
 await win.loadFile(file);
 await firstVisit();
 await buildFromNeed();
 const home=async()=>{await visible('[data-haven]');await delay(400)};
 const options=async()=>{await click('[data-haven-settings]');await visible('dialog[open] [data-haven-taste]')};
 const drop=async(files)=>js(files=>{
   const dt=new DataTransfer();for(const [n,body,type] of files)dt.items.add(new File([body],n,{type}));
   document.querySelector('[data-haven]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
 },files);
 const exportItem=async()=>{let n=exports.length;await click('[data-service-export]');await wait("download",()=>exports.length>n);await visible("[data-export-status]","已保存");return fs.readFileSync(exports[n],"utf8")};
 const stats=async()=> (await send("feedbackCenter",{action:"suggestions"})).feedback;
 const tables=[["first.csv","项目,数值,单位\n奶油,12,g\n面粉,1,kg\n牛奶,100,ml","text/csv"],["second.csv","项目,数值,单位\n奶油,14,g\n面粉,1000,g\n糖,100,g","text/csv"]];
 const compare=async()=>{await drop(tables);await visible('[data-service-desk="compare"] [data-service-result]',"奶油");
  await visible('[data-agent-route=existing][data-agent-verified=true]')};
 const back=async()=>{await click("[data-service-close]");await home()};
 const discard=async field=>{
   await click("[data-service-close]");await visible("[data-guard-draft][open]",field);
   await click("[data-guard-draft][open] [data-discard]");await home();
 };
 const roundTrip=async(target,selector,value)=>{
   await click("[data-service-more="+target+"]");
   await click("[data-target="+target+"] button","返回");
   await visible(selector);
   assert.equal(await js(s=>document.querySelector(s).value,selector),value);
 };
 await home();await delay(1700);log('home',await js(()=>document.body.innerText.slice(0,140)));await capture('home');
 assert.equal((await stats()).enabled,false);
 await click('[data-background]');await click('.db-wall-grid [data-scene=moon]');await click('button[aria-label="关闭背景设置"]');
 await visible('[data-haven][data-wall=moon]');await capture("moon");
 await click('[data-background]');await click('.db-wall-editor footer button','恢复默认');await click('button[aria-label="关闭背景设置"]');
 await visible('[data-haven][data-wall=none]');
 await explore('board');await visible('[data-sketch-room]');await click('[data-sketch-close]');await home();
 await explore('study');await visible('[data-service-desk=study]');await back();
 await visible('.hv-world[data-ready=true], [data-haven][data-simple=true] .hv-simple');
 if(await js(()=>!!document.querySelector('[data-haven][data-simple=false]'))){
   for(const adding of [true,false]){
     await options();await click('[data-haven-edit]');
     await click('[data-haven-place=media][aria-pressed='+(!adding)+']');
     await visible('[data-haven-place=media][aria-pressed='+adding+']');
     await click('[data-haven-done]');
     await visible('[data-haven-explore]');
     assert.equal((await offered()).includes('media'),adding);
   }
   await options();await click('[data-haven-edit]');
   await click('[data-haven-reset]');await click('[data-haven-done]');
   await visible('[data-haven-explore]');
   assert.deepEqual(await offered(),['study','board']);
 }
 log('island OK');
 await compare();await capture("compare");
 await checkShelf(discovery.calls);
 await click("[data-service-more]");await visible("[data-target=journey]");
 await click("[data-target=journey] button","返回");await visible("[data-service-result]","奶油");
 const result=await exportItem();assert(result.includes("奶油")&&result.includes("面粉"));await back();
 if(!await js(()=>!!document.querySelector('[data-haven][data-simple=true]'))){
   await options();await click("[data-haven-switch]");
 }
 await visible('[data-haven][data-simple=true] .hv-simple');await capture('simple');
 await explore('focus');await click('[data-focus-start]');await click('[data-focus-pause]');await click('[data-focus-resume]');await click('[data-focus-cancel]');await click('[data-focus-back]');await home();log('timer OK');
 const request=async text=>{
   await click('[data-haven-guide]');await change('[data-bean-input]',text);await click('[data-bean-send]:enabled');
 };
 await request("专注10分钟");
 await visible("[data-focus-room][data-phase=ready] [data-focus-minutes]");
 assert.equal(await js(()=>document.querySelector("[data-focus-minutes]").valueAsNumber),10);
 await visible("[data-focus-timer]","10:00");await click("[data-focus-back]");await home();
 log("requested 10-minute focus duration OK");
 await request('帮我对比两张表格');
 await visible('[data-service-desk=compare] [data-agent-example]');
 assert.equal(await js(()=>!!document.querySelector("[data-service-result]")),false,"No fake result before materials");
 await click('[data-agent-example]');await visible('[data-service-result] [data-agent-route=existing]');await back();
 await request('帮我对比两张表格');
 const sheet="项目,数值,单位\n奶油,11,g";
 await change('[data-service-sheet="0"]',sheet);
 await roundTrip("journey",'[data-service-sheet="0"]',sheet);
 await discard("左表");
 await click('[data-haven-settings]');await click('[data-haven-schedule]');await visible('[data-write-reply]:enabled');
 assert.equal(await js(()=>!!document.querySelector('[data-skip-film]')),false);
 await click('[data-write-reply]:enabled');await change('.db-talk textarea','帮我对比两张表格');await click('.db-talk form button[type="submit"]');
 await visible('[data-need-service=compare]');await capture('guide');await click('[data-need-service=compare]');await visible('[data-agent-example]');
 await click('[data-service-close]');await visible('[data-need-service=compare]');
 await click('[data-need-schedule]');await visible('.db-talk [data-answer]');
 await click('[data-leave-guide]');await delay(220);if(await js(()=>!!document.querySelector('.db-leave-note')))await click('.db-leave-note button','放弃草稿');await home();log("need guide OK");
 await request('我想学视频剪辑');
 await visible('[data-agent-lesson=true] [data-service-run]:enabled');
 await change('[data-service-time="1"]','0.6');
 await click('[data-service-run]:enabled');await visible('[data-lesson-stage=export]');
 await click('[data-service-record]:enabled');
 await wait("recording guarded",()=>js(()=>document.querySelector("[data-service-close]").disabled&&document.querySelector("[data-service-file]").disabled));
 await visible('[data-lesson-stage=done]');
 await click('[data-service-close]');await click('[data-guard-draft][open] [data-stay]');
 const before=exports.length;await click('[data-service-export$=".webm"]');await wait("exported video",()=>exports.length>before);
 assert.equal(fs.readFileSync(exports.at(-1)).subarray(0,4).toString("hex"),"1a45dfa3");
 await visible("[data-export-status]","已保存");await back();log("video lesson and local WebM OK");
 await drop([["paragraphs.md","月球围绕地球公转。\n大气层会散射太阳光。\n月球围绕地球公转。","text/markdown"]]);
 await visible('[data-agent-route=compose]');assert.equal(await js(()=>document.querySelectorAll('[data-agent-outline] option').length),2);
 await change('[data-service-notes]','保留这段文字');await click('[data-haven-rest]');
 await visible('[data-haven-resting]');await click('[data-haven-resume]');await visible('[data-agent-practice]');
 assert.equal(await js(()=>document.querySelector('[data-service-notes]').value),'保留这段文字');
 await roundTrip("journey","[data-service-notes]","保留这段文字");
 await click('[data-service-close]');await click('[data-guard-draft][open] [data-stay]');
 await js(()=>{const dt=new DataTransfer();dt.items.add(new File(["另一份"],"other.md",{type:"text/markdown"}));
   document.querySelector("[data-service-desk]").dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}))});
 await click('[data-guard-draft][open] [data-stay]');
 assert.equal(await js(()=>document.querySelector('[data-service-notes]').value),'保留这段文字');
 await click('[data-agent-practice]');await visible('[data-service-quiz]');await click('[data-service-close]');await click('[data-guard-draft][open] [data-discard]');await home();log("study, generated practice, rest and resume OK");
 await drop([["practice.md","月球围绕地球公转。","text/markdown"]]);await visible("[data-agent-practice]");
 await change("[data-service-word]","地球");await click("[data-service-run]");
 await visible("[data-service-quiz]");await discard("练习卡");
 await request("帮我做一个去重、排序并编号的清单工具");
 await visible('[data-agent-rule=sort][aria-pressed=true]');
 await visible('[data-agent-rule=number][aria-pressed=true]');
 await change('[data-service-input]','B\nA\nB');await click('[data-service-run]');await visible('[data-agent-route=create]');
 assert.equal(await js(()=>document.querySelector('[data-service-result]').textContent),'1. A\n2. B');
 const custom=await exportItem();assert.deepEqual(JSON.parse(custom).rules.includes('sort'),true);await back();
 await drop([["cleaner.dbtool.json",custom,"application/json"]]);await visible('[data-agent-rule=number][aria-pressed=true]');
 await change('[data-service-input]','V\nU\nU');await click('[data-service-run]');await visible('[data-agent-route=create]');
 assert.equal(await js(()=>document.querySelector('[data-service-result]').textContent),'1. U\n2. V');
 await roundTrip("tools","[data-service-input]","V\nU\nU");
 await discard("工具输入");log('generated tool and portable recipe OK');
 await submit("enableContinuity");await submit("settings",{learn:true,needs:true,level:3});
 await options();await click('.hv-options button','学习与授权');await visible('dialog[open] .room36 [data-feedback-center]');
 await growth('consent');await growth("memory");await growth('close');await home();
 assert.equal((await stats()).enabled,true);assert.equal((await stats()).items.length,0);
 await options();await click('[data-haven-taste]');await click('[data-taste="learn"]');await click('[data-taste="student"]');await click('[data-taste-apply]');
 await visible('[data-haven-next="study"]');log("profile OK");
 await drop([["note.md","月亮围绕地球公转。月相变化与太阳、地球和月亮的相对位置有关。","text/markdown"]]);await visible("[data-agent-route=compose]");await click('[data-service-excerpt]');const note=await exportItem();assert(note.includes("月亮"));await back();
 await explore('create');await change('[data-service-input]','苹果\n梨\n苹果');await click('[data-service-run]');await visible('[data-service-result]');await capture("tool");const card=await exportItem();assert(card.includes("recipe"));await back();
 await drop([["recipe.dbtool.json",card,"application/json"]]);await visible("[data-service-desk=create]");await change('[data-service-input]','一\n二\n一');await click('[data-service-run]');await visible("[data-service-result]");await discard("工具输入");log("tool reuse OK");
 for(let i=0;i<3;i++){
   if(i)await advance();
   await compare();
   const initial=await js(()=>document.querySelector('[data-service-changes]').checked);
   assert.equal(initial,i===2,"method before and after two distinct days");
   if(!initial)await click('[data-service-changes]');
   if(i===2)await capture('method');
   if(!i){
     const previous=exports.length;
     cancelNext=true;await click('[data-service-export]');await visible("[data-export-status]","已取消保存");
     assert.equal(exports.length,previous);assert.equal((await stats()).items.find(x=>x.service==="compare")?.positive||0,0);
     log("cancelled download did not count");
   }
   assert(!(await exportItem()).includes("面粉"));await back();
   const data=await stats();log('results',data);
   assert.equal(data.items.find(x=>x.service==="compare")?.positive,i+1);
 }
 await visible('[data-haven-next=compare]');await options();await click('[data-haven-taste]');await click('[data-haven-keep=compare]');await delay(300);await capture("preferences");
 assert.equal((await stats()).resume,'compare');await click('[data-haven-forget=compare]');await delay(330);assert.equal((await stats()).items.some(x=>x.service==='compare'),false);
 await click('.hv-sheet button[aria-label="关闭"]');await home();
 // Only genuine renderer events are used for the supervised outcomes.
 const memory=async()=>await send("serviceAgent",{action:"home"});
 const goal="帮我做一个去重、排序并编号的清单工具";
 await checkRetry(drop,back,stats);
 for(let day=0;day<2;day++){
   await advance();
   await request(goal);await visible('[data-agent-rule=number][aria-pressed=true]');
   await change('[data-service-input]','D\nC\nD');await click('[data-service-run]');
   await visible('[data-agent-route=create]');await exportItem();await back();
   const homeState=await memory();
   assert.equal(homeState.ruleSource,day?"learned":undefined);
   await drop([["reading.md","月球绕着地球公转。","text/markdown"]]);
   await click('[data-agent-practice]');await change('[data-service-answer]','月球');
   await click('[data-service-check]');await visible('[data-service-quiz]','答对了');
   await back();assert.equal((await memory()).mastered,!!day);
 }
 await request('做个工具');await visible('[data-agent-rule=number][aria-pressed=true]');
 await change('[data-service-input]','F\nE\nF');await click('[data-service-run]');
 await visible('[data-agent-route=reuse]');
 assert.equal(await js(()=>document.querySelector('[data-service-result]').textContent),'1. E\n2. F');
 await click('[data-agent-keep]','忘记');await wait("forgot recipe",async()=>!(await memory()).rules);
 await discard("工具输入");
 await drop([["reading.md","银河里有许多恒星。","text/markdown"]]);await visible('[data-agent-guidance]');
 await click('[data-agent-guidance]');await wait("restored prompts",async()=>!(await memory()).mastered);
 await back();log("learned and used custom workflow, lighter guidance, forget and revert OK");
 await request(goal);await visible('[data-agent-rule=number][aria-pressed=true]');
 await change('[data-service-input]','Y\nX\nY');await click('[data-service-run]');
 await click('[data-agent-keep]','下次沿用');await visible('[data-agent-keep]','忘记');
 await discard("工具输入");
 const saved=await memory();
 assert.equal(saved.ruleSource,"kept");assert.deepEqual(saved.rules,["unique","sort","number"]);
 await checkDraft(request,home);
 await request("单位换算");await visible("[data-service-recipe]:enabled");
 assert.equal(await js(()=>document.querySelector("[data-service-recipe]").value),"unit");
 assert.equal(await js(()=>!!document.querySelector("[data-agent-recipe]")),false);
 await change("[data-service-input]","1.25");await click("[data-service-run]");
 await visible("[data-service-result]");
 assert.equal(await js(()=>document.querySelector("[data-service-result]").textContent),"1250 g");
 await discard("工具输入");
 const after=await memory();
 assert.equal(after.ruleSource,"kept");assert.deepEqual(after.rules,saved.rules);
 log("explicit unit conversion took precedence without replacing retained rules");
 for(let day=0;day<2;day++){
   await advance();await request("帮我清理首尾空白、合并连续空格");
   await visible("[data-agent-rule=trim][aria-pressed=true]");
   await visible("[data-agent-rule=compact][aria-pressed=true]");
   await change("[data-service-input]","  3\n  7");await click("[data-service-run]");
   await visible("[data-agent-route=create]");
   await change("[data-service-recipe]","stats");await change("[data-service-input]","4,6");
   await click("[data-service-run]");await visible("[data-service-result]","总和 10");
   assert.equal(JSON.parse(await exportItem()).recipe,"stats");await back();
   assert.equal((await stats()).items.find(row=>row.service==="create").method,day?"stats":undefined);
 }
 assert.deepEqual((await memory()).rules,saved.rules);
 log("same-page switch from a generated list to stats tracked the exported tool");
 assert.equal(errs.length,0);log("all OK");

}
app.whenReady().then(run).then(()=>{log("PASS local island, tasks, onboarding, preference transfer, forget");host.close();svc.stopLocalServer();app.exit(0)}).catch(async e=>{
 console.error("Haven smoke failed",redact(e.stack));
 try{if(win){log("page",await js(()=>document.body.innerText.slice(-520)));await capture("failure")}}catch{}
 host?.close();svc.stopLocalServer();app.exit(1)
});
