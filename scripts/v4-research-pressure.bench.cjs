"use strict";
// Local CPU microbenchmark. Measure one-time verification separately from
// lookup of already seen cells. No profile, app process, model or network.
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const assert=require("node:assert/strict");
const {performance}=require("node:perf_hooks");
const root=resolve(__dirname,"../src/lib/service/cycle");
const source=buildSync({stdin:{resolveDir:root,contents:[
  'export {admitPressure,competePressure,claimPressure,discardPressure} from "./research/pressure";',
  'export {infer,referencePressure} from "./lab/methods";',
  'export {experiment} from "./lab/engines";'
].join("\n")},bundle:true,format:"cjs",platform:"node",write:false}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",source)(mod,require);
const {admitPressure,competePressure,claimPressure,discardPressure,infer,referencePressure,experiment}=mod.exports;
const values=experiment("RE2",1,new AbortController().signal,false).candidate.values;
const compact=Object.freeze(values.slice());
const setup=[];
let release;
for(let i=0;i<40;i++){
  if(release)discardPressure(release);
  const start=performance.now();
  release=Object.freeze({version:i+1,method:admitPressure(values.slice())});
  const proof=competePressure(release,"continuity",()=>true);
  const ms=performance.now()-start;
  assert.equal(proof.mode,"conditional");
  if(i>=9)setup.push(ms);
}
const plan=claimPressure(release,"continuity");
for(let x=0;x<=16;x++)for(let y=0;y<=16;y++){
  const cold=plan.estimate(x,y);
  assert.equal(cold.reused,false);
  assert.equal(cold.output,referencePressure(x,y));
  assert.equal(plan.estimate(x,y).reused,true);
}
const loops=120000;
function run(fn){
  let sum=0;
  const start=performance.now();
  for(let i=0;i<loops;i++){
    const cell=(i>>>3)%289;
    sum+=fn(Math.floor(cell/17),cell%17);
  }
  return {ms:performance.now()-start,sum};
}
const kernels=[(x,y)=>referencePressure(x,y),(x,y)=>infer(compact,x,y),(x,y)=>plan.estimate(x,y).output];
const times=kernels.map(()=>[]);
for(let i=0;i<12;i++){
  // Rotate the first kernel on each pass to balance measurement order.
  const totals=new Set();
  for(let k=0;k<kernels.length;k++){
    const index=(i+k)%kernels.length;
    const {ms,sum}=run(kernels[index]);
    totals.add(sum);
    if(i>=3)times[index].push(ms);
  }
  assert.equal(totals.size,1);
}
const median=rows=>Number(rows.sort((a,b)=>a-b)[Math.floor(rows.length/2)].toFixed(3));
const [dense,compactMs,seen]=times.map(median);
console.log({node:process.version,platform:process.platform,requests:loops,
  prepareMs:median(setup),medianMs:{dense,compact:compactMs,seen}});
discardPressure(release);
