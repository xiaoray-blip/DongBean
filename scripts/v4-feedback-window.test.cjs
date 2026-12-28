"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {randomUUID}=require("node:crypto");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {installCompanion}=require("../electron/companion.cjs");
const root=process.resourcesPath??path.resolve(__dirname,"../release");
const runtime=name=>require(path.join(root,"engine",name+".cjs"));

// Real service, desktop adapter and encrypted synthetic journal. Only the
// native window, trainer and clock are simulated. No model process is run.
async function desktop(t){
  const tmp=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(tmp,"feedback-window-"));
  const folder=()=>fs.mkdtempSync(path.join(dir,"fixture-"));
  const old=process.resourcesPath,python=process.env.DONGBEAN_PYTHON;
  let app,engine;
  t.after(()=>{
    if(app)app.close();else engine?.close();
    if(old===undefined)delete process.resourcesPath;else process.resourcesPath=old;
    if(python===undefined)delete process.env.DONGBEAN_PYTHON;else process.env.DONGBEAN_PYTHON=python;
    assert.equal(path.dirname(fs.realpathSync.native(dir)),tmp);
    assert.match(path.basename(dir),/^feedback-window-[\w-]{6}$/);
    fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:120});
  });
  process.resourcesPath=root;
  process.env.DONGBEAN_PYTHON=process.execPath;
  let clock=0,drain=()=>{};
  t.mock.method(performance,"now",()=>clock);
  const training=Promise.withResolvers();
  t.mock.method(runtime("labTraining"),"training",()=>({
    status:()=>({selected:"",versions:[]}),binding:()=>({id:"",digest:""}),
    stop(){queueMicrotask(()=>drain())},
    train(){training.resolve();return new Promise(()=>{})}
  }));
  engine=runtime("engine").openEngine({modelDir:folder(),adapterDir:folder(),
    vault:{directory:folder(),password:randomUUID()},autoTrain:true,approveDesktop:async()=>true});
  t.mock.method(runtime("engine"),"openEngine",()=>engine);
  const entry="file:///fixture/index.html";
  const wc=Object.assign(new EventEmitter(),{mainFrame:{url:entry},getURL:()=>entry,isDestroyed:()=>false});
  const win={webContents:wc,isDestroyed:()=>false,isVisible:()=>true,isFocused:()=>true,isMinimized:()=>false};
  let dispatch;
  app=installCompanion({app:{isPackaged:true,getPath:()=>dir},safeStorage:{isEncryptionAvailable:()=>false},
    ipcMain:{handle(_name,run){dispatch=run}},dialog:{}});
  app.bind(win,entry);
  const send=req=>dispatch({sender:wc,senderFrame:wc.mainFrame},{op:"serviceAgent",...req},"notice-v1");
  const approve=async(op,args)=>engine.dispatch({op:"confirm",token:(await engine.dispatch({op,...args})).token});
  await approve("settings",{learn:true,needs:true,level:3});
  await engine.feedbackCenter({action:"configure",enabled:true,habits:true,memory:true,includePreferences:false,
    assistMemory:true,platformMemory:true});
  const start=async()=>{
    const rows=(tag,n)=>Array.from({length:n},(_,i)=>({question:tag+"示例问题"+i,answer:tag+"合成答复"+i}));
    await approve("correction",{samples:rows("验收",2),holdout:true});
    await approve("correction",{samples:rows("学习",6)});
    await approve("learningPolicy",{enabled:true,hours:1,threshold:6,rounds:1});
    const task=engine.dispatch({op:"tick"});
    await Promise.race([training.promise,task.then(()=>assert.fail("未启动合成作业"))]);
    drain=()=>{clock+=101};
    return {task};
  };
  return {send,engine,start};
}

test("T7 / TP0 自动训练让路耗尽反馈期限时，旧恢复不能写入，重新确认后才可恢复",async t=>{
  const {send,engine,start}=await desktop(t);
  const help=event=>send({action:"assist",kind:"create",event});
  const paused=async()=>(await engine.feedbackCenter({action:"assistSignals",agent:true,service:"create",event:"read"})).assistance.paused;
  assert.equal((await help("pause")).recorded,true);
  assert.equal(await paused(),true);
  const {task}=await start();
  const result=await help("resume");
  assert.equal((await task).deferred,true);
  assert.equal(result.feedbackUnconfirmed,true);
  assert.equal(await paused(),true);
  assert.equal((await help("resume")).recorded,true);
  assert.equal(await paused(),false);
});

