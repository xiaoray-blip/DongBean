"use strict";
// Synthetic data in a new in-memory profile, no OS, file or sync grants.
// The script acts as the reviewer for this fixed test only.
const assert=require("node:assert/strict");
const path=require("node:path");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const h=openEngine(process.argv[3]?{modelDir:path.resolve(process.argv[3])}:{});
const run=(op,params={})=>h.dispatch({op,...params});
const confirm=({token})=>{assert(token);return run("confirm",{token})};
const approve=async(op,params)=>confirm(await run(op,params));

async function check(){
  const original={v:1,version:1,name:"两倍",stateful:false,
    steps:[{kind:"js",code:"return Number(input)*2;"}],tests:[{input:"1.5",expected:"3"}]};
  const {id}=await approve("importSoftware",{app:original});
  await approve("softwareWatch",{id,enabled:true});
  const transfer=text=>({source:{text},software:[id]});
  const failure=text=>assert.rejects(run("desktopTransfer",transfer(text)),/隔离计算/);
  await failure("apple");
  assert((await run("tick")).idle);
  await failure("banana");
  const state=await run("softwareChanges",{id});
  assert.equal(state.changes[0].source,"diagnosis");
  assert.equal(state.watches[0].failures.text,2);
  assert.doesNotMatch(JSON.stringify(state),/apple|banana/);
  let ready=await run("tick");
  // A partial improvement can reserve one bounded follow-up round. Require
  // evidence of progress and the same task before advancing the scheduler.
  if(ready.status==="queued"){
    assert.equal(ready.runs,1);
    assert.equal(ready.rounds,2);
    assert.equal(ready.software,id);
    assert(ready.trace.some(x=>x.strategy!=="baseline"&&x.strategy!=="resume"&&!x.repeated&&
      !x.regressions&&x.passed>0&&x.passed<x.total));
    const first=ready;
    ready=await run("tick");
    assert.equal(ready.draft,first.draft);
    assert.equal(ready.runs,2);
  }
  assert.equal(ready.status,"ready");
  assert.equal(ready.passed,4);
  assert.equal(ready.regressions,1);
  const runtime=await run("runtime");
  assert(runtime.model);
  const fresh={"3.75":"7.5","-2.5":"-5","pear":"输入无效","2e999":"输入无效","9.1e307":"输入无效"};
  for(const [text,expected] of Object.entries(fresh)){
    const output=await run("trialChange",{id:ready.draft,text});
    assert.equal(output.text,expected,text);
  }
  await failure("pear");
  assert.deepEqual((await run("softwareInfo",{id})).app,original);
  const proposal=await run("acceptChange",{id:ready.draft});
  assert(proposal.preview.proof.pass);
  assert.doesNotMatch(JSON.stringify(proposal),/apple|banana/);
  const installed=await confirm(proposal);
  assert.equal(installed.version,2);
  assert.deepEqual(await run("softwareChanges",{id}),{watches:[],changes:[]});
  for(const [text,expected] of Object.entries(fresh)){
    const output=await approve("desktopTransfer",transfer(text));
    assert.equal(output.text,expected,text);
  }
  const revised=(await run("softwareInfo",{id})).app;
  assert.equal((await approve("rollbackSoftware",{id})).version,1);
  await failure("pear");
  assert((await run("tick")).idle);
  console.log(JSON.stringify({passed:true,runtime,rounds:ready.runs,attempts:ready.attempts,original,revised,
    heldOut:fresh,rolledBack:true},null,2));
}
check().catch(e=>{console.error(e);process.exitCode=1}).finally(h.close);
