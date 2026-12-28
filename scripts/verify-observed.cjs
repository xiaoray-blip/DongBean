"use strict";
// The real scheduler is the only caller of tick. Synthetic input in a
// temporary in-memory profile. No desktop or file permissions.
const assert=require("node:assert/strict"),path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const app=require("./fixtures/seconds-v2.json");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const h=openEngine({scheduler:true,pollMs:1200});
const run=(op,params)=>h.dispatch({op,...params});
const approve=async(op,params)=>run("confirm",{token:(await run(op,params)).token});
async function main(){
  const {id}=await approve("importSoftware",{app});
  const example=text=>({source:{text},software:[id]});
  const before=await approve("softwareWatch",{id,enabled:true});
  assert.equal(before.enabled,true);
  const wrong=[];
  for(const text of ["0.7143,3.52e307","4.15e307,0.0046"]){
    const preview=await run("desktopTransfer",example(text));
    assert(preview.preview.text.includes("Infinity"));
    await run("discard");wrong.push(preview.preview.text);
  }
  const until=Date.now()+240000;
  let ready;
  while(Date.now()<until){
    await delay(600);
    let report;
    try{report=await run("repairReport",{id})}
    catch(e){if(e.message.includes("上一项操作"))continue;throw e}
    assert.doesNotMatch(JSON.stringify(report),/0\.7143|3\.52e307|4\.15e307|0\.0046/);
    const [task]=report.pending;
    assert.equal(task?.source,"diagnosis");
    if(task.status==="ready"){ready=task;break}
    if(task.status!=="queued"&&task.status!=="running")throw Error(JSON.stringify(task));
  }
  assert(ready,"等待后台诊断超时");
  assert.deepEqual((await run("softwareInfo",{id})).app,app);
  for(const [text,value] of [["3,0.073","3000,73"],["0.1,2e306","输入无效"],["5e307","输入无效"],["0.01,abc","输入无效"]]){
    assert.equal((await run("trialChange",{id:ready.id,text})).text,value);
  }
  const approval=await run("acceptChange",{id:ready.id});
  assert.doesNotMatch(JSON.stringify(approval),/0\.7143|3\.52e307|4\.15e307|0\.0046/);
  await run("discard");
  assert.deepEqual((await run("softwareInfo",{id})).app,app);
  await approve("softwareWatch",{id,enabled:false});
  assert.equal((await run("repairReport",{id})).pending.length,0);
  console.log(JSON.stringify({runtime:await run("runtime"),wrong,source:ready.source,
    approvedExternally:false,scheduler:true,trace:ready.trace,passed:ready.passed,checks:ready.checks,
    independent:4,originalPreserved:true,revoked:true},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(h.close);
