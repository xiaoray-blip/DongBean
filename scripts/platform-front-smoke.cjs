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
  assert.match(path.basename(real),/^dongbean-platform-[\w-]{6}$/);
  assert.equal(path.resolve(dir),real);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  assert.ok(fs.existsSync(entry),"Build the desktop renderer first");
  const dist=process.env.ELECTRON_OVERRIDE_DIST_PATH||path.join(root,"node_modules","electron","dist");
  const exe=path.join(dist,process.platform==="win32"?"electron.exe":process.platform==="darwin"?"Electron.app/Contents/MacOS/Electron":"electron");
  assert.ok(fs.existsSync(exe),"Install Electron before running the offline smoke test");
  const sandbox=checked(fs.mkdtempSync(path.join(tmp,"dongbean-platform-")));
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
const js=(fn,...args)=>{
  const probe=new Error("Renderer probe");
  return win.webContents.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")").catch(()=>{
    // Electron strips the renderer stack. Retain the caller, never the material.
    throw probe;
  });
};

async function until(name,probe){
  for(let i=0;i<175;i++){
    if(await probe())return;
    await delay(60);
  }
  throw Error("Timed out at "+name+" (module requests "+requests.length+")");
}
const visible=(selector,text="")=>until(selector,()=>js((s,t)=>[...document.querySelectorAll(s)]
  .some(el=>el.getClientRects().length&&!el.matches(":disabled")&&el.textContent.includes(t)),selector,text));
