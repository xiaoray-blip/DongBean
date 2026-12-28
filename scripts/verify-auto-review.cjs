"use strict";
// Offline end-to-end experiment. Only the synthetic data below enters a fresh
// local profile. This command never reads an existing personal vault.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const hash=b=>createHash("sha256").update(b).digest("hex");
const start=performance.now();
const log=(event,data={})=>console.log(JSON.stringify({event,ms:Math.round(performance.now()-start),...data}));
let phase="opt-in";
async function verify(){
  const usage=process.argv[3]==="--from-usage";
  const confirm=process.argv[3]==="--confirm-activation";
  assert.deepEqual(process.argv.slice(2),["--local-synthetic",...(usage?["--from-usage"]:confirm?["--confirm-activation"]:[])]);
  const {DONGBEAN_PYTHON:py,DONGBEAN_MODEL:model}=process.env;
  assert.ok([py,model].every(p=>p&&path.isAbsolute(p)&&!/^[/\\]{2}/.test(p)));
  assert.ok(fs.statSync(py).isFile()&&fs.readdirSync(model).some(n=>n.endsWith(".safetensors")));
  const tmp=fs.realpathSync.native(os.tmpdir());
  const home=fs.mkdtempSync(path.join(tmp,"db-review-"));
  const dir=name=>{const d=path.join(home,name);fs.mkdirSync(d);return d};
  let host;
  try{
    for(const k of Object.keys(process.env))if(/^(DONGBEAN_|VITE_|BROWSE_|PLAYMATE_|OPENAI_COMPAT_|HF_TOKEN|HUGGING_FACE_HUB_TOKEN|PYTHONHOME|PYTHONPATH)/i.test(k))delete process.env[k];
    Object.assign(process.env,{DONGBEAN_PYTHON:py,DONGBEAN_MODEL:model,HOME:home,USERPROFILE:home,
      LOCALAPPDATA:dir("local"),APPDATA:dir("app"),HF_HOME:dir("hf"),TORCH_HOME:dir("torch"),CUDA_CACHE_PATH:dir("cuda"),
      HF_HUB_OFFLINE:"1",TRANSFORMERS_OFFLINE:"1",WANDB_DISABLED:"true",HF_HUB_DISABLE_TELEMETRY:"1",
      PYTHONDONTWRITEBYTECODE:"1",PYTHONUTF8:"1"});
    phase="compile";
    const engine=dir("engine");
    await require("./compile-engine.cjs").compile(engine);
    const {openEngine}=require(path.join(engine,"engine.cjs"));
    const adapterDir=dir("weights"),vault={directory:dir("vault"),password:randomUUID()};
    let now=new Date(2026,2,16,10).valueOf();
    const open=scheduler=>{
      host?.close();
      host=openEngine({adapterDir,vault,scheduler,autoTrain:true,pollMs:1250,
        ...(usage?{clock:()=>now,approveDesktop:async kind=>kind==="feedbackConsent"||kind==="learningPolicy"||kind==="rollbackTraining"}:{})});
    };
    const run=(op,params)=>host.dispatch({op,...params});
    const approve=async(op,params)=>{
      const p=await run(op,params);
      assert.equal(p.kind,op);assert.ok(p.token);
      return run("confirm",{token:p.token});
    };
    phase="collect";
    open(false);
    await approve("settings",{learn:true,needs:true,level:3});
    // The same conversion family as the version-4 benchmark. The caller
    // supplies only corrections. No role, anchors, exam or answers for grading
    // are sent to learningPolicy. The host allocates all folds itself.
    const rows=[11,45,83,123,219,269,342,411,523,686,719,842,74,382,51,114].map(n=>({
      question:"实验耗时为 0."+String(n).padStart(3,"0")+" 秒，换算成毫秒，按记录格式回答。",
      answer:"实验记录为 "+n+" 毫秒。"}));
    await approve("learningPolicy",{enabled:true,autoSplit:true,activate:!confirm,autoRollback:!confirm});
    if(usage){
      // These are controlled, local interactions with a new throwaway account.
      // No correction, stored answer, manual holdout, or user profile is read.
      const feedback=includePreferences=>host.feedbackCenter({action:"configure",enabled:true,habits:true,includePreferences});
      await feedback(false);
      const next=(s,op,args)=>run(op,{sessionId:s.sessionId,turn:s.turn,...args});
      for(let day=0;day<2;day++){
        for(const text of ["工作日上午九点阅读资料，然后写代码","工作日下午两点看视频，然后做笔记",
            "工作日晚上八点查资料，然后做表格","周末上午十点先做笔记，然后写代码"]){
          const s=await next(await run("needStart"),"needAnswer",{text});
          const plan=await next(await next(s,"needDraft"),"needApply");
          await run("confirm",{token:plan.token});
        }
        now+=86400000;
      }
      assert.equal((await run("growth")).partition.eligible,0);
      assert.equal((await run("tick")).idle,true);
      await feedback(true);
    }else{
      await approve("correction",{samples:rows.slice(0,9)});
      assert.equal((await run("tick")).idle,true);
      assert.equal((await run("growth")).policy.remaining,1);
      await approve("correction",{samples:rows.slice(9)});
    }
    const before=await run("growth");
    if(usage){
      assert.ok(before.partition.ready&&before.examples.every(e=>e.preference));
    }else assert.deepEqual(before.partition,{ready:true,eligible:16,training:12,anchors:2,blind:2,limit:12});
    assert.equal(before.checks,0);log("allocated",{source:usage?"usage":"correction",...before.partition});
    phase="scheduled";
    open(true);
    let state;
    while(performance.now()-start<660000){
      await wait(1200);
      state=await run("growth");
      if(!state.background&&(!state.policy?.enabled||state.runs?.length))break;
    }
    if(confirm){
      phase="manual-review";
      const pending=state.runs[0];
      assert.ok(pending.pendingReview&&!pending.approved&&!pending.activated);
      assert.equal((await run("versions")).selected,"");
      await assert.rejects(approve("selectModel",{id:pending.id}));
      assert.equal((await run("versions")).selected,"");
      open(false);
      log("awaiting",{selected:"base"});
      assert.ok((await approve("activateTraining",{id:pending.id})).activated);
      state=await run("growth");
    }
    const round=state?.runs?.[0];
    assert.ok(round?.automatic&&round.partition);
    const report=JSON.parse(fs.readFileSync(path.join(adapterDir,round.id,"report.json"),"utf8"));
    assert.equal(report.adapterSha256,hash(fs.readFileSync(path.join(adapterDir,round.id,"adapter_model.safetensors"))));
    const key=text=>hash(round.id+"\0"+text.normalize("NFKC").toLowerCase().replace(/[\s\p{C}\p{P}]/gu,""));
    const known=new Set([...report.trainKeys,...report.reviewKeys]);
    assert.equal(known.size,before.partition.training+before.partition.anchors);
    if(!usage){
      assert.ok(rows.slice(0,14).every(r=>known.has(key(r.question))));
      assert.ok(rows.slice(14).every(r=>!known.has(key(r.question))&&![...report.answerKeys,...report.reviewAnswerKeys].includes(key(r.answer))));
    }
    assert.equal(report.checks.frozen,true);
    log("measured",{updated:report.trained,held:report.metrics.heldout.count,checks:report.checks,
      active:round.activated,base:round.progress?.base.correct,candidate:round.progress?.candidate.correct,
      total:round.progress?.total,probes:round.probes,device:report.device});
    if(!round.activated){
      assert.equal((await run("versions")).selected,"");
      if(usage){
        // A regression or flat score is a valid observed outcome. Do not
        // weaken acceptance to force a particular model to win.
        assert.ok(!round.qualified||round.strict&&round.progress&&!round.progress.pass);
        assert.ok(!state.policy.enabled&&!state.policy.guard?.active);
        log("retained",{selected:"base",reason:round.qualified?"blind":"qualification"});
        return;
      }
    }
    assert.ok(round.activated&&round.strict&&round.progress?.pass&&round.probes===3);
    assert.equal((await run("versions")).selected,round.id);
    if(!confirm)assert.ok(state.policy.guard.active);
    const left=before.available-known.size-before.partition.blind;
    assert.equal(state.available,left);
    const acceptance=fs.readFileSync(path.join(adapterDir,round.id,"acceptance.json"),"utf8");
    assert.equal(JSON.parse(acceptance).blindKeys.length,before.partition.blind*2);
    assert.ok(rows.every(r=>!acceptance.includes(r.answer)&&!acceptance.includes(r.question)));
    if(!usage&&!confirm){
      phase="lineage";
      await approve("eraseExamples");
      open(false);
      const fresh=rows.slice(0,8).map(r=>({question:"其它格式"+r.question,answer:"其它格式"+r.answer}));
      await approve("correction",{samples:fresh.concat(rows.slice(-2))});
      const filtered=(await run("growth")).partition;
      assert.equal(filtered.eligible,8);
      assert.equal(filtered.ready,false);
      log("excluded",{previous:2,eligible:filtered.eligible});
      await approve("eraseExamples");
    }
    phase="restore";
    await approve("rollbackTraining");
    open(false);
    assert.equal((await run("versions")).selected,"");
    assert.equal((await run("growth")).available,left);
    log("restored",{selected:"base"});
  }finally{
    host?.close();
    assert.equal(fs.realpathSync.native(home),home);
    assert.equal(path.dirname(home),tmp);
    assert.match(path.basename(home),/^db-review-[\w-]{6}$/);
    fs.rmSync(home,{recursive:true,maxRetries:6,retryDelay:180});
  }
}
verify().catch(()=>{log("failed",{phase});process.exitCode=1});
