"use strict";
const {runWorker}=require("./learningWorker.cjs");

function validQuestion(value) {
  if(!value || typeof value.id!=="string" || !/^corpus-[a-f0-9]{64}$/.test(value.id) ||
      typeof value.question!=="string" || value.question.length>180 || value.question.trim().length<3)return false;
  const clean=value.question.normalize("NFKC");
  return !/[\u0000-\u001f<>@]|https?:|[a-z0-9+/_-]{24,}|(?:\d[\s().+-]*){7}/i.test(clean);
}

function createKnowledgeService({lib,controller,request=(dir,input,signal)=>runWorker(dir,"knowledgeWorker.mjs",input,signal)}){
  let running=0;
  return async function knowledge(action,payload) {
    const now=Date.now();
    const owner=controller.capture(now);
    if(action==="available")return Boolean(owner);
    if(!owner || running>=2 || !["query","monthly","report","confirm"].includes(action))return null;
    if(action==="query" && (typeof payload!=="string" || !payload.trim() || payload.length>300))return null;
    if(action==="confirm" && !validQuestion(payload))return null;
    running++;
    try{
      const rows=controller.read(owner).filter(row=>row.kind==="corpus" ||
        (row.kind==="eval" && row.data.type==="knowledge" && action!=="query"));
      const args=action==="confirm"?{id:payload.id,question:payload.question.trim()}:action==="query"?payload:null;
      const reply=await request(lib,{action,rows,args,now},owner);
      if(!reply || owner.aborted || controller.capture(now)!==owner)return null;
      // Check revocation again after the worker returns. A concurrent refresh
      // can replace an article under the same stable URL while a query runs.
      const current=controller.read(owner);
      const versions=new Map(current.filter(r=>r.kind==="corpus").map(r=>[r.id,r.data]));
      const end=Date.now();
      for (const row of rows) {
        if(row.kind!=="corpus" || row.data.ttlAt<=now)continue;
        const latest=versions.get(row.id);
        if(!latest || latest.ttlAt<=end || latest.fetchedAt!==row.data.fetchedAt ||
            latest.simhash!==row.data.simhash)return null;
      }
      if(action==="confirm"){
        // If a different confirmation won the race, require a fresh report.
        const confirmed=items=>items.filter(row=>row.kind==="eval" && row.data.type==="knowledge").length;
        if(confirmed(current)!==confirmed(rows))return null;
        const record=reply.record;
        if(!record || record.kind!=="eval" || record.data.corpusId!==args.id ||
            current.some(row=>row.id===record.id))return null;
        controller.replace(owner,[...current,record]);
      }
      return reply.result;
    } finally { running--; }
  };
}
module.exports={createKnowledgeService};
