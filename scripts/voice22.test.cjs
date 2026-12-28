// All tests replace process creation and the native permission prompt. Never opens a microphone.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {PassThrough}=require("node:stream");
const fs=require("node:fs");
const source=fs.readFileSync(require.resolve("../electron/voice22.cjs"),"utf8");
function fixture(confirm=async()=>({response:1})){
  const app=new EventEmitter(),win=new EventEmitter(),jobs=[],prompts=[];
  win.webContents=new EventEmitter();win.isDestroyed=()=>false;
  win.isVisible=()=>true;win.isMinimized=()=>false;
  const module={exports:{}};
  const imports={
    "node:fs":{existsSync:()=>true},"node:path":require("node:path").win32,
    "node:readline":require("node:readline"),
    "node:child_process":{spawn:(file,args,options)=>{
      const p=Object.assign(new EventEmitter(),{file,args,options,exitCode:null,stdout:new PassThrough(),stdin:new PassThrough(),killed:false,kill(){this.killed=true}});
      jobs.push(p);
      return p;
    }}
  };
  new Function("module","require","process",source)(module,name=>imports[name],{platform:"win32",env:{LOCALAPPDATA:"C:\\sandbox"}});
  const api=module.exports.createVoice22({app,root:"C:\\app",dialog:{showMessageBox:(w,opts)=>{prompts.push(opts);return confirm(w,opts)}}});
  return {win,app,jobs,prompts,call:(payload,scope)=>api.call(win,payload,scope),close:api.close};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test("本机语音按本次预算停止，失效确认不启动麦克风，已开始的合成工作被终止",async()=>{
  const late=Promise.withResolvers();
  const held=fixture(()=>late.promise);
  const owner=new AbortController();
  const wait=held.call("start",{signal:owner.signal});
  assert.equal(held.prompts[0].signal,owner.signal);
  owner.abort();
  late.resolve({response:1});
  await assert.rejects(wait);
  assert.equal(held.jobs.length,0);
  const active=fixture();
  const second=new AbortController();
  const start=active.call("start",{signal:second.signal});
  await tick();
  second.abort();
  await assert.rejects(start,/取消/);
  assert.equal(active.jobs[0].killed,true);
  assert.equal(await active.call("status"),"idle");
  assert.equal(active.win.listenerCount("hide"),0);
});
test("拒绝和未授权参数不启动录音，确认框默认取消",async()=>{
  const f=fixture(async()=>({response:0}));
  await assert.rejects(f.call({approved:true}),/无效/);
  assert.equal(await f.call("start"),"");
  assert.equal(f.prompts[0].defaultId,0);
  assert.equal(f.jobs.length,0);
  assert.equal(await f.call("status"),"idle");
});
test("每次单独确认，支持提前结束和本地识别，精确清理监听器",async()=>{
  const f=fixture();
  for(let i=0;i<2;i++){
    const text=f.call("start");await tick();
    assert.equal(await f.call("status"),"starting");
    await assert.rejects(f.call("start"),/已有/);
    const p=f.jobs[i];
    assert.deepEqual(p.args,["-I","-B","C:\\app\\voice22.py"]);
    assert.equal(p.stdin.read().toString(),"1");
    p.stdout.write('{"state":"recording"}\n');
    assert.equal(await f.call("status"),"recording");
    await f.call("stop");assert.equal(p.stdin.read().toString(),"s");
    assert.equal(await f.call("status"),"transcribing");
    p.stdout.write('{"state":"transcribing"}\n{"text":"合成测试"}\n');
    assert.equal(await text,"合成测试");
    assert.equal(p.killed,true);
    assert.equal(f.win.listenerCount("hide"),0);
    assert.equal(f.win.webContents.listenerCount("did-start-navigation"),0);
  }
  assert.equal(f.prompts.length,2);
});
test("切换页面、隐藏、主动取消或退出时停止，无残留录音任务",async()=>{
  for(const cancel of [f=>f.call("cancel"),f=>f.win.emit("hide"),f=>f.win.emit("minimize"),f=>f.win.webContents.emit("did-start-navigation",{},"",false,true),f=>f.close()]){
    const f=fixture(),request=f.call("start");
    await tick();cancel(f);
    await assert.rejects(request,/取消/);
    assert.equal(f.jobs[0].killed,true);
    assert.equal(await f.call("status"),"idle");
  }
});
test("确认期间销毁窗口，迟到的同意不生效",async()=>{
  let answer;
  const f=fixture(()=>new Promise(resolve=>{answer=resolve}));
  const request=f.call("start");
  f.win.emit("closed");
  answer({response:1});
  assert.equal(await request,"");
  assert.equal(f.jobs.length,0);
});
