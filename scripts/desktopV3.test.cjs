"use strict";
// Exercise the real desktop IPC handler against a fresh engine and encrypted
// SQLite profile. Only Electron's window, credential service and timer are fakes.
const {test,before,after}=require("node:test");
const {EventEmitter}=require("node:events");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {randomUUID,randomBytes}=require("node:crypto");
const {setImmediate:turn}=require("node:timers/promises");
const temp=fs.realpathSync.native(os.tmpdir());
const dir=fs.mkdtempSync(path.join(temp,"dongbean-desktop-"));
function checked(){
  const real=fs.realpathSync.native(dir);
  assert.equal(dir,real);
  assert.equal(path.dirname(real),temp);
  assert.match(path.basename(real),/^dongbean-desktop-[A-Za-z0-9_-]{6}$/);
  assert(!fs.lstatSync(real).isSymbolicLink());
  return real;
}
let install;
before(async()=>{
  const dest=path.join(checked(),"electron");
  fs.mkdirSync(dest);
  await require("./compile-engine.cjs").compile(path.join(checked(),"release","engine"));
  for(const file of ["companion.cjs","projectRead.cjs"])
    fs.copyFileSync(path.resolve(__dirname,"../electron",file),path.join(dest,file));
  install=require(path.join(dest,"companion.cjs")).installCompanion;
});
after(()=>fs.rmSync(checked(),{recursive:true,maxRetries:5,retryDelay:150}));
function session(t){
  const folder=fs.mkdtempSync(path.join(checked(),"user-"));
  const base=path.join(folder,"continuity-v3");
  const app={isPackaged:false,getPath(k){assert.equal(k,"userData");return folder}};
  const keys=new Map();
  const storage={
    unlocked:true,reads:0,isEncryptionAvailable(){return this.unlocked},
    encryptString(value){
      const token=randomBytes(48);
      keys.set(token.toString("hex"),value);
      return token;
    },
    decryptString(token){
      this.reads++;
      const value=keys.get(token.toString("hex"));
      if(!value)throw Error("unable to unlock");
      return value;
    }
  };
  const entry="file:///app/index.html";
  function launch(dialog={}){
    const wc=new EventEmitter();
    wc.isDestroyed=()=>false;
    wc.mainFrame={url:"about:blank"};
    wc.getURL=()=>wc.mainFrame.url;
    const win={webContents:wc,isDestroyed:()=>false};
    let ipc;
    const host=install({app,safeStorage:storage,dialog,ipcMain:{
      handle(channel,fn){assert.equal(channel,"dongbean:engine");ipc=fn}
    }});
    t.after(()=>host.close());
    host.bind(win,entry);
    function reload(url=entry){
      wc.emit("did-start-navigation",{},url,false,true);
      wc.mainFrame={url};
      wc.emit("did-finish-load");
    }
    reload();
    const run=(op,options={},ev={})=>ipc({sender:wc,senderFrame:wc.mainFrame,...ev},{op,...options});
    const approve=async(op,options)=>run("confirm",{token:(await run(op,options)).token});
    return {wc,host,run,approve,reload};
  }
  return {launch,storage,keys,folder,base};
}
test("未开启时保留原有手动备份、恢复与隐私会话，退出后保持临时状态",async t=>{
  const {launch,folder}=session(t);
  const {host,run,approve}=launch();
  await approve("resource",{name:"草稿",text:"保留临时环境资料"});
  await assert.rejects(run("saveLocal",{private:true}),/隐私/);
  assert.equal((await run("saveLocal")).saved,true);
  host.privacy(true);
  await assert.rejects(run("resumeLocal"),/隐私/);
  host.privacy(false);
  assert.equal((await run("status")).resources.length,0);
  await approve("resumeLocal");
  assert.equal((await run("status")).resources[0].name,"草稿");
  host.close();
  assert.equal((await launch().run("status")).resources.length,0);
  assert.deepEqual(fs.readdirSync(folder),["engine-v2.bin"]);
});
test("主窗口双步授权，拒绝嵌入帧、过期请求、路径和持久化权限扩展",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.now()});
  const {launch,folder}=session(t);
  const {run,reload,wc,host}=launch();
  const empty=await run("continuity");
  assert.equal(empty.persistence,false);
  assert.equal(empty.scheduler,false);
  await assert.rejects(run("enableContinuity",{},{senderFrame:{...wc.mainFrame}}),/主窗口/);
  await assert.rejects(run("enableContinuity",{private:true}),/隐私/);
  await assert.rejects(run("enableContinuity",{directory:folder,allowPapers:true}),/预设/);
  const pending=await run("enableContinuity");
  assert.equal(pending.preview.resume,false);
  await assert.rejects(run("confirm",{token:randomUUID()}));
  await assert.rejects(run("confirm",{token:pending.token,private:true}));
  reload("https://example.invalid");
  await assert.rejects(run("confirm",{token:pending.token}),/主窗口/);
  reload();
  await assert.rejects(run("confirm",{token:pending.token}));
  const second=await run("enableContinuity");
  await run("stop");
  await assert.rejects(run("confirm",{token:second.token}));
  const stale=await run("enableContinuity");
  t.mock.timers.tick(600000);
  await assert.rejects(run("confirm",{token:stale.token}),/失效/);
  host.privacy(true);
  await assert.rejects(run("enableContinuity"),/隐私/);
  assert.deepEqual(fs.readdirSync(folder),[]);
});
test("首次启用继承资料，重新载入主窗口即恢复并定时完成已批准的本机研究",async t=>{
  t.mock.timers.enable({apis:["setInterval"]});
  const {launch,storage,keys,base}=session(t);
  const a=launch();
  const note="合成标注，试验前后保持温度一致。";
  await a.approve("settings",{learn:true,level:3});
  await a.approve("resource",{name:"合成数据",text:note});
  assert(!fs.existsSync(base));
  assert.equal((await a.approve("enableContinuity")).enabled,true);
  const settings=await a.run("continuity");
  assert(settings.scheduler&&settings.persistence);
  assert(!settings.online&&!settings.handoff&&!settings.training);
  const state=await a.run("status");
  assert.equal(state.learn,true);
  const id=state.resources[0].id;
  assert.equal((await a.run("read",{resource:id})).text,note);
  await a.approve("mission",{ids:[id],model:false,text:"对照试验条件有哪些不足？"});
  a.host.close();
  assert.equal(a.wc.listenerCount("did-finish-load"),0);
  assert.deepEqual(fs.readdirSync(base).sort(),["enabled.bin","profile-v3.sqlite"]);
  for(const name of fs.readdirSync(base)){
    const bytes=fs.readFileSync(path.join(base,name));
    assert(!bytes.includes(note));
    assert(!bytes.includes([...keys.values()][0]));
  }
  const reads=storage.reads,b=launch();
  assert.equal(storage.reads,reads+1);
  b.host.privacy(true);
  await assert.rejects(b.run("continuity"),/隐私/);
  t.mock.timers.tick(15000);await turn();
  b.host.privacy(false);
  assert.equal((await b.run("continuity")).missions[0].status,"scheduled");
  b.reload();
  t.mock.timers.tick(15000);await turn();
  assert.equal((await b.run("continuity")).missions[0].status,"done");
  assert.equal((await b.run("status")).resources.length,2);
  assert.deepEqual(await b.run("disableContinuity"),{enabled:false,saved:true,scheduler:false});
  b.host.close();
  const c=launch();
  assert.equal((await c.run("continuity")).scheduler,false);
  assert.equal((await c.run("status")).resources.length,0);
  const recover=await c.run("enableContinuity");
  assert.equal(recover.preview.resume,true);
  assert.equal((await c.run("confirm",{token:recover.token})).resumed,true);
  assert.equal((await c.run("status")).resources.length,2);
  assert.equal((await c.run("read",{resource:id})).text,note);
});
test("密钥不可用或被替换时不落明文、不覆盖档案，仍可关闭开机恢复",async t=>{
  const {launch,folder,storage,base}=session(t);
  const a=launch();
  storage.unlocked=false;
  await assert.rejects(a.run("enableContinuity"),/不可用/);
  assert.deepEqual(fs.readdirSync(folder),[]);
  storage.unlocked=true;
  await a.approve("enableContinuity");
  a.host.close();
  const db=path.join(base,"profile-v3.sqlite"),key=path.join(base,"enabled.bin");
  const contents=fs.readFileSync(db);
  storage.unlocked=false;
  const b=launch();
  await assert.rejects(b.run("status"),/不可用/);
  storage.unlocked=true;
  fs.writeFileSync(key,randomBytes(48));
  await assert.rejects(b.run("status"),/解锁/);
  assert.equal((await b.run("disableContinuity")).enabled,false);
  assert.equal((await b.run("continuity")).persistence,false);
  assert.deepEqual(fs.readFileSync(db),contents);
});
test("拒绝明文凭据和带硬链接的开关文件，保留原有资料",async t=>{
  const {launch,storage,base}=session(t);
  const {approve,run,host}=launch();
  await approve("resource",{name:"练习",text:"原有资料"});
  const wrap=storage.encryptString;
  storage.encryptString=value=>Buffer.from(value);
  await assert.rejects(approve("enableContinuity"),/解锁/);
  assert(!fs.existsSync(base));
  assert.equal((await run("status")).resources[0].name,"练习");
  storage.encryptString=wrap;
  await approve("enableContinuity");
  host.close();
  const key=path.join(base,"enabled.bin");
  const bytes=fs.readFileSync(key);
  fs.linkSync(key,path.join(base,"duplicate"));
  await assert.rejects(launch().run("status"),/异常/);
  assert.deepEqual(fs.readFileSync(key),bytes);
});

