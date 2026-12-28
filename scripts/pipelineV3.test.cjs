"use strict";
// Integration tests use a freshly compiled, isolated engine. The scheduler here
// uses real timers. The only simulated externally visible failure is a crash
// between publishing a report and committing its checkpoint.
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID,createHash}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {compile}=require("./compile-engine.cjs");

const temp=fs.realpathSync.native(os.tmpdir());
function makeRoot() {
  const dir=fs.mkdtempSync(path.join(temp,"dongbean-pipeline-"));
  assert(path.isAbsolute(dir));
  return dir;
}
function checkDir(dir) {
  const real=fs.realpathSync.native(dir);
  assert(path.isAbsolute(dir));
  assert.equal(real,dir);
  assert.equal(path.dirname(real),temp);
  assert.match(path.basename(real),/^dongbean-pipeline-[A-Za-z0-9_-]{6}$/);
  assert(!fs.lstatSync(real).isSymbolicLink());
  return real;
}
function clean(dir) {
  fs.rmSync(checkDir(dir),{recursive:true,maxRetries:6,retryDelay:160});
}
let openEngine,buildRoot;
before(async()=>{
  buildRoot=makeRoot();
  await compile(checkDir(buildRoot));
  openEngine=require(path.join(buildRoot,"engine.cjs")).openEngine;
});
after(()=>{if(buildRoot)clean(buildRoot)});
const py=process.env.DONGBEAN_DOC_PYTHON||path.resolve(process.env.LOCALAPPDATA||"","Programs/Python/Python311/python.exe");
const local={skip:!fs.existsSync(py)?"缺少本机文档 Python":false};
const name="材料.txt";
const task={files:[name],formats:["json"],model:false,text:"核对两次实验之间的条件差异。"};
const folders=dir=>fs.readdirSync(dir).filter(n=>n.startsWith("DongBean-"));
function sandbox(t,overrides={}) {
  const root=makeRoot();
  const subdir=n=>{const d=path.join(checkDir(root),n);fs.mkdirSync(d);return d};
  const vault={directory:subdir("vault"),password:randomUUID()};
  const shared=subdir("shared"),other=subdir("other");
  fs.writeFileSync(path.join(shared,name),"条件甲固定，第二次未记录温度。",{flag:"wx"});
  fs.writeFileSync(path.join(other,name),"另一档案的测试数据。",{flag:"wx"});
  const handoff={directory:shared,inputs:[name],write:true};
  let host;
  const close=()=>{host?.close();host=undefined};
  const start=(options={})=>{
    close();
    host=openEngine({vault,handoff,...overrides,...options});
  };
  const run=(op,args={})=>host.dispatch({op,...args});
  const confirm=p=>run("confirm",{token:p.token});
  const approve=async(op,args)=>confirm(await run(op,args));
  const status=id=>run("missionStatus",{id});
  t.after(()=>{close();clean(root)});
  start();
  return {root,vault,shared,other,handoff,run,start,close,confirm,approve,status,
    snapshot:()=>host.snapshot(),restore:data=>host.restore(data)};
}
async function eventually(check,timeout=18000) {
  const end=Date.now()+timeout;
  do {
    try {const result=await check();if(result)return result}
    catch(e){if(!/请先结束上一项操作/.test(e.message))throw e}
    await delay(50);
  } while(Date.now()<end);
  assert.fail("超过预定时限，后台任务未达到预期状态。");
}

test("未授权的目录与文档、格式、联网和隐私任务不进入调度队列",async t=>{
  const {run,start,handoff,shared}=sandbox(t,{handoff:undefined});
  await assert.rejects(run("relay",{name}));
  await assert.rejects(run("mission",task));
  start({handoff:{...handoff,write:false}});
  await assert.rejects(run("mission",task));
  start({handoff});
  for(const extra of [{files:["../材料.txt"]},{files:["其他.txt"]},{formats:["js"]},{formats:["json","json"]},
    {query:"public optics"},{private:true},{rounds:13},{minutes:0},{delayMinutes:-1}])
    await assert.rejects(run("mission",{...task,...extra}));
  const preview=await run("mission",task);
  await assert.rejects(run("confirm",{token:randomUUID()}));
  assert.equal((await run("tick")).idle,true);
  await run("discard");
  await assert.rejects(run("confirm",{token:preview.token}));
  assert.deepEqual((await run("continuity")).missions,[]);
  assert.deepEqual(fs.readdirSync(shared),[name]);
});

test("进入隐私请求后，不能确认先前的研究授权",async t=>{
  const {run}=sandbox(t);
  const p=await run("mission",task);
  await assert.rejects(run("confirm",{token:p.token,private:true}));
  assert.deepEqual((await run("continuity")).missions,[]);
});

