const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const cp=require("node:child_process");
const {EventEmitter}=require("node:events");
const {install}=require("../electron/nativeV2.cjs");

function fixture(t){
  const temp=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(temp,"dongbean-native-test-"));
  const before={...process.env};
  t.after(()=>{
    for(const key of ["SystemRoot","LOCALAPPDATA"])if(before[key])process.env[key]=before[key];else delete process.env[key];
    assert.equal(path.dirname(root),temp);
    assert.match(path.basename(root),/^dongbean-native-test-[a-zA-Z0-9_-]{6}$/);
    fs.rmSync(root,{recursive:true,force:true});
  });
  const win=Object.assign(new EventEmitter(),{isVisible:()=>true,isDestroyed:()=>false,isMinimized:()=>false,
    webContents:Object.assign(new EventEmitter(),{mainFrame:{},isDestroyed:()=>false})});
  const dialog={
    async showOpenDialog(_win,opts){assert(opts.properties.includes("dontAddToRecent"));return {filePaths:[root]}},
    async showMessageBox(_win,opts){assert.equal(opts.defaultId,0);assert.equal(opts.cancelId,0);return {response:1}}
  };
  process.env.SystemRoot=root;
  process.env.LOCALAPPDATA=root;
  const api=install({dialog,app:{getPath:()=>root,getGPUInfo:async()=>({gpuDevice:[{vendorId:4318}]})}});
  const call=(op,privateMode=false)=>api.call(win,{op,privateMode});
  const put=(name,data)=>{
    const filename=path.join(root,name);
    fs.mkdirSync(path.dirname(filename),{recursive:true});
    fs.writeFileSync(filename,data);
    return filename;
  };
  return {root,win,dialog,api,put,call};
}
test("项目检查的两次原生确认共享任务信号，撤销使下一步失效",async t=>{
  const {win,dialog,api}=fixture(t);
  let calls=0;
  const ctrl=new AbortController();
  dialog.showMessageBox=async(_win,opt)=>{
    assert.equal(opt.signal.aborted,false);
    ctrl.abort();
    assert.equal(opt.signal.aborted,true);
    return {response:1};
  };
  const result=await api.call(win,{op:"project",privateMode:false},
    {signal:ctrl.signal,prompt:show=>{calls++;return show()}});
  assert.equal(calls,2);
  assert.equal(result,null);
  assert.equal(win.listenerCount("hide"),0);
});
test("本机白名单只接受操作名和隐私标记，不接受参数或路径",async t=>{
  const {api,win,call}=fixture(t);
  for(const item of [null,"wsl",{op:"catalog"},{op:"monitor",privateMode:true,path:"C:\\"},
    {op:"code",privateMode:false,args:[]},{op:"__proto__",privateMode:false},{op:"toString",privateMode:true}]){
    await assert.rejects(api.call(win,item));
  }
  await assert.rejects(call("wsl",true));
  await assert.rejects(call("code",true));
});
test("只读结构检查忽略敏感文件，不启动项目，不暴露源码正文",async t=>{
  const {put,call,root}=fixture(t);
  put("secret.ts","unread");put("index.ts","not-shared");put("src/helpers.js","not-shared");
  put(".git/HEAD","ref: refs/heads/topic/demo\n");
  const idx=Buffer.alloc(12+72+20);
  idx.write("DIRC");idx.writeUInt32BE(2,4);idx.writeUInt32BE(1,8);
  idx.writeUInt32BE(100,12+36);idx.writeUInt16BE(8,12+60);idx.write("index.ts",12+62);
  put(".git/index",idx);
  t.mock.method(cp,"execFile",()=>assert.fail("No external process"));
  t.mock.method(cp,"spawn",()=>assert.fail("No external process"));
  const result=await call("project",true);
  assert.equal(result.branch,"topic/demo");
  assert.equal(result.count,2);
  assert.deepEqual(result.comparison,{changed:1,absent:1,samples:["index.ts"]});
  assert.doesNotMatch(JSON.stringify(result),/secret\.ts|not-shared/);
  assert(!JSON.stringify(result).includes(path.dirname(root)));
});
test("Git 指针、硬链接与不可识别的索引都不会引发越界读取",async t=>{
  const {put,root,call}=fixture(t);
  const pointer=put(".git","gitdir: ../outside");
  put("test.py","print(2)");
  assert.equal((await call("project")).comparison,null);
  fs.unlinkSync(pointer);
  put(".git/index","bogus");
  fs.linkSync(put(".hidden","ref: refs/heads/outside\n"),path.join(root,".git","HEAD"));
  const result=await call("project");
  assert.equal(result.count,1);
  assert(!result.branch.includes("outside"));
  assert.equal(result.comparison,null);
});
test("取消目录选择、取消确认以及审批窗口离开时不返回结果",async t=>{
  const {dialog,win,call,root}=fixture(t);
  dialog.showOpenDialog=async()=>({canceled:true});
  assert.equal(await call("project"),null);
  dialog.showOpenDialog=async()=>({filePaths:[root]});
  dialog.showMessageBox=async()=>({response:0});
  assert.equal(await call("project"),null);
  dialog.showMessageBox=async()=>{win.webContents.emit("did-start-navigation");return {response:1}};
  assert.equal(await call("project"),null);
  assert.equal(win.listenerCount("closed"),0);assert.equal(win.webContents.listenerCount("did-start-navigation"),0);
});
test("系统快照读取本机计数器并阻挡重入，不需要外部命令",async t=>{
  const {call}=fixture(t);
  t.mock.method(cp,"execFile",()=>assert.fail());
  const pending=call("monitor");
  await assert.rejects(call("catalog"),/当前本机操作/);
  const result=await pending;
  assert(result.cores>0);
  assert(result.cpu===null||result.cpu>=0&&result.cpu<=100);
  assert(result.ram.total>0);assert(result.disk.total>0);
  assert.deepEqual(result.gpus,["NVIDIA"]);
});
test("WSL 查询仅使用固定参数，取消和导航均不启动进程",{skip:process.platform!=="win32"},async t=>{
  const {root,call,dialog,win,put}=fixture(t);
  process.env.SystemRoot=root;
  const file=put("System32/wsl.exe","dummy");
  const probe=t.mock.method(cp,"execFile",(exe,args,opts,done)=>{
    assert.equal(exe,file);assert.deepEqual(args,["--list","--verbose"]);assert.equal(opts.shell,false);
    assert.equal(opts.windowsHide,true);assert(opts.timeout<10000);assert(opts.maxBuffer<=65536);
    done(null,Buffer.from("名称 状态 版本\r\nTest Stopped 2\r\n","utf16le"));
  });
  assert.match(await call("wsl"),/Test Stopped 2/);
  dialog.showMessageBox=async()=>({response:0});
  assert.equal(await call("wsl"),null);
  dialog.showMessageBox=async()=>{win.emit("hide");return {response:1}};
  assert.equal(await call("wsl"),null);
  assert.equal(probe.mock.callCount(),1);
});
test("原生目录保留检测能力，旧启动请求不可在咚豆外打开应用",{skip:process.platform!=="win32"},async t=>{
  const {root,call,put,dialog}=fixture(t);
  process.env.LOCALAPPDATA=root;
  put("Programs/Microsoft VS Code/Code.exe","dummy");
  const launch=t.mock.method(cp,"spawn",()=>assert.fail("unexpected external process"));
  const run=t.mock.method(cp,"execFile",()=>assert.fail("unexpected external process"));
  const prompt=t.mock.method(dialog,"showMessageBox",()=>assert.fail("unexpected launch prompt"));
  const catalog=await call("catalog");
  assert.equal(catalog.find(row=>row.id==="code").available,true);
  for(const op of ["code","word","excel","ppt","vmware"]){
    await assert.rejects(call(op),/应用与网页/);
    await assert.rejects(call(op,true),/隐私模式/);
  }
  assert.equal(launch.mock.callCount()+run.mock.callCount()+prompt.mock.callCount(),0);
});