test("桌面临时本机能力只经系统选择器和确认开放，口令不回显，停止、刷新和撤权即时生效",async t=>{
  const {launch,folder}=session(t);
  const doc=path.join(folder,"测试.txt"),shared=path.join(folder,"sync");
  fs.writeFileSync(doc,"演示");fs.mkdirSync(shared);
  const syncPassword=randomUUID();
  let allow=false,waiting;
  const dialog={
    async showOpenDialog(_,opts){
      return {canceled:false,filePaths:[opts.properties.includes("openFile")?doc:shared]};
    },
    async showMessageBox(_,opts){
      assert(!JSON.stringify(opts).includes(syncPassword));assert.equal(opts.defaultId,0);
      if(waiting)return waiting;
      return {response:allow?1:0};
    }
  };
  const {run,approve,reload}=launch(dialog);
  const wanted={programs:["diff"],documents:true,syncPassword};
  await assert.rejects(run("grantSession",wanted),/加密档案/);
  await approve("enableContinuity");
  await assert.rejects(run("grantSession",{...wanted,directory:shared}));
  await assert.rejects(run("grantSession",{...wanted,programs:["shell"]}));
  await assert.rejects(run("grantSession",{...wanted,private:true}));
  assert((await run("grantSession",wanted)).canceled);
  assert.deepEqual(await run("programs"),[]);
  allow=true;
  const connected=await run("grantSession",wanted);
  assert(!JSON.stringify(connected).includes(syncPassword));
  assert.equal((await run("programs"))[0].action,"diff");
  assert.equal((await run("syncStatus")).available,true);
  assert.deepEqual((await run("continuity")).handoff,{inputs:["测试.txt"],write:false});
  await run("revokeSession");
  assert.deepEqual(await run("programs"),[]);
  assert.equal((await run("syncStatus")).available,false);
  await run("grantSession",wanted);reload();
  assert.deepEqual(await run("programs"),[]);
  let finish;
  waiting=new Promise(r=>{finish=r});
  const late=assert.rejects(run("grantSession",wanted));
  await turn();await run("stop");finish({response:1});await late;
  assert.deepEqual(await run("programs"),[]);
  assert.equal(fs.readdirSync(shared).length,0);
});

