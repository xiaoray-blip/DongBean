"use strict";
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");
const {randomUUID}=require("node:crypto");
const {performance}=require("node:perf_hooks");
const {setTimeout:delay}=require("node:timers/promises");
const assert=require("node:assert/strict");
const ok=()=>({enabled:true,changed:true,items:[],platform:{level:1,persistent:false,paused:false,actions:{}}});
const samples=[
{action:"plan",text:"请尽快帮我整理清单"},
{action:"composeBoard",preset:"tree",operationId:randomUUID()},
{action:"execute",kind:"create",text:"甲\n乙\n甲",rules:["unique"]},
{action:"execute",kind:"study",text:"行星环绕恒星运转。月球绕地球公转。"},
{action:"execute",kind:"compare",left:"item,qty\na,1",right:"item,qty\na,2"},
{action:"resources",kind:"compare",key:randomUUID(),text:"图表 合成筛选条件"}
];

function summary(rows){
  const sorted=rows.map(x=>x.wall).sort((a,b)=>a-b);
  const p=q=>Number(sorted[Math.ceil(q*sorted.length)-1].toFixed(3));
  const count=key=>rows.filter(x=>x[key]).length;
  return {runs:rows.length,first:count("first"),complete:count("complete"),
    wallFirst:count("wallFirst"),wallComplete:count("wallComplete"),p50:p(.50),p95:p(.95),max:p(1)};
}
const cases=["plan","board","create","study","compare","resources"];
const verify=[
  r=>{assert.equal(r.kind,"create");assert.equal(r.recipe,"list")},
  r=>{assert.equal(r.verified,true);assert.deepEqual(r.result.parts.map(x=>x.shape),["cylinder","cone"])},
  r=>{assert.equal(r.verified,true);assert.equal(r.result.output,"甲\n乙");assert.equal(r.result.removed,1)},
  r=>{assert.equal(r.verified,true);assert.equal(r.result.cards.length,1);
    const {front,key}=r.result.cards[0];
    assert.equal(front.replace("____",key),samples[3].text)},
  r=>{assert.equal(r.verified,true);assert.equal(r.result.changed,1);
    assert.deepEqual(r.result.rows.map(x=>[x.name,x.a,x.b]),[["a","1","2"]])},
  r=>{assert.ok(r.items.length);assert.ok(r.items.every(x=>x.source==="public"&&/^https:\/\//.test(x.url)))}
];
const stalled=()=>new Promise(()=>{});
async function group(mode,busy,rounds){
  const service=createServiceAgent(()=>({free:busy?0:6*1024**3,total:100,idle:95,capacity:8*1024**3}));
  const readings=Object.fromEntries(cases.map(name=>[name,[]]));
  let side=0,aborted=0;
  const delayed=async signal=>{
    side++;
    if(signal)signal.addEventListener("abort",()=>aborted++,{once:true});
    return stalled();
  };
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,
    read:async()=>({}),feedback:async req=>mode==="journal"&&req.action!=="suggestions"?delayed():
      mode==="memory"?delayed():ok(),
    resources:{collect:async(_,signal)=>mode==="index"?delayed(signal):{},checkpoint:()=>1,reset(){}},
    ...(mode==="provider"?{assess:async(_,token)=>delayed(token)}:{})
  };
  try{
    for(let round=0;round<rounds;round++)for(let i=0;i<samples.length;i++){
      if(mode==="index"&&i!==5)continue;
      const sample=structuredClone(samples[i]);
      if(i===1)sample.operationId=randomUUID();
      if(i===5)sample.key=randomUUID();
      const start=performance.now();
      const reply=await service.handle(sample,host);
      const wall=performance.now()-start;
      assert.equal(reply.ok,true);
      verify[i](reply);
      const {firstMs,finishMs,withinFirst,withinFinish}=reply.serviceTurn;
      assert.ok(firstMs>0&&finishMs>firstMs);
      readings[cases[i]].push({wall,first:withinFirst,complete:withinFinish,
        wallFirst:wall<=firstMs,wallComplete:wall<=finishMs});
      if(i===5)service.leaveResources(sample.key);
    }
    if(mode!=="live")assert.ok(side>0,"No stalled adapter called");
    if(mode==="provider"||mode==="index")assert.equal(aborted,side);
    return {mode,busy,side,aborted,all:summary(Object.values(readings).flat()),
      cases:Object.fromEntries(Object.entries(readings).filter(([,v])=>v.length).map(([k,v])=>[k,summary(v)]))};
  }finally{service.reset()}
}
async function main(){
  const groups=[];
  for(const busy of [false,true]){
    for(const mode of ["live","memory","provider","journal","index"])
      groups.push(await group(mode,busy,mode==="live"?42:4));
  }
  const keys=["runs","first","complete","wallFirst","wallComplete"];
  const totals=Object.fromEntries(keys.map(k=>[k,groups.reduce((n,g)=>n+g.all[k],0)]));
  const passed=keys.every(k=>totals[k]===totals.runs);
  console.log(JSON.stringify({protocol:1,unit:"ms",scope:"compiled service, offline synthetic inputs",groups,totals,passed},null,2));
  if(!passed)process.exitCode=1;
}
// The watchdog is a test failure, never a fast reply.
const timeout=setTimeout(()=>{console.error("Unresolved foreground operation");process.exit(2)},60000);
main().catch(error=>{console.error("Foreground verification failed",error.code??error.name,error.stack?.match(/verify-foreground\.cjs:\d+/g));process.exitCode=2})
  .finally(()=>clearTimeout(timeout));
