"use strict";
// Production desktop handlers, private model bridge, service engine and DNS
// adapter. Everything beyond the process is intercepted before it can connect.
const {test,before,after,beforeEach}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),vm=require("node:vm");
const {randomUUID,randomBytes}=require("node:crypto");
const {EventEmitter}=require("node:events");
const {setImmediate:tick}=require("node:timers/promises");
const {compile}=require("./compile-engine.cjs");
const {connectModels,assessmentEndpoint}=require("../electron/modelBridge.cjs");
const {installCompanion}=require("../electron/companion.cjs");
const {installWorkDiscovery}=require("../electron/workDiscovery.cjs");
const {createBackgroundBoundary}=require("../electron/learningIpc.cjs");
const tmp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(tmp,"v4-providers-"));
const token=()=>new AbortController().signal;
const hold=()=>new Promise(()=>{});
const deadline=async(p,ms=2000)=>{
  let timer;
  try{return await Promise.race([p,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error("fixture remained pending")),ms);
  })])}finally{clearTimeout(timer)}
};
const cloud={id:"fixture-cloud",label:"Remote",model:"test-a",baseUrl:"https://provider.example.invalid/v1",apiKey:"fixture-secret"};
const local={id:"fixture-local",label:"Loop",model:"test-b",baseUrl:"http://127.0.0.1:10991/v1"};
const payload={engine:"webAssistant",system:"synthetic instruction",user:"synthetic question"};
const answer=content=>Response.json({choices:[{message:{content}}]});
let connectDesktop,store,routes,client;
before(async()=>{
  for(const key of Object.keys(process.env))if(key.startsWith("OPENAI_COMPAT_")||key.startsWith("BROWSE_"))delete process.env[key];
  process.env.DONGBEAN_PYTHON=path.join(root,"absent");
  process.env.DONGBEAN_MODEL=path.join(root,"no-model");
  process.resourcesPath=root;
  await compile(path.join(root,"engine"));
  ({connectDesktop}=await import("../server/lib/modelBridge.mjs"));
  [store,routes,client]=await Promise.all(["llmConfigStore","modelRoutes","llmClient"].map(name=>import("../server/lib/"+name+".mjs")));
});
after(()=>{
  assert.equal(path.dirname(fs.realpathSync.native(root)),tmp);
  assert.match(path.basename(root),/^v4-providers-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:120});
});
beforeEach(t=>{
  const unexpected=[];
  for(const [api,key] of [[require("node:net").Socket.prototype,"connect"],[require("node:dns"),"lookup"],
    [require("node:https"),"get"],[globalThis,"fetch"]]){
    t.mock.method(api,key,()=>{unexpected.push(key);throw Error("network is disabled")});
  }
  t.after(()=>assert.deepEqual(unexpected,[]));
});
function models(t){
  const dir=fs.mkdtempSync(path.join(root,"model-"));
  store.configureLlmStore({dataDir:dir});
  const parent=new EventEmitter(),child=new EventEmitter(),traffic=[],frames=[];
  parent.connected=child.connected=true;
  parent.send=m=>{frames.push(m);child.emit("message",structuredClone(m))};
  child.send=m=>{parent.emit("message",structuredClone(m))};
  const route=connectModels(parent,{key:randomBytes(32).toString("hex"),
    askBuiltin:async()=>{throw Error("unexpected native request")},imageToUrl:()=>assert.fail()});
  connectDesktop(dir,child);
  t.after(()=>{
    parent.connected=child.connected=false;
    child.emit("disconnect");parent.emit("disconnect");
  });
  const save=(changes={})=>routes.saveModelRoutes({revision:routes.getModelRoutes().revision,
    profiles:[cloud,local],global:cloud.id,overrides:{},allowCloud:true,...changes});
  save();
  let provide=async()=>answer("fixture complete");
  globalThis.fetch.mock.mockImplementation((url,options)=>{
    const row={url,...options,body:JSON.parse(options.body)};
    traffic.push(row);
    return provide(row);
  });
  return {route,save,traffic,frames,serve:fn=>{provide=fn}};
}
function desktop(t,route){
  const dir=fs.mkdtempSync(path.join(root,"desktop-"));
  const entry="file:///fixture/index.html";
  const wc=Object.assign(new EventEmitter(),{getURL:()=>entry,isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{webContents:wc,isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false,isFocused:()=>true});
  const ipc=new Map(),register=(key,fn)=>ipc.set(key,fn);
  const log=[],network=[];
  let decide=()=>({response:0}),online=true;
  const dialog={showMessageBox(_win,opts){log.push(opts);return Promise.resolve(decide(opts))}};
  const background=createBackgroundBoundary(()=>{});
  const crawler={crawlSearch:()=>[],async discoverWork(job){
    network.push(job);
    return {ok:true,sites:[{href:"https://reference.example/guide",title:"公开图表指南",blurb:"数据分析"},
      {href:"https://localhost/secret",title:"invalid"},{href:"file:///fixture/invalid",title:"invalid"}]};
  }};
  const apps={list:async()=>[]};
  const resources=installWorkDiscovery({register,crawler,background,active:()=>true,canStart:()=>true,proxyReady:()=>online,
    windowRef:()=>win,webContents:{},userData:()=>dir,dialog,apps,leave:key=>host.leaveResources(key)});
  const host=installCompanion({app:{isPackaged:true,getPath:()=>dir},safeStorage:{isEncryptionAvailable:()=>false},
    ipcMain:{handle:register},onBoundary:background.onBoundary,routeModel:route,resources,dialog});
  host.bind(win,entry);
  t.after(()=>host.close());
  const invoke=(req,frame=wc.mainFrame)=>ipc.get("dongbean:engine")({sender:wc,senderFrame:frame},req,"notice-v1");
  const ask=(extra={})=>invoke({op:"ask",text:"synthetic-question",surface:"webAssistant",...extra});
  const plan=(extra={})=>invoke({op:"serviceAgent",action:"resources",key:randomUUID(),kind:"compare",
    text:"图表制作 合成占位",network:true,networkConsent:true,...extra});
  return {host,win,wc,ask,invoke,ipc,log,network,plan,crawler,resources,apps,background,
    decide:fn=>{decide=fn},proxy:value=>{online=value}};
}

test("C3 真实问答授权绑定引擎与目标，取消不发送，换服务或切换隐私重新询问",async t=>{
  const m=models(t),d=desktop(t,m.route);
  assert.equal((await d.invoke({op:"ask",text:"synthetic"},{url:d.wc.mainFrame.url})).dongBeanRefusal,true);
  assert.equal(d.log.length,0);
  assert.equal((await d.ask()).dongBeanRefusal,true);
  assert.equal(m.traffic.length,0);
  assert.match(d.log[0].detail,/provider\.example\.invalid/);
  assert.doesNotMatch(JSON.stringify(d.log),/fixture-secret|synthetic-question/);
  d.decide(()=>({response:2}));
  assert.equal((await d.ask()).response,"fixture complete");
  assert.equal((await d.ask()).response,"fixture complete");
  assert.equal(d.log.length,2);
  assert.equal(m.traffic.length,2);
  const sent=m.traffic[0];
  assert.equal(sent.url,cloud.baseUrl+"/chat/completions");
  assert.equal(sent.body.model,cloud.model);
  assert.equal(sent.headers.Authorization,"Bearer "+cloud.apiKey);
  assert.equal(sent.redirect,"error");
  d.decide(()=>({response:0}));
  assert.equal((await d.invoke({op:"ask",text:"synthetic-question"})).dongBeanRefusal,true);
  assert.equal(d.log.length,3);
  d.host.privacy(true);d.host.privacy(false);
  assert.equal((await d.ask()).dongBeanRefusal,true);
  d.decide(()=>{m.save({global:local.id});return {response:1}});
  assert.equal((await d.ask()).dongBeanRefusal,true);
  assert.equal(m.traffic.length,2);
  assert.equal(m.frames.filter(x=>x.type==="model:run").length,2);
  assert.equal((await d.ask()).response,"fixture complete");
  assert.equal(m.traffic.at(-1).body.model,local.model);
  assert.equal(m.traffic.at(-1).headers.Authorization,undefined);
});

test("C3 授权等待中止不依赖迟到的弹窗，目标不符和失效的结果均被拒绝",async t=>{
  const m=models(t),owner=new AbortController();
  const shown=Promise.withResolvers(),reply=Promise.withResolvers();
  const pending=m.route(payload,owner.signal,()=>{shown.resolve();return reply.promise});
  await deadline(shown.promise);
  owner.abort();
  await assert.rejects(deadline(pending),{name:"AbortError"});
  reply.resolve(true);
  await tick();
  assert.equal(m.traffic.length,0);
  const expected=JSON.stringify(await m.route.inspect(payload.engine,token()));
  m.save({global:local.id});
  await assert.rejects(m.route(payload,token(),()=>true,expected),/配置已改变/);
  assert.equal(m.traffic.length,0);
  const started=Promise.withResolvers();
  m.serve(row=>{started.resolve(row.signal);return hold()});
  const later=m.route(payload,token(),()=>true);
  const signal=await deadline(started.promise);
  m.save();
  assert.equal(signal.aborted,true);
  await assert.rejects(deadline(later),/模型调用未完成|配置已改变/);
  assert.equal(m.traffic.length,1);
});

test("C3 合成评测须再次授权，并发调用共用两个名额，撤权后拒收旧结果",async t=>{
  const m=models(t);
  let eligible=false,decisions=0;
  const authority=token();
  const cloud={eligible:()=>eligible,approve:async(_engine,_route,signal)=>{
    assert.equal(signal,authority);
    decisions++;
    return true;
  }};
  const inspect=()=>assessmentEndpoint({routeModel:m.route,blocked:()=>false,cloud},"tools",token());
  const passive=await inspect();
  assert.equal(passive.budget,0);
  assert.equal(await passive.authorize(token()),false);
  assert.equal(decisions,0);
  eligible=true;
  const current=await inspect();
  await assert.rejects(current.ask("fixture","public",token()));
  assert.deepEqual(await Promise.all([current.authorize(authority),current.authorize(token())]),[true,false]);
  assert.equal(decisions,1);
  const jobs=await Promise.allSettled(Array.from({length:7},()=>current.ask("fixture","public",token())));
  assert.equal(jobs.filter(x=>x.status==="fulfilled").length,2);
  assert.equal(m.traffic.length,2);
  const latest=await inspect();
  assert.ok(await latest.authorize(authority));
  m.serve(()=>{eligible=false;return answer("late")});
  await assert.rejects(latest.ask("fixture","public",token()),/已改变/);
  await assert.rejects(latest.ask("fixture","public",token()));
  assert.equal(m.traffic.length,3);
});

test("C3 请求超时和主动中止均覆盖响应首块、失败正文及不合作的取消操作",async t=>{
  const m=models(t);
  const send=(extra={})=>client.callModelText({...payload,timeoutMs:50,...extra});
  m.serve(hold);
  await assert.rejects(deadline(send()),/llm_timeout/);
  assert.equal(m.traffic.at(-1).signal.aborted,true);
  for(const status of [200,400]){
    let cancelled=0;
    m.serve(()=>new Response(new ReadableStream({cancel(){cancelled++;return hold()}}),{status}));
    await assert.rejects(deadline(send()),/llm_timeout/);
    assert.equal(cancelled,1);
    assert.equal(m.traffic.at(-1).signal.aborted,true);
  }
  const late=Promise.withResolvers(),owner=new AbortController();
  m.serve(()=>late.promise);
  const pending=send({signal:owner.signal,timeoutMs:120000});
  owner.abort();
  await assert.rejects(deadline(pending),{name:"AbortError"});
  let discarded=0;
  late.resolve(new Response(new ReadableStream({cancel(){discarded++}})));
  await tick();
  assert.equal(discarded,1);
  assert.equal(m.traffic.length,4);
});

test("C3 分段 UTF-8 和文本数组完整交付，超限、空正文、错误详情无法混入成功",async t=>{
  const m=models(t);
  const send=()=>client.callModelText(payload);
  const raw=Buffer.from(JSON.stringify({choices:[{message:{content:[{text:"图表"},"合成结果"]}}]}));
  m.serve(()=>new Response(new ReadableStream({start(s){
    for(const byte of raw)s.enqueue(Uint8Array.of(byte));
    s.close();
  }})));
  assert.equal(await send(),"图表\n合成结果");
  m.serve(()=>answer(""));
  await assert.rejects(send(),/llm_empty_response/);
  m.serve(()=>new Response("fixture-secret",{status:401}));
  await assert.rejects(send(),{message:"llm_http_401"});
  let cancelled=false;
  const mb=Buffer.alloc(1024*1024,32);
  m.serve(()=>new Response(new ReadableStream({start(s){
    s.enqueue(raw);
    for(let i=0;i<16;i++)s.enqueue(mb);
  },cancel(){cancelled=true}})));
  await assert.rejects(send(),{message:"llm_response_too_large"});
  assert.equal(cancelled,true);
  assert.equal(m.traffic.length,4);
});

test("C3 配置变化中止旧凭据的等待和重试，只改旧版配置不撤销独立档案",async t=>{
  const m=models(t);
  const pending=Promise.withResolvers();
  m.serve(()=>pending.promise);
  const other=client.callModelText(payload);
  store.setLlmConfig({baseUrl:local.baseUrl,model:local.model,apiKey:"__CLEAR__"});
  assert.equal(m.traffic.at(-1).signal.aborted,false);
  pending.resolve(answer("still current"));
  assert.equal(await other,"still current");
  m.save({global:"legacy"});
  m.serve(hold);
  const old=client.callLlmJson(payload);
  const legacy=m.traffic.at(-1).signal;
  store.setLlmConfig({model:"new-config"});
  assert.equal(legacy.aborted,true);
  assert.deepEqual(await deadline(old),{ok:false,error:"llm_route_changed"});
  assert.equal(m.traffic.length,2);
  const config=routes.previewModel({revision:routes.getModelRoutes().revision,profile:cloud});
  const check=client.callModelText({config,system:"test",user:"public"});
  const preview=m.traffic.at(-1).signal;
  m.save();
  assert.equal(preview.aborted,true);
  await assert.rejects(deadline(check),/llm_route_changed/);
});

test("X1、V1 本地通道按有效配置区分版本，其他分配不冲掉缓存，改回原值也不复活授权",async t=>{
  const m=models(t);
  const inspect=(engine="tools")=>assessmentEndpoint({routeModel:m.route,blocked:()=>false},engine,token());
  const describe=()=>m.route.inspect("tools",token());
  m.save({global:local.id,overrides:{study:cloud.id}});
  const initial=await inspect(),before=await describe();
  const cloudBefore=await inspect("study");
  m.save({global:local.id,overrides:{study:local.id}});
  const same=await inspect(),changed=await inspect("study"),fresh=await describe();
  assert.equal(initial.identity,same.identity);
  assert.notEqual(changed.identity,cloudBefore.identity);
  assert.equal(before.assessmentId,fresh.assessmentId);
  assert.notEqual(before.generation,fresh.generation);
  assert.equal(await initial.current(token()),false,"在途请求仍受完整修订号约束");
  await assert.rejects(initial.ask("test","test",token()),/模型不可用/);
  assert.equal(await same.current(token()),true);
  m.save({global:cloud.id});
  m.save({global:local.id});
  const returned=await inspect();
  assert.notEqual(returned.identity,same.identity,"两次检查之间撤回和改回仍要重新评测");
  const hidden="synthetic-private-key";
  m.save({global:local.id,profiles:[cloud,{...local,apiKey:hidden}]});
  assert.ok(!JSON.stringify(await describe()).includes(hidden));
  m.save({global:local.id,profiles:[cloud,{...local,apiKey:"__CLEAR__"}]});
  assert.notEqual((await inspect()).identity,returned.identity);
  const localAgain=await inspect();
  store.setLlmConfig({baseUrl:local.baseUrl,model:local.model,apiKey:"__CLEAR__"});
  assert.equal((await inspect()).identity,localAgain.identity);
  m.save({global:"legacy"});
  const legacy=await inspect(),legacyRoute=await describe();
  store.setLlmConfig({model:"temporary-model"});
  store.setLlmConfig({model:local.model});
  assert.notEqual((await inspect()).identity,legacy.identity);
  assert.notEqual((await describe()).generation,legacyRoute.generation);
  assert.equal(await legacy.current(token()),false);
  assert.equal(m.traffic.length,0);
});

test("V5–V7 桌面服务修改无关通道零重复调用，重配原通道须重新考试并重建候选",async t=>{
  const m=models(t),d=desktop(t,m.route);
  m.save({global:local.id});
  const questions=[];
  m.serve(row=>{
    const q=JSON.parse(row.body.messages.at(-1).content);
    questions.push(q.phase);
    return answer(JSON.stringify(q.phase==="assessment"?
      {prepare:[["a","b"],["A B","a b"]],finish:[[1,2,3],["1. p1","2. p2","3. p10"]]}:
      {prepare:[["trim","compact","unique"]],finish:["sort","number"]}));
  });
  const run=()=>d.invoke({op:"serviceAgent",action:"execute",kind:"create",
    rules:["trim","compact","unique","sort","number"],text:" sample3\nsample2\nsample3"});
  const initial=await run();
  assert.ok(initial.allocation?.candidateId);
  assert.deepEqual(questions,["assessment","program"]);
  m.save({global:local.id,overrides:{design:cloud.id}});
  const reused=await run();
  assert.equal(reused.allocation.candidateId,initial.allocation.candidateId);
  assert.equal(reused.allocation.calls,0);
  assert.equal(reused.serviceTurn.ready,true);
  assert.equal(m.traffic.length,2);
  m.save({global:cloud.id});
  m.save({global:local.id});
  const fresh=await run();
  assert.notEqual(fresh.allocation.candidateId,initial.allocation.candidateId);
  assert.equal(fresh.allocation.reused,false);
  assert.deepEqual(questions,["assessment","program","assessment","program"]);
  // Saving exactly the same binding is an explicit refresh for a model
  // replaced at the same port under the same public name.
  m.save({global:local.id});
  const reports=await d.invoke({op:"serviceAgent",action:"capabilities"});
  assert.deepEqual(reports.reports,[]);
  const refreshed=await run();
  assert.notEqual(refreshed.allocation.candidateId,fresh.allocation.candidateId);
  assert.equal(refreshed.allocation.calls,2);
  assert.equal(m.traffic.length,6);
  assert.ok(m.traffic.every(row=>row.url.startsWith(local.baseUrl)));
  assert.doesNotMatch(JSON.stringify(m.traffic),/sample2|sample3/);
  assert.equal(d.log.length,0);
});

test("V1、X24 查看本轮云端评测收据不获得调用额度，不清除仍有授权的已验能力",async t=>{
  const m=models(t),d=desktop(t,m.route);
  const check=()=>d.invoke({op:"serviceAgent",action:"capabilities"});
  const run=()=>d.invoke({op:"serviceAgent",action:"execute",kind:"create",
    rules:["trim","compact","unique","sort","number"],text:" sample3\nsample2\nsample3"});
  // Even a current route cannot send extra model evaluations without consent.
  assert.equal((await run()).allocation.calls,0);
  assert.equal(m.traffic.length,0);
  d.decide(opts=>({response:opts.title.includes("合成评测")?1:2}));
  // Establish an ordinary tools-channel session. A dummy provider reply
  // cannot install or execute a generated tool.
  await d.invoke({op:"tool",text:"synthetic-tools-request"});
  assert.equal(m.traffic.length,1);
  assert.equal(d.log.length,1);
  m.serve(row=>{
    const q=JSON.parse(row.body.messages.at(-1).content);
    return answer(JSON.stringify(q.phase==="assessment"?
      {prepare:[["a","b"],["A B","a b"]],finish:[[1,2,3],["1. p1","2. p2","3. p10"]]}:
      {prepare:[["trim","compact","unique"]],finish:["sort","number"]}));
  });
  const first=await run();
  const id=first.allocation.candidateId;
  assert.ok(id,JSON.stringify(first.allocation));
  assert.equal(first.allocation.calls,2);
  assert.equal(d.log.length,2);
  for(let k=0;k<3;k++){
    const result=await check();
    const record=result.reports.find(row=>row.kind==="create");
    assert.equal(record?.allocation.candidateId,id);
    assert.ok(!record.allocation.historyOnly);
  }
  const reused=await run();
  assert.equal(reused.allocation.candidateId,id);
  assert.equal(reused.allocation.calls,0);
  assert.equal(d.log.length,2);
  assert.equal(m.traffic.length,3);
  m.save({global:local.id});
  assert.deepEqual((await check()).reports,[]);
  m.save({global:cloud.id});
  assert.equal((await run()).allocation.calls,0);
  assert.equal(m.traffic.length,3);
  assert.equal(d.log.length,2);
});

test("C3 原 400 和 422 兼容重试只使用余下时间，不能重新获得整轮预算",async t=>{
  const m=models(t);
  let clock=0;
  t.mock.method(performance,"now",()=>clock);
  m.serve(()=>{
    clock+=800;
    return new Response("unsupported",{status:m.traffic.length===1?400:422});
  });
  assert.deepEqual(await client.callLlmJson({...payload,timeoutMs:1500}),{ok:false,error:"llm_timeout"});
  assert.equal(m.traffic.length,2);
  assert.ok(m.traffic[0].body.response_format);
  assert.equal(m.traffic[1].body.response_format,undefined);
  assert.equal(m.traffic[1].signal.aborted,true);
});

test("C3 资源只发送固定主题，撤权立即释放无回应的请求和许可等待",async t=>{
  const d=desktop(t);
  const denied=await d.plan();
  assert.equal(denied.networkError,"denied");
  assert.equal(d.network.length,0);
  d.decide(()=>({response:1}));
  const granted=await d.plan();
  assert.equal(granted.ok,true);
  assert.deepEqual(granted.items.filter(row=>row.source==="network").map(row=>row.url),["https://reference.example/guide"]);
  assert.deepEqual(d.network[0].anchors,["数据分析","图表实例"]);
  assert.doesNotMatch(JSON.stringify(d.network),/合成占位/);
  d.proxy(false);
  assert.equal((await d.plan()).networkError,"proxy");
  d.proxy(true);
  const started=Promise.withResolvers(),late=Promise.withResolvers();
  const initial=d.crawler.discoverWork;
  d.crawler.discoverWork=({signal})=>{started.resolve(signal);return late.promise};
  const pending=d.plan();
  const fetchSignal=await deadline(started.promise);
  d.ipc.get("dongbean:work-revoke")();
  assert.equal(fetchSignal.aborted,true);
  assert.equal((await deadline(pending)).ok,false);
  late.resolve({ok:true,sites:[{href:"https://stale.example/",title:"stale"}]});
  d.crawler.discoverWork=initial;
  const shown=Promise.withResolvers(),permit=Promise.withResolvers();
  d.decide(opts=>{shown.resolve(opts.signal);return permit.promise});
  const awaiting=d.plan();
  const consentSignal=await deadline(shown.promise);
  d.ipc.get("dongbean:work-revoke")();
  assert.equal(consentSignal.aborted,true);
  assert.equal((await deadline(awaiting)).ok,false);
  permit.resolve({response:1});
  d.decide(()=>({response:0}));
  assert.equal((await d.plan()).networkError,"denied");
  assert.equal(d.network.length,1);
  d.decide(()=>({response:1}));
  assert.equal((await d.plan()).ok,true);
  assert.equal(d.network.length,2);
});

test("C3 资源应用扫描被撤销后旧计划不能继续联网，导航使在途抓取中止",async t=>{
  const d=desktop(t);
  d.decide(()=>({response:1}));
  const scan=Promise.withResolvers(),started=Promise.withResolvers();
  d.apps.list=()=>{started.resolve();return scan.promise};
  const plan=d.plan({apps:true});
  await deadline(started.promise);
  d.ipc.get("dongbean:work-revoke")();
  assert.equal((await deadline(plan)).ok,false);
  scan.resolve([]);
  await tick();
  assert.equal(d.log.length,0);
  const network=Promise.withResolvers();
  d.crawler.discoverWork=({signal})=>{network.resolve(signal);return hold()};
  const fetching=d.plan();
  const signal=await deadline(network.promise);
  d.wc.emit("did-start-navigation",{},d.wc.mainFrame.url,false,true);
  assert.equal(signal.aborted,true);
  const refusal=await deadline(fetching);
  assert.equal(refusal.dongBeanRefusal,true);
  assert.deepEqual(Object.keys(refusal).sort(),["dongBeanRefusal","message"]);
  assert.match(refusal.message,/页面或隐私状态已改变/);
});

test("C3 DNS 的默认查询与各自请求绑定，撤销时释放回调，忽略迟到的系统返回",async()=>{
  const policy=await import("../server/lib/crawlLookup.mjs");
  const https=require("node:https"),dns=require("node:dns");
  const completions=[],pending=[],requests=[];
  dns.lookup.mock.mockImplementation((name,opts,done)=>pending.push({name,opts,done}));
  https.get.mock.mockImplementation((url,opts)=>{
    assert.equal(opts.lookup,policy.crawlLookup);
    const req=new EventEmitter();
    requests.push(req);
    opts.lookup(new URL(url).hostname,{all:true},(error,rows)=>completions.push({url,error,rows}));
    return req;
  });
  const run=(name,timeout)=>{
    const owner=new AbortController();
    policy.crawlGet("https://"+name+".example/",{signal:owner.signal,headers:{},timeout},()=>assert.fail());
    return owner;
  };
  const a=run("fixture-one",4500);
  run("fixture-two",4500);
  assert.equal(pending.length,2);
  a.abort();
  assert.equal(completions.length,1);
  assert.match(completions[0].error.message,/cancelled/);
  const rows=[{address:"93.184.216.34",family:4}];
  pending[1].done(null,rows);
  pending[0].done(null,rows);
  await tick();
  assert.equal(completions.length,2);
  assert.deepEqual(completions[1].rows,rows);
  assert.match(completions[1].url,/fixture-two/);
  run("fixture-three",20);
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(completions.length,3);
  assert.match(completions[2].error.message,/cancelled|timeout/);
  for(const req of requests)req.emit("close");
});

function preload(){
  const headers=[],connects=[],ipc=new Map(),timers=new Set();
  let session=new AbortController(),provide=async()=>new Response("ok");
  const ses={preconnect:x=>connects.push(x),fetch:(url,opts)=>{
    headers.push({url,...opts});
    return provide(url,opts);
  }};
  const guests=new Map();
  const electron={session:{fromPartition:()=>ses},webContents:{fromId:id=>guests.get(id)}};
  function load(name,extra={}){
    const ctx={module:{exports:{}},URL,process:{env:{}},AbortController,performance,
      setTimeout(fn,ms){assert.ok(ms===4500||ms===8500);timers.add(fn);return fn},
      clearTimeout:fn=>timers.delete(fn),
      require:key=>{if(key==="electron")return electron;if(key==="node:os")return os;
        if(Object.hasOwn(extra,key))return extra[key];throw Error("unexpected import")}};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../electron",name),"utf8"),ctx,{filename:name});
    return ctx.module.exports;
  }
  const home=load("homeSession.cjs");
  load("browsePreload.cjs",{"./homeSession.cjs":home}).registerBrowsePreload(
    (key,fn)=>ipc.set(key,fn),()=>!session.signal.aborted,()=>session.signal);
  const warm=(...urls)=>ipc.get("playmate:prewarm-urls")(null,{urls});
  return {warm,headers,connects,timers,ipc,guests,ses,serve:fn=>{provide=fn},
    expire:()=>{for(const fn of [...timers])fn()},
    revoke(){session.abort();session=new AbortController()}};
}

test("C3 网页预热仅限允许地址，不带凭据、不跟随跳转、迟到或错误内容不能命中",async()=>{
  const p=preload(),url="https://page.example/guide";
  const invalid=["http://127.0.0.1/","https://localhost/","https://fixture@page.example/","file:///fixture","javascript:void(0)"];
  await p.warm(...invalid);
  assert.equal(p.headers.length+p.connects.length,0);
  p.serve(()=>new Response("",{status:302,headers:{location:"https://other.example/"}}));
  assert.equal((await p.warm(url)).results[url].ok,false);
  assert.equal(p.headers[0].redirect,"manual");
  assert.equal(p.headers[0].credentials,"omit");
  assert.equal(p.headers[0].referrerPolicy,"no-referrer");
  p.serve(hold);
  const pending=p.warm(url);
  p.expire();
  assert.equal((await deadline(pending)).results[url].ok,false);
  assert.equal(p.headers.at(-1).signal.aborted,true);
  const late=Promise.withResolvers();
  let discarded=false;
  p.serve(()=>late.promise);
  const old=p.warm(url);
  p.revoke();
  assert.equal((await deadline(old)).ok,false);
  late.resolve(new Response(new ReadableStream({cancel(){discarded=true}})));
  await tick();
  assert.equal(discarded,true);
  p.serve(()=>new Response("new"));
  assert.equal((await p.warm(url)).results[url].ok,true);
  assert.equal((await p.warm(url)).results[url].cached,true);
  p.revoke();
  assert.equal((await p.warm(url)).results[url].cached,undefined);
  assert.equal(p.headers.length,5);
  assert.equal(p.timers.size,0);
});

test("C3 首块和取消承诺均可卡住，撤权或超时必须释放网页槽位",async()=>{
  const p=preload(),url="https://reading.example/";
  for(const reason of ["deadline","owner"]){
    const read=Promise.withResolvers();
    let cancelled=0;
    p.serve(()=>({status:200,body:{getReader:()=>({read(){read.resolve();return hold()},
      cancel(){cancelled++;return hold()}})}}));
    const pending=p.warm(url);
    await deadline(read.promise);
    if(reason==="deadline")p.expire();else p.revoke();
    const result=await deadline(pending);
    if(reason==="owner")assert.equal(result.ok,false);
    else assert.equal(result.results[url].ok,false);
    assert.equal(cancelled,1);
    assert.equal(p.timers.size,0);
  }
  p.serve(()=>new Response(new ReadableStream({start(ctrl){ctrl.enqueue(Uint8Array.of(1))},cancel:hold})));
  assert.equal((await deadline(p.warm(url))).results[url].ok,true);
  assert.equal(p.timers.size,0);
});

test("C3 网页探针绑定原文档，导航、超时、撤销和替换均不交付旧读数",async()=>{
  const p=preload(),sender={},scripts=[];
  const frame={url:"https://reading.example/",executeJavaScript:hold};
  const guest=Object.assign(new EventEmitter(),{
    getType:()=>"webview",isDestroyed:()=>false,hostWebContents:sender,mainFrame:frame,session:p.ses,
    executeJavaScriptInIsolatedWorld:async(id,src)=>{assert.equal(id,1008);scripts.push(src[0].code)}
  });
  p.guests.set(4,guest);
  const read=(kind="health",key)=>p.ipc.get("playmate:read-guest-render")({sender},4,kind,key);
  const loading=read();
  guest.emit("did-start-navigation");
  assert.equal(await deadline(loading),null);
  const wait=read("paint");
  p.expire();
  assert.equal(await deadline(wait),null);
  const revoked=read();
  p.revoke();
  assert.equal(await deadline(revoked),null);
  const late=Promise.withResolvers();
  frame.executeJavaScript=()=>late.promise;
  const changed=read();
  frame.url="https://other.example/";
  late.resolve(999);
  assert.equal(await changed,null);
  frame.executeJavaScript=async()=>42;
  assert.equal(await read(),42);
  const key=randomUUID();
  assert.equal(await read("observe",key),true);
  assert.ok(scripts[0].endsWith('("'+key+'", false)'));
  p.revoke();
  assert.ok(scripts.at(-1).endsWith('("'+key+'", true)'));
  assert.equal(guest.listenerCount("did-start-navigation"),0);
  assert.equal(guest.listenerCount("destroyed"),0);
  assert.equal(p.timers.size,0);
});

test("C3 目录抓取不响应取消时及时释放真实爬虫，恢复代理限制并允许下一次授权",async t=>{
  const directory=require("../electron/workDirectory.cjs");
  const crawler=require("../electron/crawler.cjs");
  const policy=await import("../server/lib/crawlLookup.mjs");
  crawler.setCrawlProxyRequired(true);
  t.after(()=>crawler.setCrawlProxyRequired(false));
  const entered=Promise.withResolvers();
  let attempts=0;
  t.mock.method(directory,"directoryResults",({signal})=>{
    if(++attempts===1){entered.resolve(signal);return hold()}
    return [{href:"https://fixture.example/",title:"public",blurb:"public"}];
  });
  const discover=signal=>crawler.discoverWork({signal,theme:"dev",anchors:["Python","数据处理"],excludeHosts:[]});
  const owner=new AbortController();
  const pending=discover(owner.signal);
  const inner=await deadline(entered.promise);
  assert.equal((await discover(token())).error,"busy");
  owner.abort();
  assert.equal(inner.aborted,true);
  assert.deepEqual(await deadline(pending),{ok:false,error:"cancelled"});
  assert.equal(policy.crawlNetworkPaused(),true);
  assert.equal((await discover(token())).ok,true);
  assert.equal(policy.crawlNetworkPaused(),true);
  assert.equal(attempts,2);
});

