"use strict";
// Run after build:engine. Use the production IPC handlers, compiled planner,
// encrypted jobs vault and BM25 index. No GUI, device, network or user profile.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {randomUUID,randomBytes}=require("node:crypto");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {installCompanion}=require("../electron/companion.cjs");
const {installWorkDiscovery}=require("../electron/workDiscovery.cjs");
const {createBackgroundBoundary}=require("../electron/learningIpc.cjs");
const {emptyIndex,rebuildInverted,saveIndex}=require("../electron/crawlIndex.cjs");
const {crawlSearch}=require("../electron/crawler.cjs");

function desktop(t,{indexed=false}={}){
  const parent=fs.realpathSync.native(os.tmpdir());
  const folder=fs.mkdtempSync(path.join(parent,"dongbean-resources-"));
  const keys=new Map(),ipc=new Map(),guests=new Map(),network=[];
  const safeStorage={
    isEncryptionAvailable:()=>true,
    encryptString(value){const id=randomBytes(40);keys.set(id.toString("hex"),value);return id},
    decryptString(id){return keys.get(id.toString("hex"))}
  };
  const entry="file:///fixture/index.html";
  const wc=Object.assign(new EventEmitter(),{getURL:()=>entry,isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{webContents:wc,isDestroyed:()=>false,isMinimized:()=>false,isVisible:()=>true,isFocused:()=>true});
  const background=createBackgroundBoundary(()=>{});
  const calls={apps:0,grant:0,allow:false,allowFeedback:true,notices:[],timings:0};
  let clock=0,host;
  const dialog={async showMessageBox(_win,options){
    if(options.title==="为当前任务查找公开资料"){calls.grant++;return {response:Number(calls.allow)}}
    if(options.message==="本机反馈与偏好授权"){
      assert.equal(options.defaultId,0);
      calls.notices.push(options.detail);
      return {response:Number(calls.allowFeedback)};
    }
    return {response:1};
  }};
  if(indexed){
    const index=emptyIndex();
    for(const host of ["docs.example","locked.example","127.0.0.1"]){
      const url="https://"+host+"/charts";
      index.pages[url]={url,title:"图表实例",text:"数据分析 图表实例 未展示的合成索引内容",host,fetchedAt:Date.now()};
    }
    rebuildInverted(index);saveIndex(folder,index);
  }
  const crawler={crawlSearch,async discoverWork(params){
    network.push(params);
    return {ok:true,sites:[
      {href:"https://docs.example/charts",title:"重复"},
      {href:"https://resource.example/guide",title:"公开目录指南",blurb:"使用图表工具"},
      {href:"https://localhost/",title:"无效"},
      {href:"https://resource.example/guide#dup",title:"重复"}
    ]};
  }};
  const register=(name,fn)=>ipc.set(name,fn);
  const resources=installWorkDiscovery({
    register,background,windowRef:()=>win,active:()=>true,canStart:()=>true,proxyReady:()=>true,
    dialog,webContents:{fromId:id=>guests.get(id)},userData:()=>folder,crawler,now:()=>{calls.timings++;return clock},
    leave:key=>host.leaveResources(key),
    apps:{async list(){calls.apps++;return [{id:"table",label:"示例表格",kinds:["data"]},{id:"camera",label:"示例相机",kinds:["board"]}]}}
  });
  host=installCompanion({app:{isPackaged:false,getPath:()=>folder},safeStorage,dialog,resources,
    ipcMain:{handle:register},onBoundary:background.onBoundary});
  host.bind(win,entry);
  t.after(()=>{
    host.close();
    assert.equal(path.dirname(fs.realpathSync.native(folder)),parent);
    assert.match(path.basename(folder),/^dongbean-resources-[\w-]{6}$/);
    fs.rmSync(folder,{recursive:true,maxRetries:5,retryDelay:150});
  });
  const run=(op,args={})=>ipc.get("dongbean:engine")({sender:wc,senderFrame:wc.mainFrame},{op,...args});
  const agent=(action,args={})=>run("serviceAgent",{action,...args});
  const plan=(args={})=>agent("resources",{kind:"compare",key:randomUUID(),...args});
  const approve=async(op,args)=>run("confirm",{token:(await run(op,args)).token});
  const send=(session,id,event,webContentsId)=>agent("resourceOutcome",{session,id,event,webContentsId});
  async function enable(resources=true){
    await approve("enableContinuity");
    await approve("settings",{learn:true,needs:true,level:3});
    const consent=await run("feedbackCenter",{action:"configure",enabled:true,habits:true,memory:true,
      includePreferences:true,...(resources?{resourceMemory:true}:{})});
    assert.equal(consent.feedback?.memory,true);
    assert.equal(consent.feedback.resourceMemory,resources);
  }
  function page(url,status=200,owner=wc){
    const id=guests.size+1;
    const guest=Object.assign(new EventEmitter(),{id,getURL:()=>url,isDestroyed:()=>false,
      hostWebContents:owner,getType:()=>"webview",isLoadingMainFrame:()=>false});
    guests.set(id,guest);resources.track(guest);
    guest.emit("did-navigate",{},url,status);
    guest.emit("did-finish-load");
    return guest;
  }
  return {run,agent,plan,send,enable,approve,ipc,host,win,page,advance:ms=>{clock+=ms},calls,network,crawler};
}

test("明确学习需求直达不同主题，旧的大类和任意外部指令不能劫持资源入口",async t=>{
  const {agent,plan,network}=desktop(t);
  for(const [text,kind,expected] of [
    ["我想学 Python，帮我找入门资料","study",/Python/],
    ["帮我找视频剪辑教程","media",/视频序列/],
    ["我想学视频剪辑","media",/视频序列/],
    ["我想看图表怎么做","compare",/ECharts/]
  ]){
    const goal=await agent("plan",{text});
    assert.equal(goal.kind,kind);
    if(kind==="media")assert.equal(goal.lesson,true);
    assert(goal.resourceTopic && goal.resourceTopic!==text);
    const offer=await plan({kind:goal.kind,text:goal.resourceTopic});
    assert(offer.ok);
    assert.match(offer.items[0].title,expected);
  }
  for(const text of ["我想学 Python，帮我运行脚本","我想学视频剪辑然后上传","找图表教程并发给我","别给我查找编程教程",
    "我想学 Python https://docs.example/","密码123，学习剪辑","我想学 Python，再专注"]){
    assert.equal((await agent("plan",{text})).ok,false,text);
  }
  assert.equal(network.length,0);
});

test("桌面端真实索引和显式应用发现，只有本机确认才会查询固定公共主题",async t=>{
  const {plan,network,calls,ipc}=desktop(t,{indexed:true});
  assert(!ipc.has("dongbean:work-discover")&&!ipc.has("dongbean:work-apps"));
  const args={text:"图表制作 合成占位",excludeHosts:["locked.example"]};
  const local=await plan(args);
  assert.equal(local.items.filter(x=>x.source==="index").length,1);
  assert(!JSON.stringify(local).includes("未展示的合成索引内容"));
  assert.equal(calls.apps+calls.grant+network.length,0);
  const requested={...args,apps:true,network:true,networkConsent:true};
  const denied=await plan(requested);
  assert.equal(denied.networkError,"denied");
  assert.equal(denied.items.filter(x=>x.source==="app").length,1);
  assert.equal(network.length,0);
  calls.allow=true;
  const granted=await plan(requested);
  assert.deepEqual(network[0].anchors,["数据分析","图表实例"]);
  assert(!JSON.stringify(network).includes("合成占位"));
  assert.equal(granted.items.filter(x=>x.source==="network").length,1);
  assert.equal(new Set(granted.items.map(x=>x.url)).size,granted.items.length);
  await plan(requested);
  assert.equal(calls.grant,2);
  await ipc.get("dongbean:work-revoke")();
  calls.allow=false;
  assert.equal((await plan(requested)).networkError,"denied");
  assert.equal(calls.grant,3);
  assert.equal((await plan({...requested,text:"个人信息.xlsx"})).ok,false);
  assert.equal((await plan({...requested,url:"https://docs.example/"})).ok,false);
  assert.equal(calls.grant,3);
});

test("未授权只保留显式的会话选择，隐私和离开使旧候选失效",async t=>{
  const {run,plan,send,host,page,advance,ipc}=desktop(t);
  const key=randomUUID(),a=await plan({key});
  assert.equal(a.scope,"session");
  const second=a.items[1],event=(name,id)=>send(a.session,second.id,name,id);
  const guest=page(second.url);
  assert((await event("open",guest.id)).ok);
  advance(20000);
  assert.equal((await event("used",guest.id)).recorded,false);
  assert((await event("keep")).recorded);
  assert.equal((await plan()).items[0].url,second.url);
  assert.equal((await run("feedbackCenter",{action:"status"})).feedback.hasStoredFeedback,false);
  await ipc.get("dongbean:work-leave")({},key);
  assert.equal((await event("keep")).ok,false);
  host.privacy(true);
  assert.equal((await plan()).ok,false);
  host.privacy(false);
  assert.equal((await plan()).items[0].url,a.items[0].url);
});

test("旧档案没有独立用途授权，不读取旧资源表也不新增记录",async()=>{
  const legacy={enabled:true,habits:true,memory:true,includePreferences:false,
    ratings:{},recent:[],signals:{},usage:{},resources:{version:1,rows:{"data/public/data":{kept:true}}}};
  const data={feedback:structuredClone(legacy),examples:[]};
  let writes=0,grants=0;
  const {create}=require("../electron/feedbackCenter.cjs");
  const center=create({data,persistence:true,now:Date.now,save(){writes++},
    context:()=>({learningAllowed:true,needsAllowed:true}),approve:async()=>{grants++}});
  const read=()=>center.handle({action:"resourceSignals"});
  assert.equal((await center.handle({action:"status"})).resourceMemory,false);
  assert.equal((await read()).enabled,false);
  assert.equal((await center.handle({action:"resourceSignals",version:1,
    update:{bucket:"data/public/data",value:{uses:1}}})).enabled,false);
  assert.deepEqual(data.feedback,legacy);
  assert.equal(writes,0);
  const config={action:"configure",enabled:true,habits:true,memory:true,includePreferences:false,resourceMemory:true};
  await assert.rejects(center.handle({...config,memory:false}));
  await assert.rejects(center.handle({...config,resourceMemory:"true"}));
  assert.equal(grants,0);
  await center.handle(config);
  assert.equal(grants,1);
  assert.deepEqual((await read()).resources,{});
});

test("旧版即时记忆授权跨重启不计时，新增用途必须经主机确认，撤回及清空立即切断",async t=>{
  const {run,enable,plan,page,advance,send,host,calls}=desktop(t);
  await enable(false);
  host.privacy(true);host.privacy(false);
  const old=await plan();
  assert.equal(old.scope,"session");
  const target=old.items[1],guest=page(target.url);
  const act=event=>send(old.session,target.id,event,guest.id);
  assert((await act("open")).ok);
  advance(30000);
  assert.equal((await act("used")).recorded,false);
  assert.equal(calls.timings,0);
  assert((await act("useful")).recorded);
  assert.equal((await plan()).items[0].url,target.url);
  const configure=resourceMemory=>run("feedbackCenter",{action:"configure",enabled:true,habits:true,
    memory:true,includePreferences:true,resourceMemory});
  calls.allowFeedback=false;
  assert.equal((await configure(true)).ok,false);
  assert.equal((await plan()).scope,"session");
  assert.equal(calls.notices.length,2);
  assert.match(calls.notices.at(-1),/前台连续使用满 15 秒/);
  assert.match(calls.notices.at(-1),/不外发、不用于训练/);
  calls.allowFeedback=true;
  assert.equal((await configure(true)).feedback.resourceMemory,true);
  assert.equal(calls.notices.length,3);
  assert.equal((await act("keep")).ok,false);
  const local=await plan();
  assert.equal(local.scope,"local");
  assert(!local.items.some(r=>r.kept||r.useful||r.observed));
  const retained=local.items[1];
  assert((await send(local.session,retained.id,"keep")).recorded);
  assert.equal((await configure(false)).feedback.resourceMemory,false);
  assert.equal((await send(local.session,retained.id,"useful")).ok,false);
  const revoked=await plan();
  assert.equal(revoked.scope,"session");
  assert(!revoked.items.some(r=>r.kept||r.useful||r.observed));
  assert.equal((await configure(true)).feedback.resourceMemory,true);
  const resumed=await plan();
  assert.equal(resumed.items[0].url,retained.url);
  assert.equal((await run("feedbackCenter",{action:"clear"})).feedback.resourceMemory,false);
  assert.equal((await send(resumed.session,resumed.items[0].id,"keep")).ok,false);
  assert.equal((await configure(true)).feedback.resourceMemory,true);
  assert(!(await plan()).items.some(r=>r.kept||r.useful||r.observed));
});

test("同类保留、降权、撤销、忘记返回同一批临时编号和重排后的卡片",async t=>{
  const {plan,send,enable}=desktop(t);
  await enable();
  const initial=await plan(),selected=initial.items[1];
  const event=name=>send(initial.session,selected.id,name);
  const ids=result=>result.items.map(x=>x.id);
  const changed=await event("keep");
  assert.equal(changed.session,initial.session);
  assert.equal(changed.scope,"local");
  assert.equal(changed.items[0].id,selected.id);
  assert.deepEqual(ids(changed).sort(),ids(initial).sort());
  const peers=changed.items.filter(x=>x.kept);
  assert(peers.length>=2);
  for(const row of peers){
    assert.match(row.reason,/保留/);
    for(const field of ["score","bucket","uses","day","order"])assert(!Object.hasOwn(row,field));
  }
  const dismissed=await event("dismiss");
  assert.deepEqual(ids(dismissed).slice(-peers.length),peers.map(x=>x.id));
  assert(dismissed.items.slice(-peers.length).every(x=>x.dismissed));
  const undone=await event("undo");
  assert.deepEqual(undone.items,changed.items);
  const forgotten=await event("forget");
  assert.deepEqual(forgotten.items,initial.items);
  assert.deepEqual((await event("forget")).items,initial.items);
});

test("真实桌面核验只接受成功且连续在前台的嵌入，重复独立使用才会改变顺序",async t=>{
  const {plan,enable,send,page,win,advance,run}=desktop(t);
  await enable();
  const prior=await plan();
  const stale=page(prior.items[1].url);
  const first=await plan();
  assert.equal(first.scope,"local");
  const target=first.items[1];
  const action=(offer,item,name,guest)=>send(offer.session,item.id,name,guest?.id);
  const emit=(name,guest)=>action(first,target,name,guest);
  for(const fake of [stale,page(target.url,404),page(first.items[0].url),page(target.url,200,{})]){
    assert.equal((await emit("open",fake)).ok,false);
  }
  assert.equal((await emit("useful")).ok,false);
  const hidden=page(target.url);
  assert((await emit("open",hidden)).ok);
  advance(14999);
  assert.equal((await emit("used",hidden)).ok,false);
  win.emit("hide");advance(1);
  assert.equal((await emit("used",hidden)).ok,false);
  const gap=page(target.url);
  await emit("open",gap);await emit("leave",gap);advance(20000);
  assert.equal((await emit("used",gap)).ok,false);
  const one=page(target.url);
  assert.equal((await emit("open",one)).recorded,false);
  advance(15100);
  const weak=await emit("used",one);
  assert(weak.recorded&&!weak.learned);
  assert.equal((await emit("used",one)).recorded,false);
  const second=await plan();
  assert.equal(second.items[0].url,first.items[0].url);
  assert.equal((await action(second,second.items[1],"open",one)).ok,false);
  const two=page(target.url);
  assert((await action(second,second.items[1],"open",two)).ok);
  advance(15000);
  const strong=await action(second,second.items[1],"used",two);
  assert(strong.recorded&&strong.learned);
  const third=await plan();
  assert.equal(third.items[0].url,target.url);
  assert.match(third.items[0].reason,/多次/);
  const status=(await run("feedbackCenter",{action:"status"})).feedback;
  assert.equal(status.ready,0);
  assert(!JSON.stringify(status).includes(target.url));
  assert((await action(second,second.items[1],"undo")).recorded);
  assert.equal((await plan()).items[0].url,first.items[0].url);
});

test("加密偏好可跨重启，保留、忽略、撤销、忘记有边界，停止后旧票不能复活",async t=>{
  const {run,plan,send,enable,host,approve}=desktop(t);
  await enable();
  const a=await plan();
  const second=a.items[1],event=name=>send(a.session,second.id,name);
  assert((await event("keep")).recorded);
  assert.equal((await event("keep")).recorded,false);
  assert((await event("dismiss")).dismissed);
  assert((await plan()).items.find(x=>x.url===second.url).dismissed);
  assert((await event("undo")).kept);
  host.privacy(true);host.privacy(false);
  assert.equal((await event("dismiss")).ok,false);
  const b=await plan();
  assert(b.items[0].kept);
  assert.equal(b.items[0].url,second.url);
  assert((await send(b.session,b.items[0].id,"forget")).recorded);
  assert.equal((await plan()).items[0].url,a.items[0].url);
  assert.equal((await send(b.session,b.items[0].id,"undo")).recorded,false);
  await assert.rejects(run("feedbackCenter",{action:"resourceSignals",update:{}}));
  await run("stop");
  assert.equal((await plan()).ok,false);
  await approve("resumeWork");
  assert.equal((await send(b.session,b.items[0].id,"keep")).ok,false);
  assert.equal((await plan()).scope,"local");
});

test("撤权中止在途抓取，迟到的结果无权签发资源凭据",async t=>{
  const {plan,crawler,calls,ipc}=desktop(t);
  calls.allow=true;
  let enter,finish;
  const started=new Promise(resolve=>{enter=resolve});
  crawler.discoverWork=({signal})=>new Promise(resolve=>{enter(signal);finish=resolve});
  const key=randomUUID();
  const pending=plan({key,network:true});
  const signal=await started;
  await ipc.get("dongbean:work-leave")({},key);
  assert(signal.aborted);
  finish({ok:true,sites:[{href:"https://late.example/",title:"不应返回"}]});
  assert.equal((await pending).ok,false);
});
