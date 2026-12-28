"use strict";
// Run manually with the offline Python runtime and a local model.
// Fixed synthetic data only. No user vault, network or raw model output.
const {strict:assert}=require("node:assert");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const directory=path.resolve(process.argv[2]||"release/engine");
const {openEngine}=require(path.join(directory,"engine.cjs"));
const {createServiceAgent}=require(path.join(directory,"serviceAgent.cjs"));
const {privateText}=require(path.join(directory,"feedbackCenter.cjs"));

async function main(){
  assert.ok(process.env.DONGBEAN_PYTHON&&process.env.DONGBEAN_MODEL,
    "请设置 DONGBEAN_PYTHON 与 DONGBEAN_MODEL。");
  const temp=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(temp,"dongbean-local-proof-"));
  let engine,approvals=0,calls=0;
  const service=createServiceAgent(),goal="按行拆分";
  try{
    engine=openEngine({vault:{directory:root,password:randomUUID()},adapterDir:root,
      approveDesktop:async(kind,notice)=>{
        assert.equal(kind,"platformPlan");assert.ok(notice.notice.includes(goal));
        approvals++;return true;
      }});
    const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:privateText,
      read:op=>engine.dispatch({op}),feedback:req=>engine.feedbackCenter(req),
      platform:{...engine.platform,async propose(...args){calls++;return engine.platform.propose(...args)}}};
    const send=(taskId,event,args={})=>service.handle({action:"platform",event,taskId,...args},host);
    const times=[];
    const ask=async(text='只写一个数字，二加三等于几？',key='5')=>{
      const answer=await service.answer(()=>engine.dispatch({op:"ask",text}),
        ()=>{},false);
      assert.ok(answer.response.trim()&&!answer.via);
      assert.equal(answer.serviceTurn.scene,"ask");
      assert.equal(answer.serviceTurn.outcome,"unknown");
      const correct=answer.response.trim()===key;
      times.push({...answer.serviceTurn,correct});
      console.log(JSON.stringify({...answer.serviceTurn,correct}));
      if(process.argv.includes("--require-correct"))assert.ok(correct,"本机短答未通过精确对照。");
    };
    async function work(tag,allow){
      const taskId=randomUUID(),before=calls,prior=approvals;
      const draft=await send(taskId,"design",{goal,allowLocalModel:allow});
      assert.equal(calls-before,Number(allow));
      assert.equal(approvals-prior,Number(allow));
      const {selection,design}=draft;
      assert.ok(["model","rules"].includes(selection.source));
      if(!allow)assert.equal(selection.source,"rules");
      assert.deepEqual(design.steps.map(s=>s.op),["local.split"]);
      const inputs={[design.fields[0].id]:"sample A\nsample B\nsample A"};
      const run=()=>send(taskId,"run",{inputs,version:design.version});
      const first=await run(),second=await run();
      assert.equal(first.verified,true);
      assert.equal(first.outputs[design.steps[0].id],Object.values(inputs)[0]);
      assert.equal(second.verified,true);
      assert.deepEqual(second.outputs,first.outputs);
      assert.equal(second.cycle.reused,1);
      assert.equal((await send(taskId,"satisfied",{version:design.version,runId:second.cycle.runId})).cycle.outcome,"met");
      await send(taskId,"leave");
      console.log(JSON.stringify({scene:tag,choice:selection.source,reason:selection.reason,eligible:selection.eligible,
        firstMs:selection.firstMs,finishMs:selection.finishMs,designMs:selection.elapsedMs,
        executionMs:first.cycle.elapsedMs,reused:second.cycle.reused}));
      return selection;
    }
    await work("rules",false);
    const idle=process.argv.includes("--idle-preparation");
    let started=performance.now();
    if(idle){
      let confirmations=0;
      const snapshot=await service.answer(signal=>engine.interactive({op:"ask",text:"计算 (114+43)*7"},signal),()=>{},false);
      assert.equal(snapshot.via,"calculation");assert.equal(snapshot.response,"1099");
      assert.equal((await engine.dispatch({op:"runtime"})).running,false);
      assert.equal(snapshot.serviceTurn.withinFirst,true);
      console.log(JSON.stringify({scene:"coldCalculation",elapsedMs:snapshot.serviceTurn.elapsedMs,verified:true}));
      host.base={available:()=>true,confirm:async signal=>{signal.throwIfAborted();confirmations++;return true},
        prepare:signal=>engine.prepareBase(signal),ready:()=>engine.baseReady()};
      const warmup=event=>service.handle({action:"prepareBase",event},host);
      started=performance.now();
      assert.equal((await warmup("queue")).accepted,true);
      for(;;){
        const {state}=await warmup("status");
        if(state==="ready")break;
        assert.ok(["queued","preparing"].includes(state)&&performance.now()-started<30000,"P3 预热未完成");
        await delay(100);
      }
      assert.equal(confirmations,1);
      assert.equal(service.canStartBackground(),true);
      console.log(JSON.stringify({scene:"idlePreparation",confirmed:confirmations}));
    }else{
      const cold=await work("cold",true);
      assert.equal(cold.reason,"preparing");
      started=performance.now();
    }
    while(true){
      const state=await engine.dispatch({op:"runtime"});
      assert.ok(state.running&&performance.now()-started<120000,"本机基座没有在预热窗口内就绪");
      if(state.model&&state.device){
        console.log(JSON.stringify({scene:"prefill",qualified:state.prefill===true,decode:state.decode===true}));
        if(process.argv.includes("--require-prefill"))assert.equal(state.prefill,true);
        if(process.argv.includes("--require-decode"))assert.equal(state.decode,true,"真实进程没有启用经过验证的解码路径。");
        break;
      }
      await delay(100);
    }
    console.log(JSON.stringify({scene:"baseReady",loadMs:Math.round(performance.now()-started)}));
    // Repeat the same public set to measure warm variability. Keep the
    // initial answer and slow calls in the sample. Never cache the answers.
    if(process.argv.includes("--distinct")){
      // 17 is coprime to 36. Permute all ordered positive sums up to nine.
      const digits="零一二三四五六七八九",tasks=[];
      for(let a=1;a<9;a++)for(let b=1;b<=9-a;b++)tasks.push([digits[a]+"加"+digits[b],String(a+b)]);
      assert.equal(new Set(tasks.map(([expr])=>expr)).size,36);
      for(let i=0;i<tasks.length;i++){
        const [expr,key]=tasks[(i*17+5)%tasks.length];
        await ask("只写一个数字，"+expr+"等于几？",key);
      }
    }else{
      const repeated=process.argv.includes("--repeat");
      for(let i=0;i<(repeated?5:1);i++){
        await ask();
        if(repeated||process.argv.includes("--batch")){
          await ask("只写一个数字，九减五等于几？","4");
          await ask("只写一个数字，三加五等于几？","8");
          await ask("只写一个数字，七加二等于几？","9");
          await ask("只写一个数字，二乘三等于几？","6");
        }
      }
    }
    const sorted=times.map(t=>t.elapsedMs).sort((a,b)=>a-b);
    const count=key=>times.filter(t=>t[key]).length;
    const percentile=p=>sorted[Math.ceil(p*sorted.length)-1];
    console.log(JSON.stringify({scene:"summary",samples:sorted.length,correct:count("correct"),
      first:count("withinFirst"),finish:count("withinFinish"),p50:percentile(.5),p95:percentile(.95),max:sorted.at(-1)}));
    if(process.argv.includes("--require-deadlines")){
      assert.equal(count("correct"),times.length,"存在未通过精确对照的答复。");
      assert.equal(count("withinFirst"),times.length,"存在超过首次预算的短答。");
      assert.equal(count("withinFinish"),times.length,"存在超过完成预算的短答。");
      assert.ok(times.every(t=>t.firstMs<=330&&t.finishMs<=1080),"短答预算被放宽。");
    }
    const warm=await work("warm",true);
    if(process.argv.includes("--require-agreement"))assert.equal(warm.reason,"agreed");
    console.log("PASS local service, consent, verified output, same-revision reuse and feedback");
  }finally{
    service.reset();engine?.close();
    assert.equal(fs.realpathSync.native(root),root);
    assert.equal(path.dirname(root),temp);
    assert.match(path.basename(root),/^dongbean-local-proof-[\w-]{6}$/);
    fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:180});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1});