async function click(selector,text=""){
  // The preferences dialog refreshes after mounting. Resolve and click
  // in one renderer turn. Never replay a click that was already dispatched.
  await until("click "+selector,()=>js((s,t)=>{
    const target=[...document.querySelectorAll(s)].find(n=>n.getClientRects().length&&
      !n.matches(":disabled")&&n.textContent.includes(t));
    if(!target)return false;
    target.click();
    return true;
  },selector,text));
}
async function edit(selector,value){
  await visible(selector);
  await js((s,v)=>{
    const el=[...document.querySelectorAll(s)].find(n=>n.getClientRects().length);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,v);
    el.dispatchEvent(new Event("input",{bubbles:true}));
  },selector,value);
}
const requests=[],approvals=[];
let pendingStream,roomLoad;
const training={prompts:0,once:false};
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
    op==="needContext"?{suggestions:[],trials:[],opportunities:[]}:op==="cycleStatus"?{retained:[]}:op==="status"?{boards:[],plans:[],tools:[],recent:[],software:[],files:[],resources:[],models:[],spaces:[],flows:[],apps:[],programs:[],native:[],needs:{enabled:false},services:[],memory:[],library:[],stats:{}}:op==="humanStatus"?{methods:[]}:
    op==="spaceRead"?{}:op==="continuity"?{persistence:true,missions:[]}:op==="recovery36"?{safeStart:false}:op==="feedbackCenter"?{feedback:{items:[],enabled:false}}:null;
  const agent=require(path.join(root,"release/engine/serviceAgent.cjs")).createServiceAgent();
  const center=require(path.join(root,"electron/feedbackCenter.cjs")).create({
    data,persistence:true,capabilities:require(path.join(root,"release/engine/core.cjs")).capabilities39,
    resetFeedback:()=>agent.resetFeedback(),now:()=>clock,context:()=>({learningAllowed:true,needsAllowed:true,level:4}),
    approve:async kind=>{approvals.push(kind)},save(){}
  });
  ipcMain.handle("dongbean:engine",async(_,req)=>{
    if(req.op==="voice")return voiceReply(req.action);
    if(roomLoad&&req.op==="versions"){
      roomLoad.started=true;
      await roomLoad.pause.promise;
    }
    if(req.op==="feedbackCenter")return {ok:true,feedback:await center.handle(req)};
    if(req.op!=="serviceAgent")return state(req.op);
    if(req.action==="resources")return {ok:false};
    const stream=req.action==="platform"&&req.event==="run"?pendingStream:undefined;
    const host={id:randomUUID,foreground:()=>true,sensitive:()=>false,blocked:()=>false,
      read:async op=>state(op),guard(){},feedback:async event=>center.handle(event)};
    if(stream){
      // Delay an empty inventory past the first budget of this three-step
      // plan. Only the compiled engine decides which outputs can be sent.
      host.platform={async inventory(){await delay(480);return []},run(){assert.fail("Unexpected host call")}};
      host.progress=message=>stream.messages.push(message);
      stream.request={taskId:req.taskId,version:req.version,progressId:req.progressId,allowPartial:req.allowPartial};
    }
    if(req.action==="platform"&&req.event==="studyTrain")host.confirmSyntheticTraining=async()=>{
      training.prompts++;
      const answer=training.once;
      training.once=false;
      return answer;
    };
    let result;
    try{result=await agent.handle(req,host)}
    catch(error){
      if(req.action!=="platform"||!req.event?.startsWith("study"))throw error;
      return {dongBeanRefusal:true,message:error.message};
    }
    if(stream){
      stream.receipt=result.cycle;
      await stream.release.promise;
    }
    if(req.action==="platform")requests.push({event:req.event,accepted:result.accepted,ok:result.ok,error:result.error});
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

const active="[data-module-session]:not([hidden]) ";
const moduleReady=active+"[data-generated-module]";
// Revisions are allocated across all open designs. Reopening the same task
// must not let an old view operate on a different design with revision one.
const revision=()=>js(s=>Number(document.querySelector(s).dataset.moduleVersion),moduleReady);
const atRevision=n=>active+"[data-module-version='"+n+"']";
const ask=async text=>{
  await click("[data-haven-guide]");
  await edit("[data-bean-input]",text);
  await click("[data-bean-send]");
};
// This uses the real feedback center with an isolated clock. Only the native
// confirmation dialog and the foreground state are simulated by the host.
// Exercise the real draft and preload. The fake microphone returns only
// synthetic transcripts and never requests recording permission.
const voice={pending:undefined,cancelled:0,spoken:""};
function voiceReply(action){
  if(action==="status")return voice.pending?"recording":"idle";
  if(action==="start"){
    if(voice.spoken)return voice.spoken;
    voice.pending=Promise.withResolvers();
    return voice.pending.promise;
  }
  if(action==="cancel"){voice.cancelled++;return}
  throw Error("unexpected voice action");
}
async function voiceDraft(){
  const input="[data-bean-input]";
  const panel="[data-bean-panel][open]";
  const value=()=>js(s=>document.querySelector(s)?.value,input);
  await click("[data-haven-guide]");
  await edit(input,"去掉重复的测量值，");
  const before=requests.length;
  await click("[data-bean-voice]");
  await until("transcript pending",()=>!!voice.pending);
  await click("[data-bean-hide]");
  await until("dictation cancelled",()=>voice.cancelled===1);
  voice.pending.resolve("过期的请求");
  voice.pending=undefined;
  await click("[data-haven-guide]");
  await visible(panel);
  assert.equal(await value(),"去掉重复的测量值，");
  voice.spoken="计算均值和极差，再绘制趋势图";
  await click("[data-bean-voice]");
  await until("editable voice draft",async()=>await value()==="去掉重复的测量值， "+voice.spoken);
  assert.equal(requests.slice(before).filter(r=>["design","run"].includes(r.event)).length,0);
  await click("[data-bean-send]");
  await visible(moduleReady);
  assert.equal(requests.slice(before).filter(r=>r.event==="design"&&r.ok).length,1);
  assert.equal(requests.slice(before).filter(r=>r.event==="run").length,0);
}

async function verifyCycle(){
  clock=new Date(2026,0,12,12).getTime();
  win.setSize(1080,780);
  const panel=active+"[data-module-research]";
  const early=active+"[data-module-in-progress]";
  const has=s=>js(selector=>!!document.querySelector(selector),s);
  const settings=async()=>{
    await click("[data-haven-settings]");
    await click(".hv-options button","学习与授权");
  };
  const toggle=async(key,on)=>{
    const selector="[data-feedback-option="+key+"]";
    await click(selector+(on?":not(:checked)":":checked"));
    assert.equal(data.feedback[key]===true,!on);
    await click("[data-feedback-apply]");
    await until(key,()=>data.feedback[key]===on);
    await visible(selector+(on?":checked":":not(:checked)"));
    await until("saved "+key,async()=>!await has("[data-feedback-apply]"));
  };
  await home();
  roomLoad={started:false,pause:Promise.withResolvers()};
  try{
    await settings();
    await until("room is loading",()=>roomLoad.started);
    await visible(".room36[aria-busy=true]");
    assert.equal(await has("[data-feedback-option=platformMemory]"),false,
      "Do not expose initial settings before the room snapshot is known");
  }finally{
    roomLoad.pause.resolve();roomLoad=undefined;
  }
  await toggle("platformMemory",true);
  assert.ok(!data.feedback.platformResearch);
  await toggle("platformResearch",true);
  assert.deepEqual(approvals,["feedbackConsent","feedbackConsent"]);
  await home();
  await ask("去掉重复的测量值，计算均值和极差，再绘制趋势图");
  await visible(moduleReady);

  const send=message=>win.webContents.send("dongbean:service-progress",message);
  async function staged(input,mean,previous){
    await edit(active+"[data-module-field]",input);
    const once=active+"[data-module-allow-partial]";
    assert.equal(await js(s=>document.querySelector(s).checked,once),false);
    await click(once);
    const stream=pendingStream={messages:[],release:Promise.withResolvers()};
    try{
      await click(active+"[data-module-run]");
      await until("held module reply",()=>stream.receipt);
      assert.equal(stream.messages.length,1);
      const message=stream.messages[0];
      const {taskId,version,progressId}=stream.request;
      assert.equal(stream.request.allowPartial,true);
      assert.ok(progressId&&stream.receipt.runId);
      assert.equal(taskId,await js(s=>document.querySelector(s).dataset.moduleSession,active.trim()));
      assert.equal(version,await revision());
      assert.deepEqual([message.taskId,message.version,message.progressId],[taskId,version,progressId]);
      assert.equal(message.checks.length,1);
      assert.ok(message.checks[0].verified);
      assert.deepEqual(Object.keys(message.outputs),[message.checks[0].id]);
      if(previous){
        assert.notEqual(previous.progressId,progressId);
        assert.equal(previous.taskId,taskId);
        assert.equal(previous.version,version);
        // Observe delivery through the real preload before checking that
        // the active view ignored all three mismatched messages.
        await js(()=>{
          window.received=0;
          window.unsubscribe=window.dongBeanEngine.onServiceProgress(()=>window.received++);
        });
        send(previous);
        send({...message,version:version-1});
        send({...message,taskId:randomUUID()});
        await until("stale IPC delivered",()=>js(()=>window.received===3));
        await js(async()=>{
          window.unsubscribe();delete window.received;delete window.unsubscribe;
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
        });
        assert.equal(await has(early),false);
      }
      send(message);
      await visible(early,"其余步骤仍在运行");
      await visible(early+" [data-module-result=metrics]",mean);
      assert.deepEqual(await js(s=>[...document.querySelectorAll(s+" [data-module-result]")].map(n=>n.dataset.moduleResult),early),["metrics"]);
      assert.equal(await has(active+"[data-module-outcome]"),false);
      assert.equal(await has(panel),false);
      assert.equal(await has(active+"[data-module-run]:disabled"),true);
    }finally{
      pendingStream=undefined;
      stream.release.resolve();
    }
    await visible(active+"[data-module-chart]");
    await visible(active+"[data-module-outcome=unknown]");
    assert.equal(await has(early),false);
    assert.equal(await has(active+"[data-module-partial]"),false);
    assert.equal(await js(s=>document.querySelector(s).checked,once),false);
    return stream;
  }
  const first=await staged("11\n11\n13","12");
  assert.equal(await has(panel),false);
  assert.ok(!first.receipt.canStudy);
  clock+=86400000;
  const second=await staged("21\n21\n23","22",first.messages[0]);
  assert.equal(second.receipt.canStudy,true);
  assert.notEqual(first.receipt.runId,second.receipt.runId);
  const trainWith=stream=>js(async ticket=>{
    try{await window.dongBeanEngine.dispatch({op:"serviceAgent",action:"platform",event:"studyTrain",...ticket})}
    catch(error){return error.message}
  },{taskId:stream.request.taskId,version:stream.request.version,runId:stream.receipt.runId});
  assert.match(await trainWith(first),/邀请已失效/);
  assert.equal(training.prompts,0);
  await click(panel+" > summary");
  const study=()=>click(panel+" button","运行对照实验");
  const train=()=>click(panel+" button","加入一次合成训练");
  const stop=async()=>{
    await click(panel+" button","停止并清除");
    await visible(panel+" [role=status]","已停止并清除");
    assert.equal(await has(panel+" li"),false);
    assert.ok(requests.findLast(r=>r.event==="studyStop")?.ok);
  };
  await study();
  await visible(panel+" [role=status]","本轮已结束");
  await visible(panel+" li","独立对照");
  await visible(panel+" li","小型分类器训练 · 第 1 轮 · 未授权");
  assert.equal(training.prompts,0);
  await stop();
  await train();
  await visible(panel+" [role=status]","未取得研究所需的授权");
  assert.equal(training.prompts,1);
  assert.equal(await has(panel+" li"),false);
  training.once=true;
  await train();
  await visible(panel+" [role=status]","本轮已结束");
  await visible(panel+" li","小型分类器训练 · 第 1 轮 · 样例验证通过");
  assert.equal(training.prompts,2);
  await stop();
  await study();
  await visible(panel+" [role=status]","研究中");
  await stop();
  await visible(active+"[data-module-outcome=unknown]");
  await visible(active+"[data-module-chart]");
  // Keeping the structure briefly disables the form. It must not dispose a
  // completed study. Hold inventory on the next click so an erroneous
  // unmount-triggered stop would reliably beat the host's one-time handoff.
  await study();
  await visible(panel+" [role=status]","本轮已结束");
  const start=requests.length;
  await click(active+"[data-module-keep]");
  await visible(active+"[role=status]","复用");
  assert.equal(requests.slice(start).some(r=>r.event==="studyStop"),false,"saving discarded the finished study");
  await visible(panel+" [role=status]","本轮已结束");
  const again=pendingStream={messages:[],release:Promise.withResolvers()};
  try{
    await click(active+"[data-module-run]");
    await until("held research handoff",()=>again.receipt);
    assert.equal(requests.slice(start).some(r=>r.event==="studyStop"),false,"running discarded the finished study");
    assert.notEqual(again.receipt.runId,second.receipt.runId);
    assert.ok(again.receipt.researchReturn?.workflow||again.receipt.researchReturn?.ranking,
      "expected a rechecked study proposal on the next run");
  }finally{
    pendingStream=undefined;
    again.release.resolve();
  }
  await visible(active+"[data-module-outcome=unknown]");
  await visible(active+"[data-module-outcome=unknown]","复验");
  await click(active+"[data-module-run]");
  await until("next run completed",()=>requests.slice(start).filter(r=>r.event==="run"&&r.ok).length===2);
  await visible(active+"[data-module-outcome=unknown]");
  assert.equal(await js(s=>document.querySelector(s).textContent.includes("工作流复验通过"),
    active+"[data-module-outcome=unknown]"),false);
  assert.match(await trainWith(again),/邀请已失效/);
  assert.equal(training.prompts,2);
  assert.equal(data.feedback.includePreferences,false);
  assert.deepEqual(data.examples,[]);
  await click("[data-module-minimize]");
  await settings();
  await toggle("platformResearch",false);
  assert.equal(data.feedback.platformMemory,true);
  assert.match(await trainWith(second),/邀请已失效/);
  assert.equal(training.prompts,2);
  assert.doesNotMatch(JSON.stringify(data.feedback.platformHistory),/research/);
  console.log("PASS staged desktop results, stale messages, study, one-time training consent and revocation");
}

async function run(){
  await setup();
  if(process.env.TEST_COACH==="yes")return require("./platform-coach-smoke.cjs")({win,js,until,visible,click,edit,active,ask,requests,approvals,data,home});
  await voiceDraft();
  const has=selector=>js(s=>!!document.querySelector(s),active+selector);
  const verdicts=()=>requests.filter(r=>["satisfied","unsatisfied"].includes(r.event)&&r.ok).map(r=>r.event);
  const partial=active+"[data-module-allow-partial]";
  assert.equal(await js(s=>document.querySelector(s).checked,partial),false);
  // Only the chart exceeds its limit. Its upstream list must stay hidden,
  // while the separate summary may be shown with explicit permission.
  await edit(active+"[data-module-field]",Array.from({length:2501},(_,i)=>i+1).join("\n"));
  await click(active+"[data-module-run]");
  await visible(active+"[role=alert]","未完成");
  assert.equal(await has("[data-module-result]"),false);
  await click(partial);
  await click(active+"[data-module-run]");
  await visible(active+"[data-module-partial]","未全部完成");
  await visible(active+"[role=alert]","未完成");
  await visible(active+"[data-module-result=metrics]","2501");
  assert.deepEqual(await js(s=>[...document.querySelectorAll(s+"[data-module-result]")].map(n=>n.dataset.moduleResult),active),["metrics"]);
  assert.equal(await has("[data-module-outcome]"),false);
  assert.equal(await js(s=>document.querySelector(s).checked,partial),false);
  // Offscreen test. The host also checks focus in the real desktop.
  const opt=active+"[data-module-precompute]";
  assert.equal(await js(s=>document.querySelector(s).checked,opt),false);
  await js(()=>Object.defineProperty(document,"hasFocus",{configurable:true,value:()=>true})&&true);
  await click(opt);
  await edit(active+"[data-module-field]","2\n2\n4\n6");
  await until("idle preview",()=>requests.some(r=>r.event==="precompute"&&r.accepted));
  assert.equal(await has("[data-module-result=metrics]"),false);
  await js(()=>delete document.hasFocus);
  const count=requests.length;
  await click(opt);
  await until("withdraw preview",()=>requests.slice(count).some(r=>r.event==="discard"&&r.ok));
  await click(active+"[data-module-run]");
  await visible(active+"[data-module-result=metrics]","4");
  await visible(active+"[data-module-chart]");
  assert.equal(await has("[data-module-partial]"),false);
  await visible(active+"[data-module-outcome=unknown]","结果核验通过");
  assert.equal(await has("[data-module-cycle][open]"),false);
  await click(active+"[data-module-cycle] > summary");
  const receipt=await js(s=>document.querySelector(s).textContent,active+"[data-module-cycle][open]");
  for(const key of ["复用","准备","耗时","首次响应预算","总预算","本地研究"])assert.ok(receipt.includes(key));
  assert.deepEqual(verdicts(),[]);
  await click(active+"[data-module-satisfied]");
  await visible(active+"[data-module-outcome=met]");
  assert.deepEqual(verdicts(),["satisfied"]);
  assert.equal(await has("[data-module-unsatisfied]"),false);
  await click(active+"[data-module-result=list] input[type=checkbox]");
  await edit(active+"[data-module-field]","4\n5\n6");
  assert.equal(await has("[data-module-outcome]"),false);
  assert.equal(await js(s=>!!document.querySelector(s+"[data-module-chart]"),active),false);
  await click(active+"[data-module-run]");
  await visible(active+"[data-module-chart]");
  assert.equal(await js(s=>document.querySelector(s+"[data-module-result=list] input").checked,active),false);
  await visible(active+"[data-module-outcome=unknown]");
  await click(active+"[data-module-unsatisfied]");
  await visible(active+"[data-module-outcome=unmet]");
  await until("revision focus",()=>js(()=>document.activeElement?.hasAttribute("data-module-revision")));
  assert.deepEqual(verdicts(),["satisfied","unsatisfied"]);
  assert.equal(await has("[data-module-satisfied]"),false);
  const initial=await revision();
  assert.ok(initial>0);
  await edit(active+"[data-module-revision]","再给结果加上编号");
  await click(active+"[data-module-revise]");
  await visible(atRevision(initial+1));
  assert.equal(await has("[data-module-outcome]"),false);
  await edit(active+"[data-module-field]","100");
  await click(active+"[data-module-undo]");
  await visible(active+"[data-module-confirm-undo]");
  assert.equal(await js(s=>document.querySelector(s+"[data-module-field]").value,active),"100");
  await click(active+"[data-module-confirm-undo]");
  await visible(atRevision(initial+2));
  await visible(active+"[data-module-chart]");
  assert.equal(await has("[data-module-outcome]"),false);
  assert.equal(await js(s=>document.querySelector(s+"[data-module-field]").value,active),"4\n5\n6");
  await click(active+"[data-module-edit]");
  await edit(active+"[data-module-label]","计量明细");
  await click(active+"[data-module-apply]");
  await visible(atRevision(initial+3),"计量明细");
  assert.equal(await js(s=>document.querySelector(s+"[data-module-field]").value,active),"4\n5\n6");
  await click(active+"[data-module-keep]");
  await visible(active+"[role=status]","复用");
  await click("[data-module-saved]");
  await click("[data-module-load]");
  await visible(moduleReady,"计量明细");
  assert.equal(await js(s=>document.querySelector(s+"[data-module-field]").value,active),"");
  await click("[data-module-minimize]");
  await ask("建立一份植物观测单，记录品种、株高、日期、备注并汇总");
  await visible(moduleReady,"株高");
  for(const [i,v] of ["样本一","12","2026-01-01",""].entries()){
    if(v)await edit(active+".gm-fields > label:nth-child("+(i+1)+") [data-module-field]",v);
  }
  await click(active+"[data-module-add-row]");
  await click(active+"[data-module-run]");
  await visible(active+"[data-module-result=table]","样本一");
  win.setSize(380,690);
  await until("narrow",()=>js(()=>innerWidth<430));
  await click(active+"[data-module-cycle] > summary");
  assert.equal(await js(s=>{const node=document.querySelector(s);return node.scrollWidth<=node.clientWidth+1},active.trim()),true);
  await edit(active+"[data-module-field]","样本二");
  assert.equal(await has("[data-module-outcome]"),false);
  await click(active+"[data-module-forward]");
  await visible(active+"[data-module-goal]");
  assert.ok(await js(s=>document.querySelector(s+"[data-module-source]").value.includes("样本一"),active));
  await click("[data-module-saved]");
  await click("[data-module-forget]");
  await click("[data-module-confirm-forget]");
  await visible("[data-module-collection]","已移除");
  assert.equal(requests.filter(r=>r.event==="run"&&r.ok).length,3);
  await home();
  await ask("帮我整理清单");
  await edit("[data-service-input]","A\n17\n19\n17\nZ");
  const control=()=>js(()=>window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyJ",ctrlKey:true,cancelable:true})));
  await js(()=>{const el=document.querySelector("[data-service-input]");el.focus();el.setSelectionRange(2,10)});
  await control();
  await click("[data-bean-attach]");
  await edit("[data-bean-input]","去掉重复的测量值，计算均值和极差，再绘制趋势图");
  await click("[data-bean-send]");
  await visible(moduleReady);
  const value=()=>js(s=>document.querySelector(s+"[data-module-field]").value,active);
  assert.equal(await value(),"17\n19\n17");
  await click(active+"[data-module-run]");
  await visible(active+"[data-module-chart]");
  await control();
  const attached=await revision();
  assert.ok(attached>initial+3);
  await edit("[data-bean-input]","再加上编号");
  await click("[data-bean-send]");
  await visible(atRevision(attached+1));
  assert.equal(await has("[data-module-outcome]"),false);
  assert.equal(await value(),"17\n19\n17");
  await click(active+"[data-module-result=list] [data-module-forward]");
  await edit(active+"[data-module-goal]","计算均值和极差");
  await click(active+"[data-module-plan]");
  await visible(moduleReady);
  await click(active+"[data-module-run]");
  await visible(active+"[data-module-result=metrics]","18");
  await click("[data-module-close]");
  await click("[data-module-discard]");
  await visible(atRevision(attached+1));
  await click(active+"[data-module-run]");
  await visible(active+"[data-module-result=metrics]","18");
  assert.ok(requests.filter(r=>r.event==="run").at(-1)?.ok);
  await click("[data-module-minimize]");
  assert.equal(await js(()=>document.querySelector("[data-service-input]").value),"A\n17\n19\n17\nZ");
  await click("[data-service-run]");
  await visible("[data-agent-route=create]");
  await home();
  await click("[data-haven-guide]");
  await visible("[data-bean-panel][open]");
  await js(()=>{
    const dt=new DataTransfer();
    dt.items.add(new File(["1\n1\n5"],"sample.txt",{type:"text/plain"}));
    document.querySelector("[data-bean-panel]").dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));
  });
  await visible("[data-bean-material]");
  await edit("[data-bean-input]","去掉重复的测量值并计算均值，再存入资料库");
  await click("[data-module-launch]");
  await visible(active+"[data-module-attachment]");
  const source=()=>js(s=>document.querySelector(s+"[data-module-source]").value,active);
  assert.equal(await source(),"");
  await click(active+"[data-module-attachment]");
  await until("preview",async()=>await source()==="1\n1\n5");
  await click(active+"[data-module-plan]");
  await visible(moduleReady);
  assert.equal(await value(),"1\n1\n5");
  await click(active+"[data-module-run]");
  await visible(active+"[data-module-result=metrics]","3");
  await click(active+"[data-module-handoff=resource]");
  await visible("[data-module-original=files] [data-return-platform]");
  await click("[data-module-original=files] [data-return-platform]");
  await visible(active+"[data-module-result=metrics]","3");
  assert.equal(await value(),"1\n1\n5");
  await verifyCycle();
  console.log("platform front smoke passed");
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(async e=>{
  console.error(e.stack||e.message,requests.slice(-5));
  if(win)console.error(await js(()=>[...document.querySelectorAll("[data-module-session]:not([hidden]) [role=alert],[data-module-clarify]")]
    .map(n=>n.textContent.slice(0,120))).catch(()=>[]));
  app.exit(1);
});