// Move the clock or replace the owner at the same boundary as a queued
// host write. Record commits, not just the service's response.
function queuedJournal(t){
  let clock=0;
  t.mock.method(performance,"now",()=>clock);
  const service=runtime("serviceAgent").createServiceAgent();
  t.after(()=>service.reset());
  const commits=[];
  const profile={persistent:true,paused:false,research:false,level:4,actions:{}};
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),
    async feedback(req,beforeWrite){
      if((req.event&&req.event!=="read")||req.update){
        await host.queue?.(req);
        beforeWrite?.();
        commits.push(req.event??"update");
        if(req.event==="pause"||req.event==="resume")profile.paused=req.event==="pause";
      }
      return {enabled:true,changed:true,items:[],version:1,resources:{},platform:{...profile},assistance:{...profile}};
    }};
  return {service,host,commits,send:req=>service.handle(req,host),advance:ms=>{clock+=ms}};
}

test("T6 开场凭证排队至期限或被替代后不得写入，仍交付已验证的本机结果",async t=>{
  const {service,host,commits,send,advance}=queuedJournal(t);
  const run=()=>send({action:"execute",kind:"create",text:"a\nb\na",rules:["unique"]});
  for(const invalidate of [()=>advance(85),()=>service.supersede("create")]){
    host.queue=invalidate;
    const reply=await run();
    assert.equal(reply.verified,true);
    assert.equal(reply.session,"");
    assert.deepEqual(commits,[]);
  }
  delete host.queue;
  assert.ok((await run()).session);
  assert.deepEqual(commits,["open"]);
});

test("TP0 较早的恢复排队期间又收到暂停，旧恢复不能覆盖更新的设置",async t=>{
  const {host,commits,send}=queuedJournal(t);
  const help=event=>send({action:"assist",kind:"create",event});
  host.queue=req=>req.event==="resume"?help("pause"):undefined;
  assert.equal((await help("resume")).recorded,false);
  assert.deepEqual(commits,["pause"]);
  assert.equal((await help("status")).paused,true);
});

test("TP0 任务被替代或关闭资源时，已经排队的详情和资源反馈都不能提交",async t=>{
  const {service,host,commits,send}=queuedJournal(t);
  const {session}=await send({action:"execute",kind:"create",text:"a\nb\na",rules:["unique"]});
  assert.ok(session);
  host.queue=()=>service.supersede("create");
  assert.equal((await send({action:"detail",kind:"create",session,event:"active"})).recorded,false);
  const key="sample";
  const plan=await send({action:"resources",key,kind:"compare",text:"图表 合成筛选条件"});
  assert.equal(plan.scope,"local");
  host.queue=()=>service.leaveResources(key);
  await assert.rejects(send({action:"resourceOutcome",event:"keep",session:plan.session,id:plan.items[0].id}));
  assert.deepEqual(commits,["open"]);
});

async function moduleView(send){
  const taskId=randomUUID();
  const start=(event,args={})=>send({taskId,action:"platform",event,...args});
  const {design}=await start("design",{goal:"逐行去重"});
  const call=(event,args={})=>start(event,{version:design.version,...args});
  const run=()=>call("run",{inputs:{[design.fields[0].id]:"3\n2\n1\n1"}});
  return {call,run};
}

test("T7 模块回执和撤回各守期限，超时保留已验证输出，不生成迟到证据",async t=>{
  const {host,commits,send,advance}=queuedJournal(t);
  const view=await moduleView(send);
  host.queue=()=>advance(101);
  const late=await view.run();
  assert.equal(late.verified,true);
  assert.equal(late.cycle.journalIncomplete,true);
  assert.deepEqual(commits,[]);
  delete host.queue;
  const fresh=await view.run();
  assert.ok(fresh.suggestion);
  host.queue=()=>advance(101);
  const correction=await view.call("dismiss",{suggestionId:fresh.suggestion.id});
  assert.equal(correction.feedbackUnconfirmed,true);
  assert.deepEqual(commits,["complete"]);
});

test("TP0 模块离开撤销本次运行的写入，已明确发出的暂停仍可完成",async t=>{
  const {host,commits,send}=queuedJournal(t);
  const a=await moduleView(send),b=await moduleView(send);
  host.queue=()=>a.call("leave");
  await assert.rejects(a.run());
  assert.deepEqual(commits,[]);
  host.queue=()=>b.call("leave");
  await assert.rejects(b.call("pause"));
  assert.deepEqual(commits,["pause"]);
});

test("TP0 模块旧恢复过期或被同领域新暂停替换时不得提交",async t=>{
  const {host,commits,send,advance}=queuedJournal(t);
  const a=await moduleView(send),b=await moduleView(send);
  assert.equal((await a.call("pause")).paused,true);
  host.queue=()=>advance(101);
  await assert.rejects(a.call("resume"));
  assert.deepEqual(commits,["pause"]);
  host.queue=req=>req.event==="resume"?b.call("pause"):undefined;
  await assert.rejects(a.call("resume"));
  assert.deepEqual(commits,["pause","pause"]);
  delete host.queue;
  assert.equal((await a.call("resume")).paused,false);
  assert.deepEqual(commits,["pause","pause","resume"]);
});
