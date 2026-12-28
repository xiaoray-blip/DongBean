"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Worker } = require("node:worker_threads");
const { normalizeVaultHost } = require("./learningVault.cjs");

// One worker per request. No DOM, shared cookie jar, redirects or renderer JS.
function anonymousArticle(lib,url,denyHosts,signal) {
  return new Promise((resolve,reject)=>{
    if (signal.aborted) return resolve(null);
    const task = new Worker(path.join(lib,"anonymousWorker.mjs"),{
      workerData:{url,denyHosts},resourceLimits:{maxOldGenerationSizeMb:96,stackSizeMb:4}
    });
    let done=false;
    const stop=()=>finish(null);
    const finish=(article,error)=>{
      if(done)return;
      done=true;
      clearTimeout(timer);
      signal.removeEventListener("abort",stop);
      void task.terminate().catch(()=>{});
      if(error)reject(new Error("Anonymous worker unavailable"));
      else resolve(article);
    };
    const timer=setTimeout(stop,24000);
    signal.addEventListener("abort",stop,{once:true});
    task.once("message",article=>finish(article));
    task.once("error",()=>finish(null,true));
    task.once("exit",()=>finish(null,true));
  });
}

function createCorpusJobs({lib,controller,denyHosts=[],idleMs=5000,request}) {
  const denied=denyHosts.map(normalizeVaultHost);
  const load=file=>import(pathToFileURL(path.join(lib,file)).href);
  const queue=new Map();
  const recent=new Map();
  let timer,active,paused=true,running=false,blocked=false;
  function boundary(deferWork,hard) {
    blocked=deferWork;
    if(hard)cancel();
    else if(blocked){
      clearTimeout(timer);
      timer=undefined;
      active?.abort();
    }else schedule();
  }
  let quotaOwner;
  function forgetHosts(){
    recent.clear();
    quotaOwner=undefined;
  }
  const cancel=()=>{
    clearTimeout(timer);
    timer=undefined;
    for(const item of queue.values())item.release();
    queue.clear();
    active?.abort();
  };
  function schedule() {
    if (blocked || running || paused || timer || !queue.size) return;
    timer=setTimeout(()=>{timer=undefined;void drain()},idleMs);
    timer.unref?.();
  }
  function defer() {
    clearTimeout(timer);
    timer=undefined;
    schedule();
  }
  async function drain(){
    if (blocked || paused || running || !queue.size) return;
    const [host,item]=queue.entries().next().value;
    queue.delete(host);
    const {candidate,owner}=item;
    const job=new AbortController();
    running=true;
    active=job;
    const cancelJob=()=>job.abort();
    owner.addEventListener("abort",cancelJob,{once:true});
    const live=()=>!blocked && !paused && !job.signal.aborted && !owner.aborted && controller.capture(candidate.ts)===owner;
    try {
      if(!live())return;
      const [{publicArticleUrl},{mergeCorpus,pruneCorpus}]=await Promise.all([load("anonCrawl.mjs"),load("corpusGate.mjs")]);
      if(!live() || !publicArticleUrl(candidate.url,denied))return;
      const now=Date.now();
      for(const [key,ts] of recent)if(now-ts>=86400000)recent.delete(key);
      if(recent.has(host) || recent.size>=20)return;
      const saved=controller.read(owner);
      const fresh=pruneCorpus(saved,now);
      if(fresh.length!==saved.length)controller.replace(owner,fresh);
      if(fresh.some(row=>row.kind==="corpus" && row.data.url===candidate.url))return;
      recent.set(host,now);
      const article=await (request ? request(candidate.url,denied,job.signal) :
        anonymousArticle(lib,candidate.url,denied,job.signal));
      if(!article || !live())return;
      // Re-read after I/O so a fresh evaluation or user action cannot be lost.
      const rows=controller.read(owner);
      const updated=mergeCorpus(rows,candidate,article,Date.now());
      if(updated!==rows && live())controller.replace(owner,updated);
    } catch { /* Missing evidence, unavailable disk or cancelled work: skip this visit. */ }
    finally {
      item.release();
      owner.removeEventListener("abort",cancelJob);
      active=undefined;
      running=false;
      schedule();
    }
  }
  function offer(raw) {
    if(blocked || paused || !raw || denied.some(x=>!x) || !Number.isSafeInteger(raw.ts) ||
      !["pos","strong_pos"].includes(raw.label) || !["S","A"].includes(raw.quality) ||
      !Number.isSafeInteger(raw.textLen) || raw.textLen<300 || raw.textLen>1_000_000 ||
      typeof raw.theme!=="string" || !/^[a-z]{1,32}$/.test(raw.theme) ||
      typeof raw.url!=="string" || raw.url.length>2048 || /[?#]/.test(raw.url))return false;
    const owner=controller.capture(raw.ts);
    if(!owner || owner.aborted)return false;
    if(owner!==quotaOwner) {
      quotaOwner?.removeEventListener("abort",forgetHosts);
      recent.clear();
      quotaOwner=owner;
      owner.addEventListener("abort",forgetHosts,{once:true});
    }
    let url;
    try{url=new URL(raw.url)}catch{return false}
    const host=normalizeVaultHost(url.hostname);
    if(!host || url.href!==raw.url || url.protocol!=="https:" || url.username || url.password || url.port ||
       denied.some(h=>host===h || host.endsWith("."+h)) || queue.has(host) || queue.size>=4)return false;
    const {ts,theme,quality,label,textLen}=raw;
    const candidate={url:url.href,ts,theme,quality,label,textLen};
    const discard=()=>{if(queue.get(host)?.owner===owner)queue.delete(host)};
    owner.addEventListener("abort",discard,{once:true});
    queue.set(host,{candidate,owner,release:()=>owner.removeEventListener("abort",discard)});
    defer();
    return true;
  }
  // Expiry is local. No periodic network requests or user-page reads.
  let cleanup, lastOwner;
  const stopCleanup=()=>{
    clearTimeout(cleanup);
    lastOwner?.removeEventListener("abort",stopCleanup);
    lastOwner=undefined;
  };
  function maintain() {
    stopCleanup();
    cleanup=setTimeout(async()=>{
      try {
        const owner=controller.capture(Date.now());
        if(!owner)return;
        const {pruneCorpus}=await load("corpusGate.mjs");
        if(owner.aborted)return;
        const rows=controller.read(owner);
        const fresh=pruneCorpus(rows,Date.now());
        if(fresh.length!==rows.length)controller.replace(owner,fresh);
        cleanup=setTimeout(maintain,3600000);
        cleanup.unref?.();
        lastOwner=owner;
        owner.addEventListener("abort",stopCleanup,{once:true});
      } catch { /* Recheck on next management action. */ }
    },idleMs);
    cleanup.unref?.();
  }
  return {offer,defer,maintain,boundary,network(required){paused=required!==false;if(paused)cancel()}};
}

module.exports={createCorpusJobs,anonymousArticle};