test("过期、停止、重启与重复使用的确认令牌均不可运行",async t=>{
  let at=Date.now();
  const clock=()=>at;
  t.mock.method(Date,"now",clock);
  const {run,confirm,shared,start}=sandbox(t,{clock});
  const expired=await run("mission",task);
  assert(Number.isSafeInteger(expired.until)&&expired.until>at);
  at=expired.until+1;
  await assert.rejects(confirm(expired));
  const stopped=await run("mission",task);
  await run("stop");
  await assert.rejects(confirm(stopped));
  const stale=await run("mission",task);
  start();
  await assert.rejects(confirm(stale));
  assert.deepEqual((await run("continuity")).missions,[]);
  const valid=await run("mission",task);
  await confirm(valid);
  await assert.rejects(confirm(valid));
  assert.equal((await run("continuity")).missions.length,1);
  assert.deepEqual(fs.readdirSync(shared),[name]);
});

test("自动轮询等待本人批准，只发布一次，重启后不得重复完成轮次",local,async t=>{
  const {run,confirm,shared,start,status}=sandbox(t,{scheduler:true,pollMs:1000});
  assert.equal((await run("continuity")).scheduler,true);
  const p=await run("mission",task);
  await delay(1300);
  assert.deepEqual((await run("continuity")).missions,[]);
  assert.deepEqual(fs.readdirSync(shared),[name]);
  const {id}=await confirm(p);
  const finished=await eventually(async()=>{
    const m=await status(id);
    if(m.status==="paused")throw Error(m.problem);
    return m.status==="done"&&m;
  });
  assert.equal(finished.completed,1);
  assert.equal(finished.history.length,1);
  assert.equal((await run("runtime")).running,false);
  assert.equal(folders(shared).length,1);
  assert.match((await run("read",{resource:finished.last.resource})).text,/条件甲固定/);
  start();
  await delay(1150);
  assert.equal((await status(id)).completed,1);
  assert.equal((await run("status")).resources.length,1);
  assert.equal(folders(shared).length,1);
  assert.equal((await run("tick",{id})).idle,true);
});

test("停止正在取材的任务不会发布半成品，重启后必须明确恢复",local,async t=>{
  const {run,shared,start,approve,status}=sandbox(t);
  const {id}=await approve("mission",task);
  const running=assert.rejects(run("tick",{id}));
  await run("stop");
  await running;
  assert.equal((await status(id)).status,"paused");
  start();
  assert.equal((await run("continuity")).paused,true);
  assert.equal((await run("tick",{id})).idle,true);
  assert.equal((await run("status")).resources.length,0);
  assert.deepEqual(fs.readdirSync(shared),[name]);
  await approve("resumeWork");
  assert.equal((await run("tick",{id})).idle,true);
  await approve("resumeMission",{id});
  assert.equal((await run("tick",{id})).completed,1);
  assert.equal(folders(shared).length,1);
});

test("空闲时停止同样暂停已排程的后续轮次，重启和计时器不会自行解除",local,async t=>{
  let at=Date.now();
  const {run,start,shared,approve,status}=sandbox(t,{clock:()=>at});
  const {id}=await approve("mission",{...task,rounds:2,minutes:1});
  const first=await run("tick",{id});
  assert.equal(first.completed,1);
  assert.equal(first.status,"scheduled");
  assert(first.due>at);
  await run("stop");
  assert.equal((await run("continuity")).paused,true);
  at=first.due+1;
  start({scheduler:true,pollMs:1000});
  await delay(1250);
  assert.equal((await run("continuity")).paused,true);
  assert.equal((await run("tick",{id})).idle,true);
  assert.equal((await status(id)).completed,1);
  assert.equal(folders(shared).length,1);
  await approve("resumeWork");
  await eventually(async()=>(await status(id)).completed===2);
  assert.equal(folders(shared).length,2);
});

test("授权绑定输入目录和写入范围，检查点不得在另一目录继续",local,async t=>{
  const {run,start,approve,status,shared,other,handoff}=sandbox(t);
  const {id}=await approve("mission",task);
  assert.equal((await run("tick",{id,singleStage:true})).stage,"choose");
  start({handoff:{...handoff,directory:other}});
  await assert.rejects(run("tick",{id}),/授权/);
  assert.equal((await status(id)).status,"paused");
  for(const patch of [{directory:other},{write:false},{inputs:[]}]){
    start({handoff:{...handoff,...patch}});
    await assert.rejects(approve("resumeMission",{id}),/授权/);
    assert.equal((await run("status")).resources.length,0);
  }
  assert.deepEqual(fs.readdirSync(other),[name]);
  assert.deepEqual(fs.readdirSync(shared),[name]);
  start();
  await approve("resumeMission",{id});
  assert.equal((await run("tick",{id})).completed,1);
  assert.equal(folders(other).length,0);
  assert.equal(folders(shared).length,1);
});

