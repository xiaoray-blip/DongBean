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
  assert.match(path.basename(real),/^dongbean-task-[\w-]{6}$/);
  assert.equal(path.resolve(dir),real);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  assert.ok(fs.existsSync(entry),"Build the desktop renderer first");
  const dist=process.env.ELECTRON_OVERRIDE_DIST_PATH||path.join(root,"node_modules","electron","dist");
  const exe=path.join(dist,process.platform==="win32"?"electron.exe":process.platform==="darwin"?"Electron.app/Contents/MacOS/Electron":"electron");
  assert.ok(fs.existsSync(exe),"Install Electron before running the offline smoke test");
  const sandbox=checked(fs.mkdtempSync(path.join(tmp,"dongbean-task-")));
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

const {app,ipcMain,BrowserWindow,session,webContents}=require("electron");
const profile=checked(process.argv[2]);
app.setPath("userData",profile);
app.setPath("sessionData",profile);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.enableSandbox();

let win;
const js=(fn,...args)=>win.webContents.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")");
async function until(name,probe){
  const tries=name.includes("data-resource-alternative")?500:130;
  for(let i=0;i<tries;i++){
    if(await probe())return;
    await delay(50);
  }
  const details=await js(()=>({
    enabled:document.querySelector("[data-feedback-option=resourceMemory]")?.checked,
    busy:document.querySelector(".room36")?.getAttribute("aria-busy"),
    guests:document.querySelectorAll("[data-resource-guest]").length,
    blocked:!!document.querySelector("[data-resource-alternative]"),
    connected:!!document.querySelector("webview"),
    loading:!!document.querySelector(".db-task-web>p")
  }));
  throw Error("Timed out at "+name+" "+JSON.stringify({counts,details}));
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
const read=selector=>js(s=>document.querySelector(s)?.value,selector);
const counts={index:0,apps:0,network:0,grants:0,guests:0,stop:0};
let discoverySignal;
const changes=[],checks=[],approvals=[];
let roomLoaded=false;
function bind(){
  const agent=require(path.join(root,"release/engine/serviceAgent.cjs")).createServiceAgent();
  const resources=require(path.join(root,"electron/workDiscovery.cjs")).installWorkDiscovery({
    register:(channel,handler)=>ipcMain.handle(channel,handler),active:()=>true,canStart:()=>true,
    background:{signal:new AbortController().signal,blocked:false,revision:1},
    webContents,proxyReady:()=>true,windowRef:()=>win,userData:()=>profile,
    leave:key=>{counts.stop++;agent.leaveResources(key)},
    apps:{list:async()=>{counts.apps++;return [{id:"dbeaver",label:"DBeaver",kinds:["data"]}]}},
    dialog:{showMessageBox:async()=>{counts.grants++;return {response:1}}},
    crawler:{
      crawlSearch:(_dir,query)=>{counts.index++;assert.ok(!query.includes("sample-field"));return []},
      discoverWork:async({anchors,signal})=>{
        assert.ok(counts.grants>0);
        assert.ok(!anchors.join("").includes("sample-field"));
        counts.network++;
        if(counts.network===1){
          discoverySignal=signal;
          await new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
        }
        return {ok:true,sites:[]};
      }
    }
  });
  ipcMain.handle("playmate:get-server-config",()=>null);
  ipcMain.handle("playmate:get-local-server",()=>null);
  ipcMain.handle("playmate:learning",()=>null);
  ipcMain.handle("playmate:set-web-proxy",()=>({ok:true}));
  const interview=turn=>({sessionId:"test",turn,ready:false,canUndo:false,question:{text:"目标",choices:[]},draft:{flows:[],reasons:[]},links:[]});
  const state=op=>op==="needStart"?interview(0):op==="needAnswer"?interview(1):
    op==="needContext"?{suggestions:[],trials:[],opportunities:[]}:op==="cycleStatus"?{retained:[]}:op==="status"?{boards:[],plans:[]}:op==="humanStatus"?{methods:[]}:
    op==="spaceRead"?{}:op==="continuity"?{persistence:true,missions:[]}:op==="recovery36"?{safeStart:false}:op==="feedbackCenter"?{feedback:{items:[],enabled:false}}:null;
  // A legacy profile can have all the other preferences enabled.
  const {create}=require(path.join(root,"electron/feedbackCenter.cjs"));
  let persisted={examples:[],feedback:{enabled:true,habits:true,memory:true,includePreferences:false,
    ratings:{},signals:{},recent:[],usage:{}}};
  async function feedback(req){
    // Reopen every time so a status read cannot see an unsaved in-memory change.
    const data=structuredClone(persisted);
    const center=create({data,persistence:true,now:Date.now,
      context:()=>({learningAllowed:true,needsAllowed:true}),
      approve:async(kind,{notice})=>{
        assert.match(notice,/资源记忆/);
        approvals.push(kind);
      },
      save:()=>{
        persisted=structuredClone(data);
        const {enabled,habits,memory,resourceMemory}=persisted.feedback;
        changes.push({enabled,habits,memory,resourceMemory});
      }
    });
    const result=await center.handle(req);
    if(req.action==="status"&&roomLoaded)checks.push({version:changes.length,enabled:result.resourceMemory});
    return {ok:true,feedback:result};
  }
  ipcMain.handle("dongbean:engine",async(_,req)=>{
    if(req.op==="versions")roomLoaded=true;
    if(req.op==="feedbackCenter"&&["status","configure"].includes(req.action))return feedback(req);
    if(req.op!=="serviceAgent")return state(req.op);
    if(req.action==="resources"){
      assert.ok(!req.text || !/sample-field|我想|帮我|入门资料/.test(req.text));
    }
    return agent.handle(req,{resources,id:randomUUID,sensitive:()=>false,blocked:()=>false,
      read:async op=>state(op),guard(){},feedback:async()=>({enabled:false,items:[]})});
  });
  return resources;
}

async function run(){
  const partitions=new Set();
  const faults=[];
  const blockOtherTransports=(partition,allowFixture)=>{
    const urls=["http://*/*","ws://*/*","wss://*/*"];
    if(!allowFixture)urls.push("https://*/*");
    partition.webRequest.onBeforeRequest({urls},(_details,done)=>done({cancel:true}));
    partition.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
  };
  blockOtherTransports(session.defaultSession,false);
  const resources=bind();
  win=new BrowserWindow({show:false,width:1080,height:775,webPreferences:{
    offscreen:true,backgroundThrottling:false,sandbox:true,webviewTag:true,
    preload:path.join(root,"electron/preload.cjs"),contextIsolation:true,nodeIntegration:false
  }});
  win.webContents.setAudioMuted(true);
  win.webContents.on("will-attach-webview",(event,prefs,params)=>{
    counts.guests++;
    const id=params.partition||prefs.partition;
    if(!/^dongbean-apps-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) ||
       partitions.has(id)||!params.src.startsWith("https://echarts.apache.org/")){
      event.preventDefault();faults.push("partition, reuse or origin");return;
    }
    partitions.add(id);
    const part=session.fromPartition(id);
    if(part.isPersistent()){event.preventDefault();faults.push("persistent");return}
    blockOtherTransports(part,true);
    const status=counts.guests===1?403:200;
    part.protocol.handle("https",()=>new Response(status===403?"Cannot embed":"<title>Fixture</title><main>Local fixture</main>",
      {status,headers:{"Content-Type":"text/html"}}));
  });
  win.webContents.on("did-attach-webview",(_,guest)=>resources.track(guest));
  await win.loadFile(entry);
  await js(()=>{localStorage.setItem("db.arrival.seen","1");localStorage.setItem("db.home.view","simple")});
  await win.loadFile(entry);
  async function request(text,kind,expected){
    await click("[data-haven-guide]");
    await edit("[data-bean-input]",text);
    await click("[data-bean-send]");
    await visible("[data-task-resources="+kind+"] [data-resource-open]",expected);
  }
  await click("[data-haven-settings]");
  await click("[data-haven-schedule]");
  await click("[data-write-reply]");
  await edit(".db-talk textarea","我想学 Python，帮我找入门资料");
  await click('.db-talk form button[type="submit"]');
  await click("[data-need-service=study]");
  await visible("[data-task-resources=study] [data-resource-open]","Python");
  await click("[data-service-close]");
  await click("[data-leave-guide]");
  await request("我想学 Python，帮我找入门资料","study","Python");
  await click("[data-service-close]");
  await request("帮我找视频剪辑教程","media","视频序列");
  await click("[data-service-close]");
  await request("我想看图表怎么做","compare","ECharts");
  assert.ok(counts.index>=4);
  assert.equal(counts.guests+counts.apps+counts.network+counts.grants,0);
  const sheet='[data-embedded="false"] [data-service-sheet="0"]';
  const inner='[data-embedded="true"] [data-service-sheet="0"]';
  await edit(sheet,"sample-field");
  await click("[data-resource-open]","ECharts");
  await visible("[data-resource-guest] [data-resource-alternative]");
  assert.equal(counts.guests,1);
  assert.equal(await js(()=>!!document.querySelector("[data-resource-useful]")),false);
  await click("[data-back-editor]");
  await until("restore focus",()=>js(()=>document.activeElement?.hasAttribute("data-resource-open")));
  assert.equal(await read(sheet),"sample-field");
  const origin="https://echarts.apache.org/";
  const blocked=session.fromPartition([...partitions][0]);
  await blocked.cookies.set({url:origin,name:"fixture",value:"one"});
  await click("[data-resource-open]","ECharts");
  await until("successful isolated guest",()=>js(()=>document.querySelector("webview")?.style.visibility==="visible"));
  assert.deepEqual(faults,[]);
  assert.equal(partitions.size,2);
  const reopened=session.fromPartition([...partitions][1]);
  assert.deepEqual(await reopened.cookies.get({url:origin,name:"fixture"}),[]);
  await click("[data-back-editor]");
  assert.equal(await read(sheet),"sample-field");
  await click("[data-resource-more]");
  const order=()=>js(()=>Array.from(document.querySelectorAll(".tr-results [data-resource-open]"),el=>el.dataset.resourceOpen));
  const initial=await order();
  assert.ok(initial.length>1);
  await click(".tr-results article:last-child [data-resource-keep]");
  await until("refresh ranked choices",()=>js(()=>!!document.querySelector(".tr-results [data-resource-keep]:disabled")));
  const kept=await order();
  assert.deepEqual([...kept].sort(),[...initial].sort());
  await click("[data-resource-shelf] [data-resource-undo]");
  await visible("[data-resource-shelf]","已撤回");
  assert.deepEqual(await order(),initial);
  await click(".tr-results article:first-child [data-resource-dismiss]");
  await until("demotion",async()=>(await order())[0]!==initial[0]);
  await click(".tr-results [data-resource-forget]");
  await visible("[data-resource-shelf]","已清除这类偏好");
  assert.deepEqual(await order(),initial);
  await click("[data-access-apps]");
  await click("[data-resource-shelf] [data-work-app=dbeaver]");
  await edit(inner,"inner draft");
  await click("[data-back-editor]");
  await click("[data-guard-draft][open] [data-stay]");
  assert.equal(await read(inner),"inner draft");
  await click("[data-back-editor]");
  await click("[data-guard-draft][open] [data-discard]");
  await visible("[data-access-apps]:checked");
  assert.equal(counts.network,0);
  await click("[data-access-network]");
  await until("authorized discovery",()=>counts.network===1);
  await visible("[data-resource-shelf]","目录已就绪");
  await visible(".tr-results [data-resource-source=public]:not(:disabled)");
  assert.equal(await js(()=>!!document.querySelector(".tr-results [data-resource-keep]")),false);
  const before=counts.stop;
  await click("[data-resource-shelf] [data-resource-revoke]");
  await until("revoke",()=>counts.stop>before);
  await until("pending discovery aborted",()=>discoverySignal?.aborted===true);
  console.log("PASS usable catalog preview without feedback while provider is pending, revocation aborts pending discovery");
  await visible("[data-access-apps]:not(:checked)");
  await visible("[data-access-network]:not(:checked)");
  await click("[data-return-desk]");
  assert.equal(await read(sheet),"sample-field");
  await click("[data-module-overview]");
  assert.equal(await js(()=>document.querySelectorAll("[data-module-item]").length),6);
  await click("[data-module-item=board]");
  await click("[data-guard-draft][open] [data-discard]");
  await visible("[data-task-resources=draw] [data-resource-open]");
  await click("[data-module-overview]");
  await click("[data-module-item=create]");
  await visible("[data-task-resources=create] [data-resource-open]");
  await click("[data-module-overview]");
  await click("[data-module-item=focus]");
  await visible("[data-focus-room]");
  const start=counts.index;
  await delay(550);
  assert.equal(counts.index,start,"Focus must not look up resources on entry");
  win.setContentSize(380,700);
  await click("[data-resource-more]");
  await visible("[data-resource-shelf] [data-resource-open]");
  assert.ok(await js(()=>document.querySelector(".tr-library").scrollWidth<=document.querySelector(".tr-library").clientWidth+1));
  await click("[data-return-desk]");
  await visible("[data-focus-room]");
  await click("[data-focus-room] button","返回");
  for(const [id,target] of [["paint","[data-sketch-room]"],["sumatra","[data-service-desk=study]"],["project","textarea"],["dbeaver","[data-service-desk=compare]"]]){
    await js(app=>window.dispatchEvent(new CustomEvent("dongbean:inside-app",{detail:app})),id);
    await visible("[data-inside-dialog] "+target);
    if(id==="dbeaver"){
      await edit(inner,"draft");
      await click("[data-inside-dialog] [data-back-editor]");
      await click("[data-guard-draft][open] [data-stay]");
      assert.equal(await read(inner),"draft");
      await click("[data-inside-dialog] [data-back-editor]");
      await click("[data-guard-draft][open] [data-discard]");
    }else await click("[data-inside-dialog] [data-back-editor]");
    await until("one-click return",()=>js(()=>!document.querySelector("[data-inside-dialog]")));
  }
  await click("[data-haven-settings]");
  await click(".hv-options button","学习与授权");
  const memory="[data-feedback-option=resourceMemory]";
  await visible(memory+":not(:checked)");
  await until("legacy profile loaded",()=>checks.length>0);
  assert.deepEqual(checks.at(-1),{version:0,enabled:false});
  for(const resourceMemory of [true,false]){
    const before=changes.length;
    await click(memory);
    await visible("[data-feedback-apply]");
    assert.equal(approvals.length,before,"Only ask for confirmation after saving");
    assert.equal(changes.length,before,"Do not enable or revoke memory before saving");
    await click("[data-feedback-apply]");
    await until("saved resource permission",()=>changes.length===before+1);
    assert.deepEqual(changes.at(-1),{enabled:true,habits:true,memory:true,resourceMemory});
    // Room36 reloads its panel after saving. Require a fresh status response
    // and a re-enabled switch, not merely the optimistic draft in the DOM.
    await until("confirmed saved resource permission",()=>checks.at(-1)?.version===before+1);
    assert.equal(checks.at(-1).enabled,resourceMemory);
    assert.deepEqual(approvals,["feedbackConsent"],"Only opting in requires confirmation");
    await visible(memory+(resourceMemory?":checked":":not(:checked)"));
    await until("finished saving",()=>js(()=>!document.querySelector("[data-feedback-apply]")));
  }
  console.log("PASS independent resource permission, guided request and six modules, ephemeral blocked and loaded guests, full feedback order, nested drafts, focus return and consent");
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(err=>{console.error(err.message);app.exit(1)});
