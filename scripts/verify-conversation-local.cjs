"use strict";
// Manual, offline conversation benchmark. Requires a compiled engine,
// DONGBEAN_PYTHON and DONGBEAN_MODEL. Run each mode in a separate process.
// The worker counter observes starts only. Never intercept prompts or replies.
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const {setTimeout:delay}=require("node:timers/promises");
const [dir,mode,...flags]=process.argv.slice(2);
assert.ok(dir&&["cold","prepared","handoff"].includes(mode)&&flags.every(x=>
  ["--show","--require-decode","--require-attention","--require-exact","--require-deadlines"].includes(x)),
  "node scripts/verify-conversation-local.cjs <compiled-engine> cold|prepared|handoff [--show] [--require-decode] [--require-attention] [--require-exact] [--require-deadlines]");
const root=path.resolve(dir);
for(const name of ["DONGBEAN_PYTHON","DONGBEAN_MODEL"]){
  const p=process.env[name];
  assert.ok(p&&path.isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&fs.existsSync(p),name);
}
process.env.HF_HUB_OFFLINE=process.env.TRANSFORMERS_OFFLINE=process.env.HF_HUB_DISABLE_TELEMETRY="1";
let workers=0;
const spawn=cp.spawn;
function load(){
  cp.spawn=function(command,args,...rest){
    if(args.includes(path.join(root,"companion","worker.py")))workers++;
    return spawn(command,args,...rest);
  };
  try{return require(path.join(root,"engine.cjs"))}finally{cp.spawn=spawn}
}
const {openEngine}=load();
const {createServiceAgent}=require(path.join(root,"serviceAgent.cjs"));
const print=row=>console.log(JSON.stringify(row));
const {exact,open}=require("./qa-conversation-cases.cjs");
async function main(){
  const service=createServiceAgent();
  // Measure the local model separately from the built-in answer tools.
  const engine=openEngine({modelDir:process.env.DONGBEAN_MODEL,answerTools:false});
  const live=()=>true;
  const host={guard(){},blocked:()=>false,foreground:live,
    base:{available:live,confirm:async()=>true,prepare:engine.prepareBase,ready:engine.baseReady}};
  const warm=event=>service.handle({action:"prepareBase",event},host);
  const start=performance.now();
  const elapsed=()=>Math.round(performance.now()-start);
  try{
    if(mode!=="cold"){
      assert.ok((await warm("queue")).accepted);
      while(true){
        const {state}=await warm("status");
        if(mode==="handoff"&&state==="preparing"){
          await delay(5000);
          assert.equal((await warm("status")).state,"preparing");
          break;
        }
        if(mode==="prepared"&&state==="ready")break;
        assert.ok(["queued","preparing"].includes(state)&&elapsed()<31000,"后台准备未能完成");
        await delay(25);
      }
    }
    print({mode,preparationBeforeFirstAskMs:elapsed(),workers});
    const data=[],excerpt="咚豆界面 · 咚豆小岛。比如“我想学视频剪辑”。也可以把手头的文件拖到这里。";
    for(const [i,[text,keys]] of [...exact,...open.map(q=>[q])].entries()){
      const ask=()=>service.answer(signal=>engine.interactive({op:"ask",text,excerpt,history:[]},signal),
        ()=>{},false,"conversation");
      const {serviceTurn:turn,response,via}=await (mode==="handoff"&&i===0?engine.withPreparingBase(ask,live):ask());
      assert.ok(!via&&turn.scene==="ask"&&turn.outcome==="unknown"&&response.trim());
      assert.ok(!/<\/?(?:think|analysis)>/i.test(response),"内部标记不得进入答复");
      assert.equal(workers,1,"本机模型未加载或被重新启动");
      // Renderer delivery remains atomic. A token or an unfinished sentence
      // never qualifies as an independent answer. Keep misses in the sample.
      const row={i,kind:keys?"exact":"manual",match:keys?.includes(response.trim().toLowerCase()),
        firstQualifiedMs:turn.elapsedMs,completeMs:turn.elapsedMs,firstMs:turn.firstMs,finishMs:turn.finishMs,
        withinFirst:turn.withinFirst,withinFinish:turn.withinFinish,workers,
        ...(i===0?{startToFirstReplyMs:elapsed()}:{}),...(flags.includes("--show")?{response}:{})};
      data.push(row);
      print(row);
    }
    const {running,prefill,decode,attention}=await engine.dispatch({op:"runtime"});
    assert.ok(running);
    const times=data.map(d=>d.completeMs).sort((a,b)=>a-b);
    const summary={mode,workers,prefill,decode,attention,count:data.length,withinFirst:data.filter(d=>d.withinFirst).length,
      withinFinish:data.filter(d=>d.withinFinish).length,exact:data.filter(d=>d.match===true).length,
      exactCount:exact.length,manualCount:open.length,p50:times[Math.ceil(times.length/2)-1],max:times.at(-1)};
    print(summary);
    if(flags.includes("--require-decode"))assert.ok(prefill&&decode);
    if(flags.includes("--require-attention"))assert.ok(prefill&&decode&&attention);
    if(flags.includes("--require-exact"))assert.equal(summary.exact,exact.length);
    if(flags.includes("--require-deadlines"))assert.ok(data.every(d=>d.withinFirst&&d.withinFinish));
  }finally{service.reset();engine.close()}
}
main().catch(e=>{console.error("Conversation check failed",e.message);process.exitCode=1});
