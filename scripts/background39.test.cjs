"use strict";
// Real backend modules, synthetic hosts, no real capture, network, or user data.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {EventEmitter}=require("node:events");
const {setTimeout:wait}=require("node:timers/promises");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const {createBackgroundBoundary,bindLearning}=require("../electron/learningIpc.cjs");
const {createRankingService}=require("../electron/ranking.cjs");
const {createCorpusJobs}=require("../electron/corpusJobs.cjs");
const lib=path.resolve(__dirname,"../server/lib");
const idle={quiet:false,stopped:false}, rest={quiet:true,stopped:false};
function syntheticModule(file,modules,append="") {
  const source=fs.readFileSync(path.resolve(__dirname,"../electron",file),"utf8");
  const context={module:{exports:{}},process:{env:{}},AbortController,clearTimeout,clearInterval,setTimeout,
    require(name){assert(Object.hasOwn(modules,name),"unexpected import "+name);return modules[name]}};
  vm.runInNewContext(source+"\n"+append,context,{filename:file});
  return context.module.exports;
}
function state(t) {
  const owner=new AbortController(), writes=[];
  t.after(()=>owner.abort());
  return {writes,owner,controller:{
    capture:()=>owner.signal,read:()=>[],replace:(token,rows)=>writes.push(rows)
  }};
}
async function until(ok) {
  for(let i=0;i<200;i++){if(ok())return;await wait(8)}
  assert.fail("timed out");
}
test("main blocks deferred work only, respects private mode, emergency and proxy changes",()=>{
  const watch={};
  const app={commandLine:{hasSwitch:key=>key==="user-data-dir",appendSwitch(){}},
    enableSandbox(){},whenReady:()=>({then(){}}),on(){}};
  const main=syntheticModule("main.cjs",{
    electron:{app},path,fs:{},child_process:{},
    "./snapshotPriority.cjs":{},"./foregroundCollect.cjs":{},"./companion.cjs":{},
    "./learningIpc.cjs":{createBackgroundBoundary},
    "./homeSession.cjs":{createMainRegistrar:()=>()=>{}},
    "./crawler.cjs":{setCrawlProxyRequired:p=>watch.crawl=p,setDeferred:p=>watch.queued=p},
    "./localServer.cjs":{setCrawlProxyRequired:p=>watch.local=p},
    "./crawlProxy.cjs":(_s,notify)=>{watch.proxy=notify}
  },`homeGuests.add(1); module.exports={background,canBrowse,canPrefetch,emergencyKey};`);
  const {background:b}=main;
  watch.proxy(false);
  assert(main.canBrowse() && main.canPrefetch());
  const initial=b.signal;
  b.onBoundary(rest);
  assert(initial.aborted && !main.canPrefetch() && main.canBrowse());
  assert(watch.local && watch.queued && !watch.crawl);
  b.privacy(true);
  b.onBoundary(idle);
  assert(b.blocked && watch.local);
  b.privacy(false);
  assert(main.canPrefetch() && !watch.local && !watch.queued);
  assert.notEqual(b.signal,initial);
  main.emergencyKey({preventDefault(){}},{type:"keyDown",control:true,shift:true,code:"KeyX"});
  b.privacy(true); b.privacy(false);
  b.onBoundary({quiet:false}); // Partial updates cannot release an emergency.
  assert(b.stopped && watch.crawl && watch.local);
  watch.proxy(true);
  b.onBoundary(idle);
  assert(!b.blocked && watch.crawl && watch.local);
  watch.proxy(false);
  assert(!watch.crawl && !watch.local);
});
test("a suspended crawler queue is dropped when the user stops or privacy revokes networking",()=>{
  const c=syntheticModule("crawler.cjs",{
    "node:path":path,"node:url":require("node:url"),"./crawlIndex.cjs":{
      loadIndex:()=>({pages:{}}),saveIndex(){},indexStats:()=>({}),normalizeUrl:url=>url
    }
  });
  c.setDeferred(true);
  for(const cancel of [()=>c.stopCrawl(),()=>c.setCrawlProxyRequired(true)]){
    assert(c.startCrawl("memory",["https://a.example.org/"]).ok);
    assert.equal(c.getCrawlStatus("memory").queued,1);
    cancel();
    assert.equal(c.getCrawlStatus("memory").running,false);
    assert.equal(c.getCrawlStatus("memory").queued,0);
  }
  c.setDeferred(false);
  assert.equal(c.startCrawl("memory",["https://a.example.org/"]).ok,false);
});
test("prewarm aborts on entry to quiet and late replies cannot seed the cache",async()=>{
  const b=createBackgroundBoundary(()=>{}), hooks={};
  let calls=0,signal,done;
  const fetch=(_url,opts)=>{
    calls++;signal=opts.signal;
    return new Promise(resolve=>{done=()=>resolve({status:204})});
  };
  const api=syntheticModule("browsePreload.cjs",{
    "node:os":{},"./homeSession.cjs":{browseAddress:()=>true},electron:{session:{fromPartition:()=>({fetch})}}
  });
  api.registerBrowsePreload((id,fn)=>hooks[id]=fn,()=>!b.blocked,()=>b.signal);
  const warm=()=>hooks["playmate:prewarm-urls"](null,{urls:["https://a.example.org/doc"]});
  const previous=warm();
  b.onBoundary(rest);
  assert(signal.aborted);
  assert.equal((await warm()).ok,false);
  b.onBoundary(idle);
  done();
  assert.equal((await previous).ok,false);
  const current=warm();
  assert.equal(calls,2);
  done();
  assert.equal((await current).ok,true);
});
test("quiet keeps explicit local queries available, stop cancels pending dialog but preserves revocation",async()=>{
  const entry="file:///app/index.html";
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{isDestroyed:()=>false,webContents:wc});
  const event={sender:wc,senderFrame:wc.mainFrame};
  let policy={...idle,epoch:0,blocked:false},grants=0,revokes=0,finish;
  const invoke=bindLearning({win,entry,boundary:()=>policy,
    controller:{setPrivate(){},capture:()=>true,grant:()=>grants++,revoke:()=>revokes++,status:()=>({available:true})},
    knowledge:async()=>["selected"],jobs:{maintain(){},offer:()=>true},
    dialog:{showMessageBox:()=>new Promise(resolve=>{finish=resolve})}
  });
  wc.emit("did-navigate",{},entry,200);
  await invoke(event,"privacy",false);
  policy={...policy,blocked:true};
  assert.equal(await invoke(event,"permit",1),false);
  assert.equal(await invoke(event,"article",{ts:1}),false);
  assert.deepEqual(await invoke(event,"knowledge",{action:"query"}),["selected"]);
  const grant=invoke(event,"grant");
  policy={epoch:1,blocked:true,stopped:true};
  await invoke(event,"revoke");
  assert.equal(revokes,1);
  assert.equal(await invoke(event,"knowledge",{action:"query"}),null);
  policy={epoch:1,blocked:false,stopped:false,after:100};
  finish({response:1});
  assert.equal(await grant,null);
  assert.equal(grants,0);
  assert.equal(await invoke(event,"article",{ts:100}),false);
  assert.equal(await invoke(event,"article",{ts:101}),true);
});
test("ranking pauses real queued samples, rejects late replies and clears on stop",async t=>{
  const {controller,writes}=state(t);
  const calls=[];
  const service=createRankingService({controller,lib,idleMs:15,
    request:async(_lib,_worker,{action,batch},signal)=>{
      const call={action,batch,signal};calls.push(call);
      if(action==="flush" && !calls.slice(0,-1).some(c=>c.action==="flush")){
        await new Promise(resolve=>call.finish=resolve);
      }
      return {write:action==="flush",rows:[],report:{count:batch.length}};
    }
  });
  const sample=()=>({eventId:randomUUID(),sid:randomUUID(),host:"docs.example.org",theme:"dev",
    ts:Date.now(),ready:true,pExpose:0.5,anchors:["476f6c64656e726f"],label:"strong_pos",
    features:{score:42,interest:55,intent:97,quality:80,loading:55,freshness:95,exploration:7,
      negative:0,fatigue:0,liveBoost:0,hostNorm:0.5,anchorMatch:1,band:"core",state:"flow",hour:8}});
  assert(await service.offer(sample()));
  service.boundary(true,false);
  assert.equal(await service.offer(sample()),false);
  assert.equal((await service.run("status")).count,0);
  await wait(40);
  assert.equal(calls.length,1);
  service.boundary(false,false);
  await until(()=>calls.length===2);
  assert.equal(calls[1].batch.length,1);
  service.boundary(true,false);
  assert(calls[1].signal.aborted);
  calls[1].finish();
  await wait(35);
  assert.deepEqual(writes,[]);
  service.boundary(false,false);
  await until(()=>writes.length===1);
  assert(await service.offer(sample()));
  service.boundary(true,true);
  service.boundary(false,false);
  assert.equal((await service.run("status")).count,0);
});
test("public article jobs defer safely and a canceled worker never writes after resuming",async t=>{
  const {controller,writes}=state(t);
  const calls=[];
  const jobs=createCorpusJobs({controller,lib,idleMs:15,
    request:async(url,_deny,signal)=>new Promise(resolve=>calls.push({signal,resolve}))
  });
  const article=host=>({url:"https://"+host+".example.org/articles/intro",ts:Date.now(),theme:"dev",quality:"A",label:"pos",textLen:550});
  jobs.network(false);
  assert(jobs.offer(article("docs")));
  jobs.boundary(true,false);
  assert(!jobs.offer(article("reader")));
  await wait(40);
  assert.equal(calls.length,0);
  jobs.boundary(false,false);
  await until(()=>calls.length===1);
  jobs.boundary(true,true);
  assert(calls[0].signal.aborted);
  jobs.boundary(false,false);
  calls[0].resolve({markdown:"x".repeat(500),title:"test",textLen:500});
  await wait(40);
  assert.deepEqual(writes,[]);
  assert(jobs.offer(article("reader")));
  jobs.boundary(true,true);
  jobs.boundary(false,false);
  await wait(40);
  assert.equal(calls.length,1);
});
function desktop(t) {
  const {installCompanion}=require("../electron/companion.cjs");
  const url="file:///app/index.html";
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:{url},getURL:()=>url});
  const gate=createBackgroundBoundary(()=>{});
  let ipc;
  const host=installCompanion({
    safeStart:true,app:{isPackaged:false,getPath:()=>path.resolve(__dirname,"synthetic-profile-unused")},
    safeStorage:{isEncryptionAvailable:()=>false},
    dialog:{showMessageBox:async()=>({response:0})},
    ipcMain:{handle(channel,fn){assert.equal(channel,"dongbean:engine");ipc=fn}},
    onBoundary:gate.onBoundary
  });
  const win={webContents:wc,isDestroyed:()=>false};
  host.bind(win,url);
  t.after(()=>host.close());
  const send=(op,args={},frame=wc.mainFrame)=>ipc({sender:wc,senderFrame:frame},{op,...args});
  const approve=async(op,args)=>send("confirm",{token:(await send(op,args)).token});
  const setup=()=>approve("setup36",{
    alias:"",identity:{hair:"rose",eyes:"blue",personality:"curious",coat:"hood",presence:true},
    level:3,learn:false,favorites:[],start:"schedule",tone:"linen",motion:false,dock:false,
    flows:[{title:"工作",at:"09:00",day:1,mode:"grid",level:-1,
      steps:[{kind:"library",label:"阅读说明"},{kind:"terminal",label:"检查数据"}]}]
  });
  return {send,approve,setup,wc,gate,host,privacy(value){gate.privacy(value);host.privacy(value)}};
}
test("Electron companion → real backend → quiet boundaries activate only after approval and expire with no renderer",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"],now:new Date(2026,11,21,9,15).valueOf()});
  const {send,setup,gate}=desktop(t);
  const {board}=await setup();
  const proposed=await send("cyclePreview",{board,aim:"rest",minutes:1});
  assert.equal(gate.blocked,false);
  const active=await send("confirm",{token:proposed.token});
  assert.equal(gate.blocked,true);
  assert.equal((await send("cycleStatus")).quiet,true);
  await send("cycleDecide",{trial:active.trial,decision:"once"});
  t.mock.timers.tick(59999);
  assert.equal(gate.blocked,true);
  t.mock.timers.tick(5);
  assert.equal(gate.blocked,false);
  assert.equal((await send("cycleStatus")).quiet,false);
  assert.deepEqual((await send("cycleStatus")).retained,[]);
});
test("Electron companion → real backend → pause, emergency, reload, privacy and explicit resume",async t=>{
  const {send,approve,setup,gate,wc,host,privacy}=desktop(t);
  const {board}=await setup();
  assert.equal((await send("pauseWork")).paused,true);
  assert.equal(gate.stopped,true);
  const resume=await send("resumeWork");
  assert.equal(gate.stopped,true);
  await assert.rejects(send("confirm",{token:resume.token},{url:wc.mainFrame.url}));
  assert.equal(gate.stopped,true);
  assert.equal((await send("confirm",{token:resume.token})).paused,false);
  assert.equal(gate.blocked,false);
  await approve("cyclePreview",{board,aim:"rest",minutes:2});
  assert.equal(gate.blocked,true);
  await send("cycleEnd");
  assert.equal(gate.blocked,false);
  await host.emergency();
  assert.equal(gate.stopped,true);
  const pending=await send("resumeWork");
  privacy(true);
  await assert.rejects(send("confirm",{token:pending.token}));
  privacy(false);
  assert.equal(gate.stopped,true);
  await assert.rejects(send("confirm",{token:pending.token}));
  wc.emit("did-start-navigation",{},wc.mainFrame.url,false,true);
  wc.emit("did-finish-load");
  assert.equal(gate.stopped,true);
  await approve("resumeWork");
  assert.equal(gate.blocked,false);
  await send("stop");
  assert.equal(gate.stopped,true);
  await approve("resumeWork");
  assert.equal(gate.blocked,false);
});
test("active crawler defers the next request and pending sitemap work until release or cancellation",async()=>{
  const crawler=syntheticModule("crawler.cjs",{
    "node:path":path,"node:url":require("node:url"),"./crawlIndex.cjs":{
      loadIndex:()=>({pages:{}}),saveIndex(){},indexStats:()=>({}),normalizeUrl:url=>url,addPageToInverted(){}
    }
  },"loadServices=async()=>module.exports.synthetic;");
  const sent=[];
  crawler.synthetic={
    filter:{isPrivateOrLocalHost:()=>false,isBlockedHost:()=>false},
    robots:{readSitemapHints:async origin=>{sent.push(origin);return []}},
    crawler:{politeFetchText:async(url,_,opts)=>{
      sent.push(url);
      opts.onHeaders({},url);
      crawler.setDeferred(true);
      return "<title>test</title>";
    }}
  };
  const url="https://a.example.org/doc";
  assert(crawler.startCrawl("memory",[url]).ok);
  crawler.setDeferred(true);
  await wait(5);
  assert.deepEqual(sent,[]);
  crawler.setDeferred(false);
  await until(()=>crawler.getCrawlStatus("memory").fetched===1);
  assert.deepEqual(sent,[url]);
  crawler.setCrawlProxyRequired(true);
  await until(()=>!crawler.getCrawlStatus("memory").running);
  crawler.setDeferred(false);
  assert.deepEqual(sent,[url]);
});
test("only an approved recurring interval closes the background gate without a page request",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"],now:+new Date(2026,11,21,9,15)});
  const {send,setup,approve,gate}=desktop(t);
  const {board}=await setup();
  await approve("settings",{learn:true,needs:true,level:3});
  const {round}=await send("humanStart",{board,goal:"先休息一分钟"});
  const p=await approve("humanTry",{round:round.id});
  const repeat={days:[1],at:"09:20",minutes:5};
  const decision=await send("humanReview",{round:round.id,trial:p.trial,decision:"keep",helped:true,repeat});
  assert.deepEqual(decision.preview.repeat,repeat);
  await send("confirm",{token:decision.token});
  t.mock.timers.tick(60001);
  assert(!gate.blocked);
  t.mock.timers.tick(4*60000+2);
  assert(gate.blocked);
  t.mock.timers.tick(5*60000+2);
  assert(!gate.blocked);
  await approve("cycleForget",{board,aim:"rest"});
  t.mock.timers.tick(7*24*3600000-4*60000);
  assert(!gate.blocked);
});
