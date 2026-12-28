"use strict";
// Run after npm run build:desktop. Every run creates a fresh, disposable user profile.
// DONGBEAN_QA_SCREENSHOTS optionally names a local output directory for screenshots.
// Real file renderer, preload, IPC, engine, OS key storage and encrypted SQLite.
// No microphone, third-party application, network, model or training grant is requested.
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const {setTimeout:delay}=require("node:timers/promises");
const {pathToFileURL}=require("node:url");

const root=path.resolve(__dirname,"..");
const entry=path.join(root,"dist","index.html");
const temp=fs.realpathSync.native(os.tmpdir());
const checkedFolder=value=>{
  const dir=fs.realpathSync.native(value);
  assert.equal(path.dirname(dir),temp);
  assert.match(path.basename(dir),/^dongbean-desktop36-[A-Za-z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(dir).isSymbolicLink(),false);
  return dir;
};
if(!process.versions.electron){
  assert.ok(fs.existsSync(entry)&&fs.existsSync(path.join(root,"release/engine/engine.cjs")),
    "Build the desktop and engine before running this test.");
  const profile=checkedFolder(fs.mkdtempSync(path.join(temp,"dongbean-desktop36-")));
  const env={...process.env};
  for(const key of ["ELECTRON_RUN_AS_NODE","NODE_OPTIONS","DONGBEAN_MODEL","DONGBEAN_PYTHON"])delete env[key];
  if(env.DONGBEAN_QA_SCREENSHOTS)env.DONGBEAN_QA_SCREENSHOTS=path.resolve(env.DONGBEAN_QA_SCREENSHOTS);
  try{
    const result=spawnSync(require("electron"),[__filename,profile],{cwd:root,env,timeout:85000,windowsHide:true,stdio:"inherit"});
    if(result.error)throw result.error;
    assert.equal(result.status,0,"Clean-profile desktop run failed");
  }finally{
    fs.rmSync(checkedFolder(profile),{recursive:true,force:true,maxRetries:8,retryDelay:150});
  }
  return;
}

const {app,BrowserWindow,session,ipcMain,safeStorage}=require("electron");
const profile=checkedFolder(process.argv[2]);
app.setPath("userData",profile);app.setPath("sessionData",profile);
app.disableHardwareAcceleration();
app.enableSandbox();
app.on("window-all-closed",()=>{});
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("force-device-scale-factor","1");

const policy=require("../electron/homeSession.cjs");
const documentURL=pathToFileURL(entry).href;
const captureDir=process.env.DONGBEAN_QA_SCREENSHOTS;
const diagnostics=[];
let win,bridge;
const js=source=>win.webContents.executeJavaScript(source);
const invoke=(op,args={})=>js("window.dongBeanEngine.dispatch("+JSON.stringify({...args,op})+")");
const denyDialog=async()=>{
  diagnostics.push("Unexpected native permission prompt");
  return {response:0,canceled:true,filePaths:[]};
};
async function waitFor(label,probe,ms=5500){
  const start=Date.now();
  do{
    if(await probe())return;
    await delay(65);
  }while(Date.now()-start<ms);
  throw Error("Timed out: "+label);
}
const query=(selector,text="")=>"Array.from(document.querySelectorAll("+JSON.stringify(selector)+
  ")).find(el=>el.getClientRects().length&&!el.disabled&&(!"+JSON.stringify(text)+"||el.textContent.trim()==="+JSON.stringify(text)+"))";
const visible=(s,t)=>js("Boolean("+query(s,t)+")");
const waitUI=(s,t)=>waitFor(t||s,()=>visible(s,t));
async function click(s,t){
  await waitUI(s,t);
  await js(query(s,t)+".click()");
  await delay(120);
}
async function type(s,value){
  await waitUI(s);
  await js("((el)=>{el.focus();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,"+
    JSON.stringify(value)+");el.dispatchEvent(new Event('input',{bubbles:true}));})("+query(s)+")");
  await delay(80);
}
async function approve(){
  await click("dialog[open]:has(.d36-review) footer .d36-go");
  await waitFor("review closes",async()=>!(await visible("dialog[open] .d36-review")));
}
async function closePanel(){
  await click('dialog[open] .d36-modal-head button[aria-label="关闭"]');
  await waitFor("close panel",async()=>!(await visible("dialog[open]")));
}
async function capture(name){
  if(!captureDir)return;
  fs.mkdirSync(captureDir,{recursive:true});
  await delay(300);
  const image=await win.webContents.capturePage();
  assert.ok(!image.isEmpty());
  fs.writeFileSync(path.join(captureDir,"desktop36-"+name+".png"),image.toPNG());
}
async function openApp(guide=true){
  await win.loadURL(documentURL);
  assert.equal(await js("typeof require"),"undefined");
  assert.equal(await js("typeof window.dongBeanEngine?.dispatch"),"function");
  await waitUI("[data-arrival-skip],[data-haven-settings]");
  if(await visible("[data-arrival-skip]"))await click("[data-arrival-skip]");
  await waitUI("[data-haven-settings]");
  assert.equal(await visible("[data-open=apps],[data-cell],.d36-quick,.d36-cell"),false,
    "first launch must not present a default tool collection");
  await click("[data-haven-settings]");
  await click("[data-haven-sheet=options] button","我的工作区");
  if(guide){
    await waitUI("[data-nav37=guide]");
    assert.equal(await js("document.querySelectorAll('.d36-lake').length"),0,"first launch still renders the landscape");
    await click("[data-nav37=guide]");
  }
}
async function showCanvas(){
  await waitUI("[data-desk-view=canvas],[data-view-canvas]");
  if(await visible("[data-view-canvas]"))await click("[data-view-canvas]");
  await waitUI("[data-desk-view=canvas]");
  if(await visible("[data-board-tools][aria-expanded=false]"))await click("[data-board-tools]");
}
async function editPersonalFlow(titles){
  await click("[data-open=home]");
  await click("[data-nav37=guide]");
  const before=await invoke("status");
  const original=before.plans.find(p=>p.name===titles[0]);
  assert.ok(original?.board);
  const target=".f36-existing [data-edit-board="+JSON.stringify(original.board)+"]";
  await click(target);
  await waitUI("[data-flow-title]");
  assert.equal(await js(query("[data-flow-title]")+".value"),titles[0]);
  const revised="更新后的清晨研读",time="08:35";
  await type("[data-flow-title]",revised);
  await type(".f36-editor input[type=time]",time);
  await capture("edit-flow");
  await click("[data-setup=review]");
  await click("[data-do=meet]");
  await waitUI("dialog[open] .d36-go");
  const pending=await invoke("status");
  assert.deepEqual(pending.plans,before.plans);
  assert.deepEqual(pending.day.moments,before.day.moments);
  assert.deepEqual(pending.boards,before.boards);
  await approve();
  await showCanvas();
  await waitUI("[data-open=apps]");
  const ids=items=>items.map(v=>v.id).sort();
  function verifyEdit(after){
    assert.deepEqual(ids(after.plans),ids(before.plans),"editing duplicated or replaced a workflow");
    assert.deepEqual(ids(after.boards),ids(before.boards),"editing duplicated or replaced a board");
    assert.deepEqual(ids(after.day.moments),ids(before.day.moments),"editing created duplicate times");
    const plan=after.plans.find(p=>p.id===original.id);
    assert.equal(plan.name,revised);
    assert.equal(plan.board,original.board);
    assert.equal(after.boards.find(b=>b.id===plan.board).name,revised);
    const moment=after.day.moments.find(m=>m.id===plan.board);
    assert.equal(moment.title,revised);assert.equal(moment.at,time);
    for(const name of titles.slice(1)){
      const other=before.plans.find(p=>p.name===name);
      assert.deepEqual(after.plans.find(p=>p.id===other.id),other);
      assert.deepEqual(after.boards.find(b=>b.id===other.board),before.boards.find(b=>b.id===other.board));
      assert.deepEqual(after.day.moments.find(m=>m.id===other.board),before.day.moments.find(m=>m.id===other.board));
    }
  }
  verifyEdit(await invoke("status"));
  bridge.bind(win,documentURL);
  await openApp(false);
  await waitUI("[data-open=apps]");
  verifyEdit(await invoke("status"));
  console.log("PASS personalized workflow edit, time change, stable links and unrelated plans after restart");
}
const story37="#first36-story",question37="#meet37-question";
const turns37=()=>js("Array.from(document.querySelectorAll('[data-turn37]'),el=>el.textContent.trim())");
const prompt37=()=>js(query(question37)+".textContent.trim()");
async function answer37(text){
  const index=(await turns37()).length;
  await type(story37,text);
  await click("[data-do=interpret]");
  await waitFor("new conversation turn",async()=>(await turns37()).length===index+1);
  const latest=(await turns37())[index];
  assert.ok(latest.includes(text.replace(/[。！？]+$/u,"")),"the answer must appear in the conversation");
  assert.equal(await js(query(story37)+".value"),"");
  assert.equal(await js("document.querySelectorAll('[data-flow-title],select[aria-label^=步骤工具]').length"),0,
    "workflow editing must wait for the user to choose it");
}
async function appSearch37(){
  const search=".s37-main .s37-search input",pad=".s37-main [data-launch37=pad]",dev=".s37-main [data-launch37=dev]";
  await waitUI(search);
  await waitUI(pad);
  await waitUI(dev);
  assert.equal(await js("document.querySelectorAll('.s37-main .d36-lake').length"),0,"app catalog still renders the landscape");
  await type(search,"手记");
  await waitFor("filtered apps",async()=>await visible(pad)&&!(await visible(dev)));
  await capture("app-search");
  await type(search,"");
  await waitUI(dev);
  await waitUI(pad);
  const status=await invoke("status");
  assert.equal(status.boards.length+status.plans.length,0,"browsing the app catalog created a space");
}
async function interruptGuide37(){
  // Isolate this temporary board from the blank and personalized profile tests.
  bridge.bind(win,documentURL);
  await openApp();
  await waitUI(question37);
  assert.equal((await invoke("status")).boards.length,0);
  await answer37("不知道");
  const history=await turns37(),prompt=await prompt37();
  assert.equal(history.length,1);
  await click(".s37-main [data-launch37=pad]");
  await showCanvas();
  await waitUI("textarea.d36-note");
  await click("button.d36-brand");
  await waitUI(".s37-main");
  await waitUI(question37);
  assert.equal(await prompt37(),prompt,"returning from a note restarted the guide");
  assert.deepEqual(await turns37(),history,"returning from a note lost the conversation");
  if(!await visible("[data-turn37]"))await click(".meet37-log-toggle");
  await waitUI("[data-turn37]");
  await capture("return-from-pad");
  assert.equal((await invoke("continuity")).persistence,false);
  await delay(680);
  console.log("PASS app catalog filter and conversation preserved while opening a note");
}
async function compactIntro37(){
  await appSearch37();
  const [width,height]=win.getContentSize();
  async function verifySize(){
    await waitUI("button.meet37-avatar");
    await waitUI("p#meet37-question");
    const size=await js(`(()=>{
      const q=document.querySelector("#meet37-question");
      const panel=document.querySelector(".meet37-chat").getBoundingClientRect();
      return {font:parseFloat(getComputedStyle(q).fontSize),panel:panel.width,
        fits:panel.left>=-1&&panel.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1};
    })()`);
    assert.ok(size.font>0&&size.font<=16,"first question is too large: "+size.font+"px");
    assert.ok(size.panel>0&&size.panel<=460,"first panel is too wide: "+size.panel+"px");
    assert.ok(size.fits,"first panel escapes the viewport");
  }
  async function resize(w,h){
    win.setContentSize(w,h);
    await waitFor("resize first-run viewport",()=>js("Math.abs(innerWidth-"+w+")<=2&&Math.abs(innerHeight-"+h+")<=2"));
    await delay(200);
  }
  await verifySize();
  try{
    await resize(960,640);
    await verifySize();
    await capture("welcome-narrow");
  }finally{
    await resize(width,height);
  }
  await verifySize();
}
async function foldDraft37(){
  const draft="先想想最近一次的事",history=await turns37(),question=await prompt37();
  assert.ok(history.length>0,"test folding with an existing turn");
  const before=await invoke("status"),space=await invoke("spaceRead");
  async function unchanged(){
    const after=await invoke("status");
    for(const key of ["boards","plans","day","alias","identity","skills","resources","memory","entries","learn","needs"])
      assert.deepEqual(after[key],before[key],"folding changed "+key);
    assert.deepEqual(await invoke("spaceRead"),space);
    assert.equal((await invoke("continuity")).persistence,false);
    assert.equal(await js("JSON.stringify([localStorage,sessionStorage]).includes("+JSON.stringify(draft)+")"),false);
    for(const name of ["enabled.bin","profile-v3.sqlite"])assert(!fs.existsSync(path.join(profile,"continuity-v3",name)));
  }
  await type(story37,draft);
  await click("[data-do=fold37]");
  await waitUI(".meet37 [data-do=resume37]");
  await waitFor("only resume remains",()=>js(`!Array.from(document.querySelectorAll(
    '.meet37 :is(button,textarea,input,select,[role=button],#meet37-question,.meet37-chat)'
  )).some(el=>el.getClientRects().length&&getComputedStyle(el).visibility==="visible"&&!el.closest("[data-do=resume37]"))`));
  await waitUI(".s37-main");
  await waitUI(".s37-main [data-launch37=pad]");
  await capture("folded");
  await unchanged();
  await click("[data-do=resume37]");
  await waitUI(story37);
  await waitUI(question37);
  assert.equal(await js(query(story37)+".value"),draft,"unsent answer lost on resume");
  assert.equal(await prompt37(),question);
  assert.deepEqual(await turns37(),history);
  await unchanged();
  await type(story37,"");
  console.log("PASS compact welcome at two widths and reversible folding without writing the draft");
}
async function uncertain37(){
  const initial=await prompt37();
  await answer37("不知道");
  const followup=await prompt37();
  assert.ok(followup&&followup!==initial,"uncertainty should lead to a different, simpler question");
  assert.equal(await visible(".meet37-proposal [data-plan37]"),false);
  await capture("uncertain");
  await foldDraft37();
  await click("[data-do=undo-turn]");
  await waitFor("undo one answer",async()=>(await turns37()).length===0);
  assert.equal(await prompt37(),initial);
  assert.equal(await js(query(story37)+".value"),"");
}
async function autoProposal37(){
  const before=await invoke("status"),space=await invoke("spaceRead");
  const marker="QA37_PRIVATE_MARKER";
  async function noChanges(){
    const now=await invoke("status");
    for(const key of ["boards","plans","day","identity","alias","learn","memory","entries","needs","resources","skills"])
      assert.deepEqual(now[key],before[key],"unconfirmed change to "+key);
    assert.deepEqual(await invoke("spaceRead"),space);
    const info=await invoke("continuity");
    assert(!info.persistence&&!info.training&&!info.online&&!info.handoff);
    for(const name of ["enabled.bin","profile-v3.sqlite"])
      assert(!fs.existsSync(path.join(profile,"continuity-v3",name)),"unexpected local profile write");
    assert.equal(await js("JSON.stringify([document.body.innerText,localStorage,sessionStorage]).includes("+JSON.stringify(marker)+")"),false,
      "sensitive input leaked into conversation, proposal or browser storage");
  }
  await answer37("工作日晚上写代码");
  assert.match(await prompt37(),/顺手|还常|接着/);
  await answer37("就这一件");
  const weekend=await prompt37(),prior=await turns37();
  assert.match(weekend,/周末|休息/);
  await type(story37,"测试验证码 "+marker);
  await click("[data-do=interpret]");
  await waitUI(".meet37-status");
  assert.match(await js(query(".meet37-status")+".textContent"),/私人|敏感/);
  assert.equal(await js(query(story37)+".value"),"");
  assert.deepEqual(await turns37(),prior,"sensitive input must not consume a turn");
  assert.equal(await prompt37(),weekend);
  await noChanges();
  await answer37("下棋");
  assert.match(await prompt37(),/麻烦|费事|不顺手/);
  await answer37("目前挺顺手");
  assert.match(await prompt37(),/桌面|喜欢|安静/);
  assert.equal(await visible(".meet37-proposal"),false);
  await answer37("安静一点就好");
  await waitUI("[data-do=review37]");
  const history=await turns37();
  assert.equal(history.length,5);
  const proposal=()=>js("Array.from(document.querySelectorAll('.meet37-proposal [data-plan37]'),el=>el.textContent)");
  const cards=await proposal();
  assert.equal(cards.length,2);
  assert.match(cards[0],/工作日.*写代码/);
  assert.match(cards[1],/周末.*下棋/);
  assert.match(await js(query(".meet37-summary")+".textContent"),/安静/);
  await noChanges();
  await capture("automatic-proposal");
  await click("[data-do=review37]");
  await waitUI("[data-do=meet]");
  const review=await js("Array.from(document.querySelectorAll('.f36-preview'),el=>el.textContent)");
  assert.equal(review.length,2);
  assert.match(review[0],/工作日.*写代码/);
  assert.match(review[1],/周末.*下棋/);
  assert.equal(await js("document.querySelectorAll('.f36-prefs input[type=checkbox]:checked').length"),0);
  await noChanges();
  await capture("automatic-review");
  await click(".first36 footer button","回到对话");
  await waitUI("[data-do=review37]");
  assert.deepEqual(await turns37(),history);
  assert.deepEqual(await proposal(),cards);
  await noChanges();
  console.log("PASS automatic follow-ups, sensitive reply exclusion, weekend context, quiet proposal and read-only review roundtrip");
}
async function discuss37(blank){
  const initial=await prompt37();
  await answer37("我一般先阅读论文");
  const followup=await prompt37();
  assert.notEqual(followup,initial);
  assert.match(followup,/几点|时候|时段|时间|多久|哪会儿|哪天|上午|早上|作息/);
  await capture("conversation");
  await answer37("工作日上午九点");
  await answer37("下午两点写代码，周末下棋。");
  assert.equal((await turns37()).length,3);
  await capture("conversation-complete");
  await click("[data-do=propose]");
  const proposal=".meet37-proposal [data-plan37]";
  await waitFor("three proposal cards",()=>js("document.querySelectorAll("+JSON.stringify(proposal)+").length===3"));
  const cards=await js("Array.from(document.querySelectorAll("+JSON.stringify(proposal)+"),el=>el.textContent)");
  for(const [i,label] of ["阅读论文","写代码","下棋"].entries())assert.ok(cards[i].includes(label),label);
  const proposed=await invoke("status");
  for(const key of ["boards","plans","day","identity","alias","learn","memory","needs"])assert.deepEqual(proposed[key],blank[key],key);
  assert.equal((await invoke("continuity")).persistence,false);
  await capture("proposal");
  await click("[data-do=customize]");
}
async function testUI(){
  const welcome=story37,note="textarea.d36-note";
  await openApp();
  await waitUI(welcome);
  assert.equal(await js("Array.from(document.querySelectorAll('[data-cell],.d36-quick,.d36-cell')).some(el=>el.getClientRects().length>0)"),false,
    "first launch must not present a default tool collection");
  await waitUI(question37);
  assert.ok((await prompt37()).length>0);
  assert.equal((await turns37()).length,0);
  assert.equal(await js("document.querySelectorAll('[data-flow-title],select[aria-label^=步骤工具]').length"),0);
  await capture("welcome");
  await compactIntro37();
  await uncertain37();
  await click(".f36-skip");
  await waitUI("[data-nav37=guide]");
  await waitFor("empty session saved",async()=>(await invoke("spaceRead")).space?.first===false);
  assert.equal(await visible("[data-cell],.d36-quick,.d36-cell,.d36-myflows"),false);
  assert.equal((await invoke("continuity")).persistence,false);
  await capture("blank-desktop");
  await interruptGuide37();
  bridge.bind(win,documentURL);
  await openApp();
  await waitUI(question37);
  await autoProposal37();
  bridge.bind(win,documentURL);
  await openApp();
  await waitUI(welcome);
  const blank=await invoke("status");
  assert.equal(blank.boards.length+blank.plans.length,0);
  assert.equal(blank.needs.enabled,false);assert.equal(blank.memory,false);
  await discuss37(blank);
  await waitFor("three editable workflows",()=>js("document.querySelectorAll('[data-flow-title]:not(:disabled):not([readonly])').length===3"));
  await type("[data-flow-title]","我的清晨研读");
  const titles=await js("Array.from(document.querySelectorAll('[data-flow-title]'),e=>e.value.trim())");
  assert.equal(titles[0],"我的清晨研读");
  assert.ok(titles.every(Boolean)&&new Set(titles).size===3);
  await capture("personal-flows");
  await click("[data-setup=look]");
  await click("[data-look=mist]");
  await click("[data-look=blue]");
  await type("#first36-alias","小梨");
  await capture("personal-look");
  await click("[data-setup=preferences]");
  await click(".f36-prefs button","继续上次");
  await waitUI("#first36-dock");
  assert.equal(await js(query("#first36-dock")+".checked"),false);
  await click("#first36-dock");
  await click("[data-setup=review]");
  await click("[data-do=meet]");
  await waitUI("dialog[open] .d36-go");
  const pending=await invoke("status");
  assert.equal(pending.boards.length+pending.plans.length,0,"guide must only preview changes");
  assert.equal(pending.alias,blank.alias);assert.deepEqual(pending.identity,blank.identity);
  await capture("guide");
  await approve();
  await showCanvas();
  await waitUI("[data-open=apps]");
  const start=await invoke("status");
  const moments=titles.map(title=>start.day.moments.find(m=>m.title===title));
  assert.equal(moments[0].day,1);assert.equal(moments[0].at,"09:00");
  assert.equal(moments[1].at,"14:00");assert.equal(moments[2].day,2);
  assert.equal(start.alias,"小梨");
  assert.equal(start.identity.hair,"mist");assert.equal(start.identity.eyes,"blue");
  for(const title of titles){
    const plan=start.plans.find(p=>p.name===title);
    assert.ok(plan&&start.boards.some(b=>b.name===title&&b.id===plan.board),"missing workflow or linked board: "+title);
  }
  for(const kind of ["library","dev","game"])assert.ok(start.boards.some(b=>b.cells.includes(kind)),kind);
  assert.equal(start.needs.enabled,false);assert.equal(start.learn,false);
  assert.equal((await invoke("continuity")).persistence,false);
  await click("[data-open=home]");
  await waitUI(".d36-myflows button");
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.d36-myflows button b'),el=>el.textContent)"),titles);
  assert.equal(await visible(".d36-quick [data-learned]"),false,"suggested apps before consent");
  await capture("personal-desktop");
  console.log("PASS uncertainty and undo, blank desktop, three-turn discovery, read-only proposals, schedule and personal preferences");

  await click("[data-open=apps]");
  await capture("apps");
  await click("[data-cell=pad]");
  await showCanvas();
  const phrase="测试记录 36 · 核对两份清单";
  await type(note,phrase);
  await delay(680);
  const current=await invoke("spaceRead");
  const id=current.space?.current||current.last;
  assert.ok(id);
  const board=await invoke("board",{board:id});
  assert.ok(Object.values(board.values).includes(phrase),"textarea must autosave to the selected board");
  await capture("workspace");
  await click("[data-cell-kind=pad] [data-resource-open]");
  await waitUI("[data-resource-guest] [data-back-editor]");
  await click("[data-resource-guest] [data-back-editor]");
  await waitUI(note);
  assert.equal(await js(query(note)+".value"),phrase,"resource roundtrip lost the unsaved session");
  assert.equal((await invoke("spaceRead")).space.current,id);
  assert.equal((await invoke("continuity")).persistence,false);
  console.log("PASS open a task resource and return with a session-only note");
  await click("[data-open=flows]");
  await waitUI("dialog[open]");
  await capture("flows");
  await closePanel();
  await click("[data-open=partner]");
  await click(".p36 > nav button","形象");
  await click(".p36-row[aria-label=脸色] button","杏仁黄");
  await click(".p36-row button","海蓝");
  await click(".p36-row button","理性");
  await capture("appearance");
  await click(".p36 button","保存偏好");
  await approve();
  assert.equal((await invoke("status")).identity.hair,"gold");
  await closePanel();
  await click("[data-open=settings]");
  await capture("settings");
  await click("button","启用本机加密档案");
  await approve();
  await waitFor("vault enabled",()=>fs.existsSync(path.join(profile,"continuity-v3","enabled.bin")));
  const db=fs.readFileSync(path.join(profile,"continuity-v3","profile-v3.sqlite"));
  assert.ok(!db.includes(Buffer.from(phrase)),"plaintext note in checkpoint");
  assert.equal((await invoke("status")).needs.enabled,false);
  console.log("PASS note editing, workflow and settings panels, encrypted vault creation");

  // Rebinding closes the old engine and opens a fresh handle with the same profile.
  bridge.bind(win,documentURL);
  await openApp(false);
  await waitUI("[data-open=apps]");
  const saved=await invoke("board",{board:id});
  assert.ok(Object.values(saved.values).includes(phrase),"reloaded board lost text");
  assert.equal((await invoke("spaceRead")).space.current,id);
  assert.equal(await visible(welcome),false,"restart should skip onboarding");
  const restarted=await invoke("status");
  assert.equal(restarted.alias,"小梨");
  assert.equal(restarted.identity.hair,"gold");
  assert.equal(restarted.identity.personality,"precise");
  assert.ok(titles.every(title=>restarted.plans.some(p=>p.name===title)));
  await capture("resume");
  await click("[data-open=settings]");
  if(restarted.level<3){
    await click("dialog[open] button","轻提示");
    await approve();
  }
  assert.ok((await invoke("status")).level>=3);
  await click("label.d36-check","从使用顺序发现需求");
  await approve();
  assert.equal((await invoke("status")).needs.enabled,true);
  await closePanel();
  const activities=["library","pad","library","pad"];
  for(const [index,kind] of activities.entries()){
    // Habit learning ignores accidental switching within five seconds (src/lib/habits.ts).
    if(index)await delay(5100);
    await click("[data-open=apps]");
    await click("[data-cell="+kind+"]");
    await waitFor("app opened",async()=>!(await visible("dialog[open]")));
    await showCanvas();
    // Opening the layout alone is not an activity. Use the matching cell.
    const cell="[data-cell-kind="+kind+"]";
    await waitUI(cell);
    await js(query(cell)+".dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse'}))");
    await delay(150);
  }
  await click("[data-open=home]");
  await waitUI(".d36-quick [data-learned=library]");
  await waitUI(".d36-quick [data-learned=pad]");
  const learnedApps=await js("Array.from(document.querySelectorAll('.d36-quick [data-learned]'),el=>el.dataset.learned).sort()");
  assert.deepEqual(learnedApps,["library","pad"],"suggestions must only reference independent apps actually used");
  await capture("learned-shortcuts");
  console.log("PASS opt-in shortcuts for recently used stand-alone activities");
  await click("[data-open=flows]");
  await waitUI(".d36-item button","试一试");
  await capture("suggestion");
  await click(".d36-item button","试一试");
  await approve();
  await click(".d36-item button","不合用");
  await waitUI(".d36-item button","试一试");
  const learned=await invoke("needs");
  assert.equal(learned.metrics.failed,1);
  assert.ok(learned.suggestions.some(s=>s.kind==="design"));
  await capture("alternative");
  await click(".d36-item button","试一试");
  await click(".d36-variants > button:nth-child(2)");
  await capture("variants");
  await approve();
  await showCanvas();
  await waitUI(".d36-cell .d36-library");
  await waitUI(".d36-cell textarea.d36-note");
  await capture("together");
  await click("[data-open=flows]");
  await click(".d36-item button","有帮助");
  await waitFor("accepted replacement",async()=>(await invoke("needs")).metrics.helped===1);
  await closePanel();
  await click("[data-open=room]");
  await waitUI("dialog[open]");
  await capture("room");
  await closePanel();
  console.log("PASS avatar persistence, approved demand discovery, rejected trial, alternative layout and explicit feedback");
  win.setContentSize(720,610);await delay(300);
  assert.ok(await js("document.documentElement.scrollWidth<=innerWidth+1"),"narrow layout overflows document");
  await capture("compact");
  win.setContentSize(1370,900);await delay(200);
  await editPersonalFlow(titles);
  bridge.privacy(true);
  await assert.rejects(invoke("spaceRead"));
  await assert.rejects(invoke("needs"));
  await assert.rejects(invoke("memoryList"));
  assert.deepEqual(diagnostics,[]);
  console.log("PASS profile restart, narrow viewport, privacy isolation, no native prompts");
}
async function main(){
  await app.whenReady();
  assert.equal(fs.readdirSync(profile).includes("continuity-v3"),false);
  const lock=ses=>{
    ses.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(_,callback)=>callback({cancel:true}));
    ses.setPermissionRequestHandler((_wc,_p,callback)=>callback(false));
    ses.setPermissionCheckHandler(()=>false);
  };
  app.on("session-created",lock);lock(session.defaultSession);
  policy.installHomeWebviewSessionPolicy(()=>false);
  const register=policy.createMainRegistrar(()=>win,()=>documentURL);
  register("playmate:get-server-config",()=>null);
  register("playmate:get-local-server",()=>null);
  // The isolated resource preview cannot contact external sites or start discovery.
  register("playmate:crawl-search",()=>[]);
  register("dongbean:work-leave",()=>true);
  register("dongbean:work-revoke",()=>true);
  register("playmate:set-web-proxy",()=>({ok:false}));
  // Keep the same privacy transition as the real host, even with all browsing disabled.
  let privateMode=false;
  register("playmate:learning",(_event,action,arg)=>{
    if(action==="privacy"&&typeof arg==="boolean"&&arg!==privateMode){
      bridge.privacy(arg);
      privateMode=arg;
    }
    return false;
  });
  win=new BrowserWindow({width:1370,height:900,show:false,useContentSize:true,webPreferences:{
    sandbox:true,webSecurity:true,contextIsolation:true,nodeIntegration:false,webviewTag:true,
    offscreen:true,backgroundThrottling:false,preload:path.join(root,"electron/preload.cjs")}});
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:"deny"}));
  wc.on("will-attach-webview",e=>e.preventDefault());
  wc.on("will-navigate",e=>e.preventDefault());
  wc.on("render-process-gone",(_e,details)=>diagnostics.push(String(details.reason)));
  wc.on("console-message",details=>{
    if(details.level==="error"){
      const message=String(details.message).slice(0,300);
      if(message.includes("Uncaught"))diagnostics.push(message);
      console.error("renderer:",message);
    }
  });
  bridge=require("../electron/companion.cjs").installCompanion({
    app,safeStorage,ipcMain,dialog:{showMessageBox:denyDialog,showOpenDialog:denyDialog}
  });
  bridge.bind(win,documentURL);
  await testUI();
}
main().then(()=>0,async error=>{
  console.error(error);
  if(win&&!win.isDestroyed()){
    await capture("failure").catch(()=>{});
    console.error(await js("document.body.innerText.slice(0,850)").catch(()=>"renderer unavailable"));
  }
  return 1;
}).then(code=>{
  bridge?.close();
  if(win&&!win.isDestroyed())win.destroy();
  app.exit(code);
});