test("收集后输入变动时禁止发布旧证据，重新授权采集后读取新内容",local,async t=>{
  const {run,approve,status,start,shared}=sandbox(t);
  const {id}=await approve("mission",task);
  await run("tick",{id,singleStage:true});
  start();
  fs.writeFileSync(path.join(shared,name),"新材料记录了环境温度。");
  await assert.rejects(run("tick",{id}));
  assert.equal((await status(id)).status,"paused");
  assert.equal(folders(shared).length,0);
  assert.equal((await run("status")).resources.length,0);
  await approve("resumeMission",{id,restart:true});
  const done=await run("tick",{id});
  assert.equal(done.completed,1);
  const note=await run("read",{resource:done.last.resource});
  assert.match(note.text,/新材料记录/);
  assert.doesNotMatch(note.text,/条件甲固定/);
});

test("导入环境不继承原档案待运行的任务、已有纠正与输出权限",async t=>{
  const {run,start,approve,confirm,shared}=sandbox(t);
  const password=randomUUID();
  const saved=await run("export",{password});
  await approve("mission",task);
  await approve("correction",{question:"核对记录时需要什么？",answer:"请列出依据。"});
  const preview=await run("import",{password,base64:saved.base64});
  assert.equal(preview.kind,"restore");
  assert.equal((await run("continuity")).missions.length,1);
  await confirm(preview);
  start();
  const state=await run("continuity");
  assert.deepEqual(state.missions,[]);
  assert.equal(state.paused,true);
  assert.equal((await run("growth")).available,0);
  assert.equal((await run("tick")).idle,true);
  assert.deepEqual(fs.readdirSync(shared),[name]);
});

test("宿主直接恢复与加密导入共用同一审批边界，取消时原任务应保留",async t=>{
  const {run,start,approve,confirm,snapshot,restore}=sandbox(t);
  const image=await snapshot();
  const {id}=await approve("mission",task);
  const canceled=await restore(image);
  assert.equal(canceled.kind,"restore");
  assert.equal((await run("continuity")).missions[0].id,id);
  await run("discard");
  await assert.rejects(confirm(canceled));
  assert.equal((await run("continuity")).missions[0].id,id);
  await confirm(await restore(image));
  start();
  assert.deepEqual((await run("continuity")).missions,[]);
  assert.equal((await run("continuity")).paused,true);
});

test("同一发布检查点重放时采纳完整的原批次，拒绝被改动的外部文件",local,async t=>{
  const {run,approve,start,close,root,vault,shared}=sandbox(t);
  const {id}=await approve("mission",task);
  for(const expected of ["choose","compute","analyze","review","publish"])
    assert.equal((await run("tick",{id,singleStage:true})).stage,expected);
  close();
  // A simulated crash restores only this test's own closed SQLite state, never user data.
  const file=path.join(checkDir(root),"vault","profile-v3.sqlite");
  assert.equal(path.dirname(file),vault.directory);
  assert.equal(fs.realpathSync.native(file),file);
  const checkpoint=fs.readFileSync(file);
  function replay(){
    close();
    assert(fs.lstatSync(file).isFile()&&fs.lstatSync(file).nlink===1);
    fs.writeFileSync(file,checkpoint);
    start();
  }
  start();
  const success=await run("tick",{id});
  const batch=success.last.receipt.folder;
  assert.match(batch,/^DongBean-[a-f0-9-]{36}$/i);
  const target=path.join(shared,batch,"report.json");
  assert.equal(fs.realpathSync.native(target),target);
  const first=fs.readFileSync(target);
  const when=fs.statSync(target).mtimeMs;
  replay();
  assert.equal((await run("tick",{id})).completed,1);
  assert.equal((await run("status")).resources.length,1);
  assert.deepEqual(folders(shared),[batch]);
  assert.equal(fs.statSync(target).mtimeMs,when);
  assert.deepEqual(fs.readFileSync(target),first);
  const replacement='{"source":"external edit"}';
  fs.writeFileSync(target,replacement);
  replay();
  await assert.rejects(run("tick",{id}));
  assert.equal(fs.readFileSync(target,"utf8"),replacement);
  assert.equal((await run("status")).resources.length,0);
  // Editing a report together with its plaintext receipt must not confer authority.
  const receipt=path.join(shared,batch,"receipt.json");
  const edited=JSON.parse(fs.readFileSync(receipt,"utf8"));
  edited.files[0].hash=createHash("sha256").update(replacement).digest("hex");
  fs.writeFileSync(receipt,JSON.stringify(edited));
  replay();
  await assert.rejects(run("tick",{id}));
  assert.equal(fs.readFileSync(target,"utf8"),replacement);
  assert.equal((await run("status")).resources.length,0);
  assert.deepEqual(folders(shared),[batch]);
});
