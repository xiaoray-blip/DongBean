"use strict";
// Run from a source checkout, with a trusted, sealed Windows x64 distribution.
// node scripts/verify36.cjs path/to/stage [--playwright path/to/playwright] [--report new.json] [--no-infer | --probe-hints]
// Optional QA dependency: Playwright's Electron driver runs on the test host, never inside the package.
// Its transient loopback automation sockets and the bundled loopback service need no internet access.
// Do not run on a shared untrusted host. This does not install the app or change its security policy.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {parseArgs}=require("node:util");
const {fileURLToPath}=require("node:url");
const {randomUUID,createHash}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");

const {values:opt,positionals}=parseArgs({allowPositionals:true,options:{
  playwright:{type:"string"},report:{type:"string"},"probe-hints":{type:"boolean"},"no-infer":{type:"boolean"}
}});
assert(!(opt["probe-hints"]&&opt["no-infer"]),"--probe-hints needs local inference");
assert.equal(positionals.length,1,"Pass the unpacked release directory or DongBean.exe");
assert.equal(process.platform,"win32");
assert.equal(process.arch,"x64");
function local(name){
  const p=path.resolve(name);
  assert(/^[A-Za-z]:\\/.test(p)&&!/[%"!\r\n]/.test(p),"Use a local absolute path without shell expansions");
  return p;
}
const real=p=>fs.realpathSync.native(local(p));
const supplied=real(positionals[0]);
const exe=real(fs.statSync(supplied).isDirectory()?path.join(supplied,"DongBean.exe"):supplied);
assert.equal(path.basename(exe),"DongBean.exe");
const stage=path.dirname(exe), resources=path.join(stage,"resources");
const archive=path.join(resources,"app.asar"), index=path.join(resources,"engine","distribution23.json");
for(const p of [exe,archive,index,path.join(resources,"python23","python.exe"),path.join(resources,"companion","model","config.json")]){
  assert(fs.lstatSync(p).isFile(),"Incomplete distribution");
  assert.equal(real(p).toLowerCase(),p.toLowerCase(),"Release paths must not be redirected");
}
const {version}=require("../package.json");
const {_electron:electron}=require(opt.playwright?real(opt.playwright):"playwright");
const reportPath=opt.report?local(opt.report):null;
if(reportPath)assert(!fs.existsSync(reportPath),"Use a new report path");
const evidence=[],start=Date.now();
const record=(check,data={})=>{
  const row={check,ms:Date.now()-start,...data};evidence.push(row);console.log(JSON.stringify(row));
};
const hash=p=>createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const temp=real(os.tmpdir());
const runRoot=real(fs.mkdtempSync(path.join(temp,"dongbean-smoke36-")));
function createProfile(label){
  const base=path.join(runRoot,label);fs.mkdirSync(base);
  const dir=name=>{const p=path.join(base,name);fs.mkdirSync(p);return p};
  const profile=dir("临时档案 36");
  const env={};
  for(const k of ["SystemRoot","WINDIR","SYSTEMDRIVE","COMSPEC","PATHEXT","NUMBER_OF_PROCESSORS","PROCESSOR_ARCHITECTURE"])
    if(process.env[k])env[k]=process.env[k];
  for(const k of ["USERPROFILE","APPDATA","LOCALAPPDATA","HOME","TEMP","TMP"])env[k]=dir(k);
  env.PATH=path.join(env.SystemRoot,"System32");
  env.HF_HUB_OFFLINE="1";env.TRANSFORMERS_OFFLINE="1";env.DONGBEAN_FOREGROUND_CAPTURE="0";
  return {base,env,profile};
}
const first=createProfile("first"),second=createProfile("second");
let app,page,unexpected=0,externalRequests=0;
const marker="测试样本 "+randomUUID();
function limit(operation,ms,label){
  let clock;
  return Promise.race([operation,new Promise((_,reject)=>{
    clock=setTimeout(()=>reject(Error(label+" timed out")),ms);
  })]).finally(()=>clearTimeout(clock));
}
const invoke=(op,args={})=>limit(page.evaluate(req=>window.dongBeanEngine.dispatch(req),{...args,op}),
  op==="ask"?260000:op==="machine"?100000:25000,op);
async function launch(user,fresh){
  if(fresh)assert.deepEqual(fs.readdirSync(user.profile),[]);
  app=await electron.launch({executablePath:exe,env:user.env,cwd:user.base,chromiumSandbox:true,timeout:60000,args:[
    "--user-data-dir="+user.profile,"--disk-cache-dir="+path.join(user.base,"cache"),
    "--disable-background-networking","--disable-component-update","--no-proxy-server",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"
  ]});
  const context=app.context();
  await context.route(/^https?:/i,route=>{
    const {hostname}=new URL(route.request().url());
    if(["localhost","127.0.0.1","[::1]"].includes(hostname))return route.continue();
    externalRequests++;return route.abort();
  });
  page=await app.firstWindow({timeout:40000});
  page.setDefaultTimeout(15000);
  page.on("pageerror",()=>unexpected++);
  page.on("dialog",d=>{unexpected++;void d.dismiss()});
  if(fresh){
    await page.locator("#first36-story").waitFor();
    await page.locator("#meet37-question").waitFor();
    assert.ok((await page.locator("#meet37-question").innerText()).trim());
    assert.equal(await page.locator('[data-flow-title],select[aria-label^="步骤工具"],[data-turn37]').count(),0);
    assert.equal(await page.locator('[data-open="apps"]:visible,[data-cell]:visible,.d36-quick:visible,.d36-cell:visible').count(),0);
  }else{
    await page.locator('[data-open="apps"]').first().waitFor();
    assert.equal(await page.locator("#first36-story").count(),0,"Unexpected onboarding after restart");
  }
  const actual=await app.evaluate(({app,BrowserWindow})=>{
    const pid=BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
    const renderer=app.getAppMetrics().find(item=>item.pid===pid);
    return {packaged:app.isPackaged,version:app.getVersion(),path:app.getPath("userData"),
      session:app.getPath("sessionData"),exe:process.execPath,appData:process.env.APPDATA,
      sandbox:renderer?.sandboxed,
      noSandbox:app.commandLine.hasSwitch("no-sandbox")};
  });
  assert.equal(actual.packaged,true);
  assert.equal(actual.version,version);
  assert.equal(real(actual.exe),exe);
  assert.equal(real(actual.path),user.profile);
  assert.equal(real(actual.session),user.profile);
  assert.equal(real(actual.appData),user.env.APPDATA);
  assert.equal(actual.sandbox,true);assert.equal(actual.noSandbox,false);
  assert.equal(fileURLToPath(page.url()).toLowerCase(),path.join(archive,"dist","index.html").toLowerCase());
  assert.deepEqual(await page.evaluate(()=>[typeof require,typeof process,typeof window.dongBeanEngine?.dispatch]),
    ["undefined","undefined","function"]);
  await page.locator(".d36-wait").waitFor({state:"hidden"});
  const info=await invoke("continuity");
  assert(!info.training&&!info.online&&!info.handoff);
  const status=await invoke("status");
  if(fresh){
    assert(!info.persistence&&!status.memory&&!status.learn&&!status.needs.enabled);
    assert.equal(status.needs.metrics.observations,0);
    assert.equal(status.boards.length+status.plans.length+status.resources.length+status.skills.length,0);
    assert.notEqual(status.alias,"小梨","another profile's preferences leaked into this one");
  }
  record("packaged-boot",{fresh,version:actual.version,sandbox:actual.sandbox,isolatedPaths:true,
    desktopBridge:true,defaultDeny:true,boards:status.boards.length});
  return status;
}
async function close(){
  if(!app)return;
  const current=app;
  await limit(current.close(),30000,"close");
  app=undefined;page=undefined;
}
const click=selector=>page.locator(selector).first().click();
const done=()=>page.locator("dialog[open]").waitFor({state:"hidden"});
async function review(){
  await click("dialog[open]:has(.d36-review) footer .d36-go");
  await page.locator("dialog[open] .d36-review").waitFor({state:"hidden"});
  await page.locator(".d36-wait").waitFor({state:"hidden"});
}
async function activity(id){
  await click('[data-open="apps"]');
  await click('[data-cell="'+id+'"]');
  await done();
  await page.locator(".d36-cell").first().waitFor();
  await page.locator(".d36-wait").waitFor({state:"hidden"});
}
async function answer37(text){
  const turns=page.locator("[data-turn37]");
  const index=await turns.count();
  await page.locator("#first36-story").fill(text);
  await click('[data-do="interpret"]');
  const latest=turns.nth(index);
  await latest.waitFor();
  assert.equal(await turns.count(),index+1);
  assert.ok((await latest.textContent()).includes(text.replace(/[。！？]+$/u,"")));
  assert.equal(await page.locator("#first36-story").inputValue(),"");
  assert.equal(await page.locator('[data-flow-title],select[aria-label^="步骤工具"]').count(),0);
}
async function uncertainty37(){
  const prompt=page.locator("#meet37-question"),initial=await prompt.innerText();
  await answer37("我没想好");
  assert.notEqual(await prompt.innerText(),initial);
  assert.equal(await page.locator(".meet37-proposal [data-plan37]").count(),0);
  await click('[data-do="undo-turn"]');
  await page.locator("[data-turn37]").waitFor({state:"detached"});
  assert.equal(await prompt.innerText(),initial);
  assert.equal(await page.locator("#first36-story").inputValue(),"");
}
async function exercise(blank){
  const prompt=page.locator("#meet37-question"),initial=await prompt.innerText();
  await answer37("我一般先阅读论文");
  const followup=await prompt.innerText();
  assert.notEqual(followup,initial);
  assert.match(followup,/几点|时候|时段|时间|多久|哪会儿|哪天|上午|早上|作息/);
  await answer37("工作日上午九点");
  await answer37("下午两点写代码，周末下棋。");
  assert.equal(await page.locator("[data-turn37]").count(),3);
  await click('[data-do="propose"]');
  const cards=page.locator(".meet37-proposal [data-plan37]");
  await cards.nth(2).waitFor();
  assert.equal(await cards.count(),3);
  for(const [i,label] of ["阅读论文","写代码","下棋"].entries())assert.ok((await cards.nth(i).textContent()).includes(label),label);
  const proposed=await invoke("status");
  for(const key of ["boards","plans","day","identity","alias","learn","memory","needs"])assert.deepEqual(proposed[key],blank[key],key);
  assert.equal((await invoke("continuity")).persistence,false);
  record("conversation",{turns:3,askedAboutTime:true,proposals:3,proposalReadOnly:true});
  if(!opt["no-infer"]){
    const plans=await cards.allTextContents();
    await page.getByRole("button",{name:"在本机再想一步",exact:true}).click();
    const reply=page.locator(".meet37-status").filter({hasText:/试着加了|还没找到|没能得到/});
    await reply.waitFor({timeout:260000});
    const text=await reply.innerText();
    assert.doesNotMatch(text,/没能得到/);
    const changed=text.includes("试着加了");
    if(changed){
      assert.match(text,/随手记下要点|把下一步留在清单里|对照数据|记录实验结果/);
      await page.getByRole("button",{name:"不加这一步",exact:true}).click();
    }
    assert.deepEqual(await cards.allTextContents(),plans);
    const next=await invoke("status");
    for(const key of ["boards","plans","day","identity","alias","learn","memory","needs"])
      assert.deepEqual(next[key],blank[key],key);
    const runtime=await invoke("runtime");
    assert(runtime.running);
    record("onboarding-model",{local:true,model:runtime.model,additionalStep:changed,originalProposalRestored:true});
  }
  await click('[data-do="customize"]');
  const entries=page.locator('[data-flow-title]:not(:disabled):not([readonly])');
  await entries.nth(2).waitFor();
  assert.equal(await entries.count(),3);
  await entries.first().fill("我的清晨研读");
  const titles=await entries.evaluateAll(elements=>elements.map(el=>el.value.trim()));
  assert.equal(titles[0],"我的清晨研读");
  assert.ok(titles.every(Boolean)&&new Set(titles).size===3);
  await click('[data-setup="look"]');
  await click('[data-look="mist"]');
  await click('[data-look="blue"]');
  await page.locator("#first36-alias").fill("小梨");
  await click('[data-setup="preferences"]');
  await page.getByRole("button",{name:"继续上次",exact:true}).click();
  const dock=page.locator("#first36-dock");
  assert.equal(await dock.isChecked(),false);
  await dock.check();
  await click('[data-setup="review"]');
  await click('[data-do="meet"]');
  await page.locator("dialog .d36-review").waitFor();
  const pending=await invoke("status");
  assert.equal(pending.boards.length+pending.plans.length,0);
  assert.equal(pending.alias,blank.alias);assert.deepEqual(pending.identity,blank.identity);
  await review();
  await page.locator('[data-open="apps"]').first().waitFor();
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
  assert.equal((await invoke("continuity")).persistence,false);
  await activity("pad");
  const note=page.locator(".d36-cell textarea.d36-note").first();
  await note.fill(marker);
  await page.locator(".d36-save").filter({hasText:"仅本次会话"}).waitFor();
  await delay(350);
  const id=(await invoke("spaceRead")).space.current;
  const board=await invoke("board",{board:id});
  assert(Object.values(board.values).includes(marker),"Expected note to persist in this session");
  await click('[data-open="settings"]');
  await page.getByRole("button",{name:"启用本机加密档案",exact:true}).click();
  await review();
  await done();
  await page.locator(".d36-save").filter({hasText:"已在本机加密保存"}).waitFor();
  assert((await invoke("continuity")).persistence);
  const status=await invoke("status");
  assert(["library","dev","game"].every(kind=>status.boards.some(b=>b.cells.includes(kind))));
  assert(!status.needs.enabled&&!status.learn);
  record("interactive-guide",{linkedActivities:titles.length,customTitle:true,personalizedIdentity:true,
    pendingWasReadOnly:true,consentIndependent:true,continuity:true});
  return id;
}
async function loop(){
  const accept=async(op,args)=>{
    const r=await invoke(op,args);assert(r.token);return invoke("confirm",{token:r.token});
  };
  await accept("settings",{learn:true,needs:true,level:3});
  for(const id of ["study","code","study","code"])await invoke("visit",{app:id});
  const needs=await invoke("needs"),firstId="plan:study:code",secondId="design:study:code";
  assert(needs.suggestions.some(s=>s.id===firstId),"Missing workflow proposal");
  const draft=await invoke("needTry",{id:firstId});
  assert.equal(draft.kind,"plan");
  assert.deepEqual(draft.preview.steps.map(s=>s.app.id),["study","code"]);
  assert.equal((await invoke("needs")).trials.length,0);
  const trial=await invoke("confirm",{token:draft.token});
  for(const s of draft.preview.steps)await accept("finish",{plan:trial.plan,key:s.key});
  assert.equal((await invoke("status")).plans.find(p=>p.id===trial.plan).completed,2);
  const alternate=await invoke("needFeedback",{id:firstId,outcome:"failed"});
  assert(alternate.suggestions.some(s=>s.id===secondId),"Missing alternative");
  const created=await accept("needTry",{id:secondId});
  const design=(await invoke("board",{board:created.board})).design;
  assert(design.cells.length>=2);
  const result=await invoke("needFeedback",{id:secondId,outcome:"helped"});
  assert.equal(result.metrics.failed,1);assert.equal(result.metrics.helped,1);
  assert.equal(result.trials.length,0);
  assert(!result.suggestions.some(s=>s.id===secondId));
  record("m24-feedback",{completed:2,alternate:design.cells.map(c=>c.kind),metrics:result.metrics});
}

async function probe(){
  const m=await invoke("machine");
  assert.equal(m.platform,"win32");assert.equal(m.arch,"x64");
  assert(m.offlineBundle&&m.nativeGui&&m.detected&&m.weightMiB>0);
  assert(m.actions.some(a=>a.action==="slides"&&a.available));
  record("offline-runtime",{backend:m.inference,trainingPlan:m.training,weightMiB:m.weightMiB,
    bundledPython:true,nativeGui:m.nativeGui});
  const calc=await invoke("calculate",{text:"14 15 16",code:"mean(data)"});
  assert.equal(Number(calc.preview.text),15);
  await invoke("discard");
  await assert.rejects(invoke("confirm",{token:calc.token}),/过期|不存在|失效|已被替换/);
  record("calculation-and-discard",{mean:15,discardedApprovalRejected:true});
  if(opt["no-infer"]){
    record("inference-skipped",{explicit:true});
    return;
  }
  assert.notEqual(m.inference.backend,"unavailable","Insufficient resources for inference. No cloud fallback.");
  const answer=await invoke("ask",{text:"只回答数字。八加七等于多少？",private:true});
  const runtime=await invoke("runtime");
  assert.equal(runtime.running,true);
  assert.match(runtime.model,/Qwen3\.5/i);
  assert.notEqual(answer.via,"correction");
  assert.equal(answer.response.trim(),"15");
  record("local-model",{model:runtime.model,device:runtime.device,answer:"15"});
}
async function probeHints(){
  // Only synthetic component categories, never a real onboarding transcript.
  const {outputFiles}=require("esbuild").buildSync({entryPoints:[path.join(__dirname,"../src/lib/dialogue37.ts")],
    platform:"node",bundle:true,format:"cjs",write:false});
  const mod={exports:{}};
  new Function("module","require",outputFiles[0].text)(mod,require);
  const {hintRequest37,acceptHint37}=mod.exports;
  const blank=await launch(first,true);
  for(const [kind,problem] of [["library",undefined],["dev","forget"],["record","find"]]){
    const group={steps:[{kind,label:"PRIVATE_EXAMPLE"}],problem};
    const text=hintRequest37(group);
    assert(!text.includes("PRIVATE_EXAMPLE"));
    const reply=await invoke("ask",{text,private:true});
    const extra=acceptHint37(group,reply.response);
    const shape=/^[a-z]+$/.test(reply.response.trim())?"code":/^\s*\{/.test(reply.response)?"object":"other";
    record("hint-validation",{kind,problem,shape,accepted:extra?.kind??null});
    const now=await invoke("status");
    for(const k of ["plans","boards","needs","memory","learn"])assert.deepEqual(now[k],blank[k],k);
  }
  await close();
}
async function run(){
  if(opt["probe-hints"])return probeHints();
  record("artifact",{appSha256:hash(archive),manifestSha256:hash(index)});
  const blank=await launch(first,true);
  const id=await exercise(blank);
  await loop();
  await probe();
  await close();
  const vault=path.join(first.profile,"continuity-v3","profile-v3.sqlite");
  assert(fs.statSync(vault).size>0);
  assert(!fs.readFileSync(vault).includes(marker),"Synthetic marker present in plaintext");
  const previous=await launch(first,false);
  assert.equal(previous.alias,"小梨");
  assert.equal(previous.identity.hair,"mist");assert.equal(previous.identity.eyes,"blue");
  assert(previous.plans.some(p=>p.name==="我的清晨研读"&&previous.boards.some(b=>b.id===p.board&&b.name===p.name)));
  assert.equal(previous.needs.metrics.helped,1);
  assert.equal(previous.needs.metrics.failed,1);
  assert.equal((await invoke("continuity")).persistence,true);
  const board=await invoke("board",{board:id});
  assert(Object.values(board.values).includes(marker),"Saved note not restored");
  await page.locator(".d36-cell textarea.d36-note").first().waitFor();
  assert.equal(await page.locator(".d36-cell textarea.d36-note").first().inputValue(),marker);
  record("restart",{noteRestored:true,onboardingSkipped:true,linkedPlanRestored:true,identityRestored:true,
    persistedVerdicts:2,plaintextMarkerAbsent:true});
  await close();
  await launch(second,true);
  await uncertainty37();
  await click(".f36-skip");
  await page.locator(".d36-handle").waitFor();
  await page.locator(".d36-save").filter({hasText:"仅本次会话"}).waitFor();
  assert.equal((await invoke("spaceRead")).space.first,false,"blank workspace save is pending");
  assert.equal(await page.locator('[data-open="apps"]:visible,[data-cell]:visible,.d36-quick:visible,.d36-cell:visible').count(),0);
  const blankDesk=await invoke("status");
  assert.equal(blankDesk.boards.length+blankDesk.plans.length,0);
  assert(!blankDesk.learn&&!blankDesk.needs.enabled&&!(await invoke("continuity")).persistence);
  await click(".d36-handle");
  await click('[data-open="apps"]');
  await page.locator('[data-cell="pad"]').waitFor();
  await click('dialog[open] .d36-modal-head button[aria-label="关闭"]');
  await done();
  // A dirty session deliberately blocks window close. Wait for the autosave instead of dismissing it.
  await page.locator(".d36-save").filter({hasText:"仅本次会话"}).waitFor();
  assert(!fs.existsSync(path.join(second.profile,"continuity-v3","profile-v3.sqlite")));
  await close();
  assert.equal(unexpected,0,"Unexpected page error or permission prompt");
  assert.equal(externalRequests,0,"Unexpected external renderer request");
  record("separate-fresh-profile",{uncertainty:true,undoTurn:true,blankDesktop:true,toolsOnRequest:true,unexpected,externalRequests});
}
async function main(){
  try{
    await run();
    record("completed",{inferenceTested:!opt["no-infer"]});
  }catch(err){
    process.exitCode=1;
    record("failed",{error:err.name,at:evidence.at(-1)?.check});
    console.error(err);
  }finally{
    await close();
    if(reportPath)fs.writeFileSync(reportPath,JSON.stringify({version,evidence},null,2)+"\n",{flag:"wx"});
    // Delete only the uniquely generated disposable tree. Never delete a user-supplied directory.
    assert.equal(path.dirname(runRoot),temp);
    assert.match(path.basename(runRoot),/^dongbean-smoke36-[a-zA-Z0-9_-]{6}$/);
    assert.equal(real(runRoot),runRoot);
    assert(!fs.lstatSync(runRoot).isSymbolicLink());
    fs.rmSync(runRoot,{recursive:true,force:false,maxRetries:8,retryDelay:250});
  }
}
main().catch(err=>{process.exitCode=1;console.error(err)});
