import {parentPort,workerData} from "node:worker_threads";
import {createHash} from "node:crypto";
import {normalizeSample,curateVaultPairs,VAULT_SAMPLES} from "./curator.mjs";
import {fitRanker} from "./ranker.mjs";

function processBatch({action,rows,batch,now}){
  const samples=new Map();
  const raw=rows.filter(r=>r.kind==="sample").map(r=>r.data.sample);
  for(const item of [...raw,...batch]){
    const s=normalizeSample(item,now);
    if(s && !samples.has(s.eventId))samples.set(s.eventId,s);
  }
  const retained=[...samples.values()].sort((a,b)=>b.ts-a.ts||a.eventId.localeCompare(b.eventId)).slice(0,VAULT_SAMPLES);
  // A later exposure can be a closer match. Do not let re-pairing
  // move a prior training event into evaluation, or revive retired votes.
  const history=new Map();
  for(const {kind,data} of rows)if(kind==="sample" && data.membership && data.sample)
    history.set(data.sample.eventId,data.membership);
  const pairs=curateVaultPairs(retained,now,history);
  for(const p of pairs){
    for(const id of [p.a.eventId,p.b.eventId,p.witnessId]){
      if(id)history.set(id,{split:p.split,retired:p.status==="superseded"});
    }
  }
  const active=pairs.filter(p=>p.status==="active");
  const train=active.filter(p=>p.split==="train").length;
  const holdout=active.length-train;
  const snapshot=createHash("sha256").update(JSON.stringify(active)).digest("hex");
  const record=rows.find(r=>r.kind==="adapter" && r.data.snapshot===snapshot && r.data.alpha===0);
  let candidate=action==="discard"?null:record;
  if(action==="train" && !candidate && train>=50){
    const fitted=fitRanker(pairs,now);
    if(fitted?.model && fitted.train===train && fitted.holdout===holdout){
      const {baseline,accuracy,lower,upper,eligible,model}=fitted;
      candidate={id:"rank14-offline",kind:"adapter",hosts:[],data:{
        type:"rank14",snapshot,alpha:0,model,summary:{baseline,accuracy,lower,upper,eligible}
      }};
    }
  }
  const report={samples:retained.length,train,holdout,trained:Boolean(candidate),
    baseline:null,accuracy:null,lower:null,upper:null,eligible:false};
  if(candidate){
    const {baseline,accuracy,lower,upper,eligible}=candidate.data.summary;
    Object.assign(report,{baseline,accuracy,lower,upper,eligible});
  }
  const next=retained.map(sample=>({id:"rank14-s-"+sample.eventId,kind:"sample",
    hosts:[sample.host],data:{type:"rank14",sample,membership:history.get(sample.eventId)??null}}));
  // References only; keep a single encrypted copy of each feature vector.
  for(const {id,group,a,b,status,split,weight,ts} of pairs)next.push({
    id:"rank14-p-"+id,kind:"pair",hosts:[a.host,b.host],
    data:{type:"rank14",group,winner:a.eventId,loser:b.eventId,status,split,weight,ts}
  });
  if(candidate)next.push(candidate);
  const write=JSON.stringify(next)!==JSON.stringify(rows);
  return {report,write,rows:write?next:[]};
}
parentPort.postMessage(processBatch(workerData));
