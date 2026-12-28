"use strict";
// Offline, synthetic and reproducible. No account, clock, hardware ID or data file.
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");
const {randomUUID}=require("node:crypto");
const assert=require("node:assert/strict");
const {setTimeout:delay}=require("node:timers/promises");
const {performance}=require("node:perf_hooks");

function percentiles(samples){
  const sorted=[...samples].sort((a,b)=>a-b);
  const p=q=>Number(sorted[Math.ceil(q*sorted.length)-1].toFixed(3));
  return {samples:samples.length,p50:p(.5),p95:p(.95)};
}

async function main(){
  const taskId=randomUUID(),service=createServiceAgent();
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,
    read:async()=>({}),feedback:async()=>({enabled:false,items:[],
      platform:{persistent:false,paused:false,research:false,level:0,actions:{}}})};
  const send=body=>service.handle({action:"platform",taskId,...body},host);
  try{
    const {design}=await send({event:"design",goal:"先去重，再排序"});
    assert.deepEqual(design.steps.map(s=>s.op),["local.unique","local.sort"]);
    await delay(120);
    const different=[],same=[];
    let prepared=0;
    // Pair identical input immediately with each miss. Always change the first
    // record so the next pair cannot accidentally match the previous one.
    for(let i=0;i<55;i++){
      const rows=Array.from({length:1500},(_,j)=>String((j*31)%701));
      rows[0]=String(10000+i);
      const inputs={[design.fields[0].id]:rows.join("\n")};
      let previous;
      for(const hit of [false,true]){
        const start=performance.now();
        const reply=await send({event:"run",version:design.version,inputs});
        const duration=performance.now()-start;
        assert.equal(reply.verified,true);
        assert.equal(reply.cycle.reused,hit?2:0);
        if(hit)assert.deepEqual(reply.outputs,previous);
        previous=reply.outputs;
        if(i>=5){
          (hit?same:different).push(duration);
          if(reply.cycle.prepared)prepared++;
        }
      }
    }
    console.log(JSON.stringify({unit:"ms",rows:1500,warmupPairs:5,prepared,
      changedInput:percentiles(different),sameInput:percentiles(same)},null,2));
  }finally{service.reset()}
}
main().catch(()=>{console.error("Synthetic service check failed.");process.exitCode=1});
