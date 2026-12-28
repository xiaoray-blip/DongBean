// node scripts/learning-desktop.test.cjs
// Two independent main processes. Synthetic input only, real Electron protection.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");
const temp = fs.realpathSync(os.tmpdir());
function checkedRoot(dir) {
  const root = fs.realpathSync(dir);
  assert.equal(path.dirname(root),temp);
  assert.match(path.basename(root),/^dongbean-learning-desktop-[a-zA-Z0-9_-]{6}$/);
  return root;
}
if (!process.versions.electron) {
  if (process.platform !== "win32") {
    console.log("Windows protected-storage integration requires Windows");
    return;
  }
  const root=checkedRoot(fs.mkdtempSync(path.join(temp,"dongbean-learning-desktop-")));
  try {
    fs.writeFileSync(path.join(root,"test.html"),'<!doctype html><meta charset=utf-8><title>Learning test</title>',{flag:"wx"});
    const env={...process.env};
    for(const key of ["NODE_OPTIONS","ELECTRON_RUN_AS_NODE","ELECTRON_EXTRA_LAUNCH_ARGS"]) delete env[key];
    for(const phase of ["write","restart"]) {
      const child=spawnSync(require("electron"),[__filename,root,phase],{env,timeout:40000,windowsHide:true,stdio:"inherit"});
      if(child.error) throw child.error;
      assert.equal(child.status,0,phase);
    }
  } finally {
    fs.rmSync(checkedRoot(root),{recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
  return;
}

const {app,BrowserWindow,safeStorage,session,ipcMain}=require("electron");
const {createVault}=require("../electron/learningVault.cjs");
const {createLearningController}=require("../electron/learningController.cjs");
const {bindLearning}=require("../electron/learningIpc.cjs");
const root=checkedRoot(process.argv[2]);
app.setPath("userData",root);
app.commandLine.appendSwitch("disable-background-networking");
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const directory=path.join(root,"learning");
  const page=fs.realpathSync.native(path.join(root,"test.html"));
  const entry=pathToFileURL(page).href;
  const archive=path.join(root,"demo.dbean");
  const row={id:"synthetic-record",kind:"sample",hosts:["chapter.demo.example"],data:{text:"synthetic-only-dongbean-plain-block-1875"}};
  const vault=createVault({directory:path.join(directory,"vault"),safeStorage});
  const controller=createLearningController({directory,vault,enabled:true});
  assert.ok(safeStorage.isEncryptionAvailable());
  session.defaultSession.webRequest.onBeforeRequest((details,done)=>{
    if (!details.url.startsWith("file:")) return done({cancel:true});
    const file=require("node:url").fileURLToPath(details.url);
    done({cancel:fs.realpathSync.native(file)!==fs.realpathSync.native(page)});
  });
  const win=new BrowserWindow({show:false,webPreferences:{preload:path.resolve(__dirname,"../electron/preload.cjs"),
    contextIsolation:true,sandbox:true,nodeIntegration:false}});
  let confirmations=0;
  const dialog={
    showMessageBox:async()=>{confirmations++;return {response:1};},
    showSaveDialog:async()=>({canceled:false,filePath:archive}),
    showOpenDialog:async()=>({canceled:false,filePaths:[archive]})
  };
  const lib=path.resolve(__dirname,"../server/lib");
  const jobs=require("../electron/corpusJobs.cjs").createCorpusJobs({
    lib,controller,idleMs:25,request:async url=>{
      if(url!=="https://docs.example.org/articles/intro")throw Error("offline fixture only");
      const {extractMarkdown}=await import("../server/lib/extractMarkdown.mjs");
      const body=Array.from({length:520},(_,i)=>String.fromCodePoint(0x4e00+i)).join("");
      return extractMarkdown("<html><head><title>Offline article</title></head><body><article><h1>示例</h1><p>"+
        body+"</p></article></body></html>");
    }
  });
  jobs.network(false);
  const knowledge=require("../electron/knowledge.cjs").createKnowledgeService({lib,controller});
  const ranking=require("../electron/ranking.cjs").createRankingService({lib,controller,idleMs:400});
  const feedback=require("../electron/answerFeedback.cjs").createAnswerFeedback({lib,controller});
  ipcMain.handle("playmate:learning",bindLearning({win,entry,controller,dialog,jobs,knowledge,ranking,feedback}));
  await win.loadFile(page);
  assert.equal(win.webContents.mainFrame.url,entry);
  const run=code=>win.webContents.executeJavaScript("window.playmateDesktop."+code);
  const pause=v=>run("setLearningPrivacy("+v+")");
  const manage=(action,host)=>run("learning("+JSON.stringify(action)+","+JSON.stringify(host)+")");
  const access=async()=>{
    await new Promise(done=>setTimeout(done,15));
    const signal=controller.capture(Date.now());
    assert.ok(signal && !signal.aborted);
    return signal;
  };
  assert.equal(await manage("status"),null);
  assert.equal(await pause(false),true);
  if (process.argv[3]==="write") {
    assert.equal((await manage("status")).granted,false);
    assert.equal(controller.capture(Date.now()),null);
    assert.ok(!fs.existsSync(path.join(directory,"consent.json")));
    assert.equal((await manage("grant")).active,true);
    assert.equal(confirmations,1);
    const signal=await access();
    const offer={url:"https://docs.example.org/articles/intro",theme:"dev",quality:"S",label:"strong_pos",
      textLen:550,ts:Date.now(),body:"user-page-marker"};
    assert.equal(await run("offerArticle("+JSON.stringify(offer)+")"),true);
    for(let tries=0;tries<100 && !controller.status().counts.corpus;tries++)
      await new Promise(done=>setTimeout(done,35));
    const [article]=controller.read(signal);
    assert.ok(article && article.kind==="corpus" && article.data.markdown.length>=500);
    assert.doesNotMatch(JSON.stringify(article),/user-page-marker/);
    const search=()=>run('knowledge("query","Offline article")');
    const refs=await search();
    assert.equal(refs.length,1);
    assert.equal(refs[0].url,offer.url);
    assert.equal(refs[0].id,article.id);
    const review=await run('knowledge("confirm",'+JSON.stringify({id:article.id,question:"Offline article"})+')');
    assert.deepEqual(review,{hits:1,total:1,recall:1});
    assert.equal(controller.read(signal).length,2);
    const sid=require("node:crypto").randomUUID();
    const sendRank=async (host,label)=>{
      const sample={sid,host,ts:Date.now(),eventId:require("node:crypto").randomUUID(),theme:"dev",ready:true,
        anchors:["0123456789abcdef"],label,pExpose:1,features:{
          score:50,interest:50,intent:50,quality:85,loading:40,freshness:70,exploration:5,
          negative:0,fatigue:0,liveBoost:0,hostNorm:0.5,anchorMatch:1,band:"adjacent",state:"flow",hour:12
        }};
      assert.equal(await run("rankPermit("+sample.ts+")"),true);
      assert.equal(await run("offerRanking("+JSON.stringify(sample)+")"),true);
    };
    await sendRank("blue.example.org","strong_pos");
    await sendRank("red.example.org","strong_neg");
    const stats=await run('ranking("status")');
    assert.equal(stats.samples,2);
    assert.equal(stats.train+stats.holdout,1);
    assert.equal(stats.trained,false);
    assert.equal(await run('ranking("activate")'),null);
    assert.equal(controller.read(signal).length,5);
    const answer={ts:Date.now(),host:"docs.example.org",prompt:"What changes the seasons?",
      chosen:"The tilt of the axis.",rejected:"Different distances from the sun.",confirmed:true};
    const saveEdit=()=>run("saveAnswerEdit("+JSON.stringify(answer)+")");
    assert.equal(await saveEdit(),true);
    assert.equal(confirmations,2);
    assert.equal(await saveEdit(),false);
    assert.equal(confirmations,2);
    assert.equal(controller.read(signal).length,6);
    assert.ok(!fs.readFileSync(path.join(directory,"vault","learning.vault")).includes(answer.prompt));
    assert.ok(!fs.readFileSync(path.join(directory,"vault","learning.vault")).includes("blue.example.org"));
    await manage("removeHost","example.org");
    await new Promise(done=>setTimeout(done,20));
    assert.deepEqual(await search(),[]);
    assert.equal((await run('ranking("status")')).samples,0);
    assert.equal(controller.read(await access()).length,0);
    assert.equal(await saveEdit(),false);
    console.log("PASS: a confirmed answer edit was protected, deduplicated and removed with its domain.");
    console.log("PASS: encrypted ready-only rank samples and pair removed with their parent domain.");
    assert.deepEqual(await run('knowledge("report")'),{hits:0,total:0,recall:null});
    console.log("PASS: desktop knowledge worker returned a citation, saved a confirmed question, removed both on deletion.");
    assert.ok(signal.aborted);
    assert.equal((await manage("status")).counts.corpus,0);
    assert.equal(await run("offerArticle("+JSON.stringify(offer)+")"),false);
    console.log("PASS: authorized article IPC, synthetic anonymous HTML, protected persistence, stale offer after domain removal.");
    const access1=await access();
    controller.replace(access1,[row]);
    assert.equal((await manage("status")).counts.sample,1);
    assert.equal((await manage("backup")).counts.sample,1);
    assert.ok(fs.statSync(archive).size>50);
    for(const name of fs.readdirSync(directory,{recursive:true}).map(n=>path.join(directory,n)).concat(archive)){
      if (!fs.statSync(name).isFile()) continue;
      const buffer=fs.readFileSync(name);
      for (const value of [row.hosts[0],row.data.text,row.id]) assert.equal(buffer.includes(value),false);
    }
    await pause(true);
    assert.ok(access1.aborted);
    assert.equal(await manage("status"),null);
    console.log("PASS: desktop default off, explicit consent, encrypted local records and export, privacy withdrawal.");
  } else {
    assert.equal((await manage("status")).active,true);
    const access2=await access();
    assert.deepEqual(controller.read(access2),[row]);
    const removed=await manage("removeHost","demo.example");
    assert.equal(removed.counts.sample ?? 0,0);
    assert.ok(access2.aborted);
    assert.equal((await manage("restore")).counts.sample,1);
    assert.equal(confirmations,1);
    assert.deepEqual(controller.read(await access()),[row]);
    assert.equal((await manage("revoke")).active,false);
    assert.equal(controller.capture(Date.now()),null);
    assert.equal((await manage("status")).counts.sample,1);
    await pause(true);
    assert.equal(await run("resetLearning()"),true);
    const files=fs.existsSync(directory) ? fs.readdirSync(directory,{recursive:true})
      .filter(n=>fs.statSync(path.join(directory,n)).isFile()) : [];
    assert.deepEqual(files,[]);
    assert.ok(fs.existsSync(archive));
    console.log("PASS: real safeStorage across Electron restart, domain deletion, archive restore, revoke, private reset.");
  }
  win.destroy();
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
