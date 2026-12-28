"use strict";
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const {runWorker}=require("./learningWorker.cjs");

function createRankingService({lib,controller,idleMs=5000,request=runWorker}){
  const pending=new Map();
  let task, timer, session, automatic=false, blocked=false, stopped=false, epoch=0;
  function boundary(paused,hard) {
    blocked=paused;
    stopped=hard;
    if(paused){
      epoch++;
      clearTimeout(timer);
      if(hard){
        session?.removeEventListener("abort",drop);
        drop();
      }else if(automatic)task?.abort();
    }else schedule();
  }
  function drop(){
    clearTimeout(timer);
    pending.clear();
    task?.abort();
    session=undefined;
  }
  function schedule(){
    clearTimeout(timer);
    if(blocked || !pending.size)return;
    timer=setTimeout(()=>{void run("flush").catch(()=>{});},idleMs);
    timer.unref?.();
  }
  function defer(){
    task?.abort();
    schedule();
  }
  async function offer(raw){
    if(blocked)return false;
    const stamp=epoch;
    const owner=controller.capture(raw?.ts);
    if(!owner || owner.aborted || pending.size>=32)return false;
    const {normalizeSample}=await import(pathToFileURL(path.join(lib,"curator.mjs")).href);
    const sample=normalizeSample(raw);
    if(blocked || stamp!==epoch || !sample || owner.aborted || controller.capture(sample.ts)!==owner ||
      pending.size>=32 || pending.has(sample.eventId))return false;
    if(session!==owner){
      session?.removeEventListener("abort",drop);
      drop();
      session=owner;
      owner.addEventListener("abort",drop,{once:true});
    }
    pending.set(sample.eventId,sample);
    defer();
    return true;
  }
  const owned=row=>row.id.startsWith("rank14-") && row.data.type==="rank14";
  async function run(action){
    if(stopped || blocked&&action==="flush" || !["status","train","discard","flush"].includes(action) || task)return null;
    const now=Date.now(), owner=controller.capture(now);
    if(!owner || owner.aborted)return null;
    automatic=action==="flush";
    const job=task=new AbortController();
    const cancel=()=>job.abort();
    owner.addEventListener("abort",cancel,{once:true});
    clearTimeout(timer);
    try {
      if(action==="train"){
        await new Promise(resolve=>{
          const t=setTimeout(resolve,idleMs);
          job.signal.addEventListener("abort",()=>{clearTimeout(t);resolve();},{once:true});
        });
      }
      if(job.signal.aborted || controller.capture(now)!==owner)return null;
      const batch=!blocked&&session===owner ? [...pending.values()] : [];
      const rows=controller.read(owner).filter(owned);
      const reply=await request(lib,"rankingWorker.mjs",{action,rows,batch,now},job.signal);
      if(!reply || job.signal.aborted || controller.capture(now)!==owner)return null;
      if(reply.write){
        // Preserve unrelated writes (e.g. an article finished while fitting).
        const current=controller.read(owner);
        controller.replace(owner,[...current.filter(row=>!owned(row)),...reply.rows]);
      }
      for(const s of batch)pending.delete(s.eventId);
      return reply.report;
    } finally {
      owner.removeEventListener("abort",cancel);
      automatic=false;
      task=undefined;
      if(job.signal.aborted)schedule();
    }
  }
  return {offer,run,defer,boundary};
}
module.exports={createRankingService};