test("原桌面宿主逐次确认桌面协作输出，取消、撤权和隐私状态阻止写入",async t=>{
  const {launch,folder}=session(t),out=path.join(folder,"reports");
  fs.mkdirSync(out);
  let consent=true;
  const lines=[];
  const {run,approve,host}=launch({
    showOpenDialog:async()=>({filePaths:[out]}),
    showMessageBox:async(_,options)=>{
      lines.push(options.detail);assert.equal(options.defaultId,0);
      return {response:consent?1:0};
    }
  });
  await approve("enableContinuity");
  const request={desktop:true,programs:["chart","document","sheet"],write:true};
  await assert.rejects(run("grantSession",{...request,pid:1}));
  assert.equal((await run("grantSession",request)).desktop,true);
  assert.match(lines[0],/窗口标题/);
  const job={source:{text:"7,8"},formats:["json"],write:true};
  consent=false;await assert.rejects(approve("desktopTransfer",job),/取消/);
  assert.equal(lines.length,2);
  assert.deepEqual(fs.readdirSync(out),[]);
  consent=true;
  const result=await approve("desktopTransfer",job);
  assert.match(lines.at(-1),/7,8/);
  assert.equal(fs.readdirSync(out).length,1);
  assert(fs.existsSync(path.join(out,result.receipt.folder,"report.json")));
  await run("revokeSession");
  await assert.rejects(run("desktopTransfer",job),/权限/);
  await assert.rejects(run("windowList"),/授权/);
  host.privacy(true);
  await assert.rejects(run("grantSession",request),/隐私/);
});
