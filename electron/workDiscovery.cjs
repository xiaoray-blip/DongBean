"use strict";
const {waitForProvider}=require("./providerBudget.cjs");

const themes = new Set(["tool","science","dev","read","learn","design","game","ai","social","news","encyclopedia","video","life","photography","finance","literature"]);
const token=s=>typeof s==="string"&&/^[a-z0-9-]{1,64}$/i.test(s);
const no=error=>({ok:false,error,sites:[]});
function installWorkDiscovery({register,crawler,background,active,proxyReady,canStart,windowRef,scriptPath,
  webContents,dialog,userData,leave,apps=require("./workApps.cjs").createWorkApps(),now=()=>performance.now()}) {
  let current,pane,sequence=0;
  const created=new WeakMap();
  const allowed=()=>canStart()&&active()&&!background.blocked;
  const cancel=(job)=>{ if(job)job.abort() };
  // The host owns exactly one newly created, stateless utility. The renderer
  // controls only a lease and the rectangle, never a PID, program or argument.
  const layout=b=>Array.isArray(b)&&b.length===8&&b.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=32000)
    &&b[4]>0&&b[5]>0&&b[0]+b[2]<=b[4]&&b[1]+b[3]<=b[5];
  register("dongbean:attach",async(_event,key,rect)=>{
    if(process.platform!=="win32"||pane||!allowed()||!token(key)||!layout(rect))return false;
    const win=windowRef(),wc=win.webContents,revision=background.revision;
    const job={key,rect,size:[]};
    created.set(job,++sequence);
    const alive=()=>job===pane&&allowed()&&win===windowRef()&&background.revision===revision;
    const cp=require("node:child_process"),path=require("node:path");
    let host,utility,timer,done,confirmed=false;
    const result=new Promise(resolve=>{done=resolve});
    const send=line=>{if(host?.stdin.writable)host.stdin.write(line+"\n")};
    const halt=job.close=()=>{
      if(pane!==job)return;
      job.invalidate?.();pane=undefined;
      clearTimeout(timer);done(false);
      for(const [target,event] of listeners)target.removeListener(event,halt);
      if(host?.stdin.writable)host.stdin.end("close\n");
      setTimeout(()=>{
        if(utility&&utility.exitCode===null&&!utility.killed)utility.kill();
        if(host&&host.exitCode===null&&!host.killed)host.kill();
      },1600).unref();
    };
    const listeners=[[win,"closed"],[wc,"did-start-navigation"],[wc,"render-process-gone"]];
    pane=job;
    for(const [target,event] of listeners)target.once(event,halt);
    timer=setTimeout(halt,17500);
    let previous;
    job.move=rect=>{
      if(!rect[2]||!rect[3])job.invalidate?.();
      job.rect=rect;
      if(!confirmed)return;
      const line=rect.length?rect.join(" "):"hide";
      if(line!==previous){send(line);previous=line}
    };
    try{
      const d=await apps.prepareEmbed("charmap",alive);
      if(!d||!alive()||d.id!=="charmap"||d.args.length||path.relative(d.file,path.join(process.env.SystemRoot,"System32","charmap.exe"))){
        await d?.discard();halt();return false;
      }
      host=cp.spawn(path.join(d.cwd,"WindowsPowerShell","v1.0","powershell.exe"),
        ["-NoLogo","-NoProfile","-NonInteractive","-File",scriptPath("inside-window.ps1")],
        {env:d.env,cwd:d.cwd,windowsHide:true,shell:false,stdio:["pipe","pipe","ignore"]});
      host.on("error",halt).on("exit",halt);host.stdin.on("error",halt);
      const lines=require("node:readline").createInterface({input:host.stdout});
      lines.on("line",async state=>{
        try{
          if(!alive())return halt();
          if(state==="ready"&&!utility){
            const h=win.getNativeWindowHandle();
            const handle=h.length>=8?h.readBigUInt64LE():h.readUInt32LE();
            if(!await d.verify()||!alive())return halt();
            utility=cp.spawn(d.file,[],{cwd:d.cwd,env:d.env,windowsHide:true,shell:false,stdio:"ignore"});
            utility.on("error",halt).on("exit",halt);
            utility.once("spawn",()=>{if(alive())send([handle,process.pid,utility.pid].join(" "));else halt()});
          }else if(state==="attached"){
            job.confirmed=true;confirmed=true;clearTimeout(timer);job.move(job.rect);done(true);
          }else if(/^visible [1-9]\d{0,4} [1-9]\d{0,4}$/.test(state))job.size=state.split(" ").slice(1).map(Number);
          else halt();
        }catch{halt()}
      });
      return await result;
    }catch{halt();return false}
  });
  register("dongbean:layout",(_event,key,rect)=>{
    if(!token(key)||!pane||pane.key!==key||!Array.isArray(rect)||rect.length&&!layout(rect))return null;
    if(!canStart()){pane.close();return null}
    pane.move(rect);
    return pane.size;
  });
  register("dongbean:detach",(_event,key)=>{
    if(token(key)&&pane?.key===key)pane.close();
    return true;
  });
  register("dongbean:work-leave",(_event,key)=>{
    if(!token(key))return false;
    if(current?.key===key)cancel(current);
    leave?.(key);
    return true;
  });
  let grant,asking=false,generation=new AbortController();
  function reset(){
    const previous=generation;
    generation=new AbortController();
    grant=undefined;
    cancel(current);
    previous.abort();
  }
  register("dongbean:work-revoke",()=>{reset();return true});

  // Only a catalog plan supplied by the main-process service coordinator can
  // reach the crawler. Renderer-provided text is never a search anchor.
  async function discover(input,parent,confirming){
    const {key,theme,network:enabled}=input;
    const networkConsent=input.networkConsent===true;
    const excludeHosts=Array.isArray(input.excludeHosts)?input.excludeHosts.slice():undefined;
    const anchors=input.query.split(/\s+/);
    if(!token(key)||!themes.has(theme)||enabled!==true||!Array.isArray(anchors)||anchors.length>6||
       anchors.some(x=>typeof x!=="string"||x.length>32)||!Array.isArray(excludeHosts)||excludeHosts.length>64||
       excludeHosts.some(x=>typeof x!=="string"||x.length>253))return no("invalid");
    if(!allowed()||parent.aborted)return no("paused");
    if(!proxyReady())return no("proxy");
    if(current)return no("busy");
    const win=windowRef(),job=new AbortController();
    job.key=key;current=job;
    const signal=AbortSignal.any([background.signal,job.signal,parent]);
    const live=()=>!signal.aborted&&allowed()&&proxyReady()&&win===windowRef()&&!win.isDestroyed();
    const halt=()=>cancel(job);
    win.on("hide",halt);win.on("minimize",halt);win.on("closed",halt);
    win.webContents.on("did-start-navigation",halt);
    try{
      if(!networkConsent||grant?.signal!==background.signal||grant?.win!==win){
        if(asking)return no("busy");
        asking=true;
        let decision;
        let resume;
        try{
          resume=confirming?.();
          decision=await waitForProvider(signal,()=>dialog.showMessageBox(win,{
            signal,
            type:"question",title:"为当前任务查找公开资料",
            message:networkConsent?"本次程序会话允许咚豆按需查找公开资料吗？":"只为这次任务查找公开资料吗？",
            detail:"只按公共目录的固定主题查找，不发送你的原话、文件名、应用或使用记录。可随时在工作空间关闭联网发现。",
            buttons:["取消",networkConsent?"本次会话允许":"仅这次允许"],defaultId:0,cancelId:0
          }));
        }finally{asking=false;resume?.()}
        if(!live())return no("paused");
        if(decision.response!==1)return no("denied");
        if(networkConsent)grant={signal:background.signal,win};
      }
      if(!live())return no("paused");
      const r=await waitForProvider(signal,()=>crawler.discoverWork({theme,anchors,excludeHosts,signal}));
      if(!live())return no("paused");
      if(!r?.ok)return no(r?.error==="busy"?"busy":"unavailable");
      return {ok:true,cached:!!r.cached,probed:r.probed,sites:(r.sites||[]).slice(0,5).map(s=>({
        url:s.href,title:s.title,detail:s.blurb
      }))};
    }catch{return no(signal.aborted?"paused":"unavailable")}
    finally{
      win.removeListener("hide",halt);win.removeListener("minimize",halt);win.removeListener("closed",halt);
      if(!win.isDestroyed())win.webContents.removeListener("did-start-navigation",halt);
      if(current===job)current=undefined;
    }
  }

  async function collect(plan,parent,confirming){
    const signal=AbortSignal.any([generation.signal,background.signal,parent]);
    const win=windowRef();
    const valid=()=>!signal.aborted&&allowed()&&win===windowRef()&&!win.isDestroyed();
    if(!valid())throw Error("paused");
    const result={};
    try{
      // Keep local matches in this process. Search only known catalog terms.
      const rows=crawler.crawlSearch(userData(),plan.query,16);
      result.index=rows.map(s=>({url:s.url,title:s.title,detail:s.snippet}));
    }catch{result.index=[]}
    if(plan.apps&&valid())result.apps=await waitForProvider(signal,()=>apps.list(plan.refresh)).catch(()=>[]);
    if(plan.network&&valid()){
      const response=await discover(plan,signal,confirming);
      if(response.ok&&response.sites.length)result.network=response.sites;
      else if(response.ok)result.networkError="no_matches";
      else result.networkError=response.error;
    }
    if(!valid())throw Error("paused");
    return result;
  }

  // Navigation receipts are created only by real guests of the bound window.
  // Neither a renderer's load notification nor a caller-supplied timer is proof.
  const loaded=new WeakMap(),claimed=new WeakMap();
  function track(guest){
    created.set(guest,++sequence);
    let complete=false;
    function invalidate(){complete=false;loaded.delete(guest)}
    guest.on("did-start-navigation",(_event,_url,_inPage,main)=>{
      if(main!==false)invalidate();
    });
    guest.on("did-navigate",(_event,_url,status)=>{
      invalidate();complete=Number.isInteger(status)&&status>=200&&status<300;
    });
    guest.on("did-finish-load",()=>{if(complete)loaded.set(guest,true)});
    guest.on("did-fail-load",(_event,_code,_message,_url,main)=>{if(main!==false)invalidate()});
    guest.on("render-process-gone",invalidate);
    guest.once("destroyed",invalidate);
  }
  function observe(item,id,receipt,after,allowTiming){
    const win=windowRef(),revision=background.revision;
    const guest=item.url&&Number.isSafeInteger(id)?webContents.fromId(id):undefined;
    const job=item.appId==="charmap"&&id===undefined?pane:undefined;
    const owner=guest||job;
    if(!owner||!receipt||!(created.get(owner)>after)||claimed.has(owner)&&claimed.get(owner).receipt!==receipt)return;
    // Without the separate resource grant, verify explicit actions only.
    // No dwell timer or elapsed-time sample is created for a session choice.
    const start=allowTiming?now():undefined;
    let closed=false;
    function valid(duration){
      if(closed||!allowed()||win!==windowRef()||background.revision!==revision||
        !win.isVisible()||!win.isFocused()||win.isMinimized()||
        (duration>0&&(start===undefined||now()-start<duration)))return false;
      if(job)return job===pane&&job.confirmed&&!!job.rect[2]&&!!job.rect[3]&&(!duration||job.size.length===2);
      return !guest.isDestroyed()&&guest.getType()==="webview"&&guest.hostWebContents===win.webContents&&
        loaded.has(guest)&&!guest.isLoadingMainFrame()&&guest.getURL().split("#")[0]===item.url;
    }
    if(!valid(0))return;
    const use=claimed.get(owner)||{receipt};
    claimed.set(owner,use);
    const signal=background.signal;
    const listeners=[[win,"hide"],[win,"blur"],[win,"minimize"],[win,"closed"]];
    if(guest)for(const event of ["destroyed","did-navigate","did-finish-load","render-process-gone"])listeners.push([guest,event]);
    function close(){
      if(closed)return;
      closed=true;
      for(const [target,name] of listeners)target.removeListener(name,close);
      signal.removeEventListener("abort",close);
      if(job)job.invalidate=undefined;
    }
    if(job)job.invalidate=close;
    for(const [target,name] of listeners)target.once(name,close);
    signal.addEventListener("abort",close,{once:true});
    return {valid,close,use};
  }
  return {collect,track,observe,reset,checkpoint:()=>sequence};
}
module.exports={installWorkDiscovery};

