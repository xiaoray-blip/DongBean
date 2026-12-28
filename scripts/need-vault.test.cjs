"use strict";
// Run after building release/engine. The real IPC handler, engine and local
// SQLite vault are used. No Electron window, OS keyring or user profile is opened.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {EventEmitter}=require("node:events");
const {randomUUID,randomBytes}=require("node:crypto");
const {installCompanion}=require("../electron/companion.cjs");
const {openEngine}=require("../release/engine/engine.cjs");
const {unseal}=require("../release/engine/world22.cjs");

function temporaryProfile(){
  const parent=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(parent,"dongbean-need-vault-"));
  return {dir,remove(){
    assert.equal(fs.realpathSync.native(dir),dir);
    assert.equal(path.dirname(dir),parent);
    assert.match(path.basename(dir),/^dongbean-need-vault-[a-zA-Z0-9_-]{6}$/);
    assert(!fs.lstatSync(dir).isSymbolicLink());
    fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:120});
  }};
}
function desktop(t){
  const profile=temporaryProfile(),keys=new Map();
  const app={isPackaged:false,getPath(name){assert.equal(name,"userData");return profile.dir}};
  const safeStorage={
    isEncryptionAvailable:()=>true,
    encryptString(value){
      const handle=randomBytes(48);
      keys.set(handle.toString("hex"),value);
      return handle;
    },
    decryptString(handle){
      const value=keys.get(handle.toString("hex"));
      assert.equal(typeof value,"string");
      return value;
    }
  };
  const entry="file:///test-only/index.html";
  const wc=Object.assign(new EventEmitter(),{mainFrame:{url:entry},getURL:()=>entry,isDestroyed:()=>false});
  const window={webContents:wc,isDestroyed:()=>false};
  let ipc;
  const host=installCompanion({app,safeStorage,dialog:{},ipcMain:{
    handle(channel,fn){assert.equal(channel,"dongbean:engine");ipc=fn}
  }});
  t.after(()=>{host.close();keys.clear();profile.remove()});
  const reload=()=>host.bind(window,entry);
  reload();
  const send=(op,params={})=>ipc({sender:wc,senderFrame:wc.mainFrame},{...params,op});
  const confirm=token=>send("confirm",{token});
  const approve=async(op,params)=>confirm((await send(op,params)).token);
  const manual=()=>JSON.parse(safeStorage.decryptString(fs.readFileSync(path.join(profile.dir,"engine-v2.bin"))));
  return {send,confirm,approve,reload,host,manual,vault:path.join(profile.dir,"continuity-v3")};
}
function assertPortable(data){
  assert.equal(Object.hasOwn(data,"needs24"),false);
  assert.deepEqual(data.archive.samples,[]);
}

test("first local vault preserves authorized visits and pending feedback across reloads, never in manual saves",async t=>{
  const {send,confirm,approve,reload,manual,vault}=desktop(t);
  await approve("settings",{learn:true,needs:true,level:3});
  for(const app of ["study","code","study","code"])await send("visit",{app});
  const id="plan:study:code";
  const trial=await approve("needTry",{id});
  assert.equal(trial.trial,id);
  const before=await send("needs");
  assert.equal(before.metrics.observations,4);
  assert.equal(before.trials[0].target,trial.plan);
  await send("saveLocal");
  assertPortable(manual());
  const pending=await send("enableContinuity");
  assert.equal(pending.preview.resume,false);
  assert.equal(fs.existsSync(vault),false);
  assert.equal((await send("needs")).enabled,true);
  await send("needContext");
  await send("spaceRead");
  assert.deepEqual(await send("visit",{app:"play"}),{recorded:false});
  for(const op of ["needStart","needAnswer","needDraft","needBack","needHint","needApply","needEnd","needStudy",
    "settings","enableContinuity","needFeedback","needForget"]){
    await assert.rejects(send(op),/请先确认或取消启用本机档案/);
  }
  assert.equal(fs.existsSync(vault),false);
  const reading=send("status");
  await assert.rejects(confirm(pending.token),/请先完成/);
  await reading;
  assert.equal((await confirm(pending.token)).enabled,true);
  assert.equal((await send("continuity")).persistence,true);
  for(let i=0;i<2;i++){
    const after=await send("needs");
    assert.equal(after.enabled,true);
    assert.deepEqual(after.metrics,before.metrics);
    assert.deepEqual(after.trials,before.trials);
    if(!i)reload();
  }
  await send("needFeedback",{id,outcome:"failed"});
  reload();
  const feedback=await send("needs");
  assert.equal(feedback.metrics.failed,1);
  assert.equal(feedback.trials.length,0);
  await approve("needForget");
  reload();
  assert.equal((await send("needs")).enabled,false);
  assert.equal((await send("needs")).metrics.observations,0);
});

test("parallel approvals cannot replace each other, consent can be discarded or interrupted",async t=>{
  const {send,approve,confirm,host,vault}=desktop(t);
  const current=await send("settings",{learn:true,needs:false});
  await assert.rejects(send("enableContinuity"),/请先完成/);
  assert.equal((await confirm(current.token)).applied,true);
  const work=await send("resumeWork");
  await assert.rejects(send("enableContinuity"),/请先完成/);
  await confirm(work.token);
  const prompt=await send("enableContinuity");
  await send("discard");
  await assert.rejects(confirm(prompt.token));
  const interrupted=await send("enableContinuity");
  host.privacy(true);
  await assert.rejects(confirm(interrupted.token),/隐私/);
  host.privacy(false);
  await assert.rejects(confirm(interrupted.token));
  assert.equal(fs.existsSync(vault),false);
  await approve("settings",{learn:true,needs:false});
  await approve("enableContinuity");
  assert.equal((await send("status")).learn,true);
  assert.equal((await send("needs")).enabled,false);
});

test("local journal is host-only and neither it nor training samples leak via exports",async()=>{
  const profile=temporaryProfile();
  const session=openEngine();
  let stored;
  try{
    const settings=await session.dispatch({op:"settings",learn:true,needs:true,level:3});
    await session.dispatch({op:"confirm",token:settings.token});
    await session.dispatch({op:"visit",app:"study"});
    for(const op of ["initialVaultState","assertCanEnable","backup"])await assert.rejects(session.dispatch({op}));
    const seed=session.initialVaultState();
    assert.equal(seed.needs24.visits.length,1);
    assertPortable(await session.snapshot());
    // An older local checkpoint can contain samples. Simulate one without touching the real keyring.
    seed.archive.samples.push({question:"synthetic fixture",answer:"test only"});
    stored=openEngine({vault:{directory:profile.dir,password:randomUUID()},initial:seed});
    assert.equal((await stored.dispatch({op:"needs"})).metrics.observations,1);
    assert.deepEqual(stored.initialVaultState().archive.samples,[]);
    assertPortable(await stored.snapshot());
    const password=randomUUID();
    const encrypted=await stored.dispatch({op:"export",password});
    assertPortable(await unseal(Buffer.from(encrypted.base64,"base64"),password));
  }finally{session.close();stored?.close();profile.remove()}
});
