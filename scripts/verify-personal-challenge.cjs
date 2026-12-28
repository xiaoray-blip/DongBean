"use strict";
// Explicit local opt-in only. Every invocation creates a new synthetic profile.
// No pre-existing adapter, tracking token, account, task or cloud endpoint.
const assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs");
const {EventEmitter}=require("node:events"),{randomUUID,createHash}=require("node:crypto");
const {pathToFileURL}=require("node:url");
const {performance}=require("node:perf_hooks");
const os=require("node:os");
const root=path.resolve(__dirname,"..");
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const start=performance.now();
const log=(step,data={})=>console.log(JSON.stringify({step,elapsed:Math.round(performance.now()-start),...data}));
let phase="preflight";
let cleanup;
async function main(){
  const [, , opt, cohort="twelve",...extra]=process.argv;
  assert.ok(opt==="--local-synthetic"&&["six","eight","twelve"].includes(cohort)&&!extra.length);
  assert.ok(!process.env.DONGBEAN_ADAPTER&&!process.env.DONGBEAN_CPU);
  const model=process.env.DONGBEAN_MODEL,py=process.env.DONGBEAN_PYTHON;
  assert.ok([model,py].every(p=>path.isAbsolute(p)&&!/^[/\\]{2}/.test(p)));
  assert.ok(fs.readdirSync(model).some(x=>/^model.*\.safetensors$/.test(x)&&fs.statSync(path.join(model,x)).size>1e9)&&fs.statSync(py).isFile());
  const tmp=fs.realpathSync.native(os.tmpdir());
  assert.ok(path.isAbsolute(tmp)&&!/^[/\\]{2}/.test(tmp));
  const profile=fs.mkdtempSync(path.join(tmp,"lora-live-"));
  cleanup=()=>{
    const real=fs.realpathSync.native(profile);
    assert.equal(real,profile);
    assert.equal(path.dirname(real),tmp);
    assert.match(path.basename(real),/^lora-live-[\w-]{6}$/);
    assert.ok(!fs.lstatSync(real).isSymbolicLink());
    fs.rmSync(real,{recursive:true,maxRetries:8,retryDelay:150});
  };
  assert.equal(path.dirname(fs.realpathSync.native(profile)),tmp);
  const dir=name=>{const p=path.join(profile,name);fs.mkdirSync(p,{recursive:true});return p};
  const appData=dir("appData"),adapterDir=dir("weights"),electron=dir("electron");
  const runtime=dir("release/engine");
  const active=path.join(adapterDir,"active.txt");
  const childEnv=process.env;
  for(const key of Object.keys(childEnv))if(/^(VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_|PLAYMATE_|HF_TOKEN|HUGGING_FACE_HUB_TOKEN|PYTHONPATH|PYTHONHOME)/i.test(key))delete childEnv[key];
  Object.assign(childEnv,{DONGBEAN_PYTHON:py,DONGBEAN_MODEL:model,USERPROFILE:profile,HOME:profile,
    LOCALAPPDATA:dir("local"),APPDATA:appData,HF_HOME:dir("hf"),TORCH_HOME:dir("torch"),CUDA_CACHE_PATH:dir("cuda"),
    HF_HUB_OFFLINE:"1",TRANSFORMERS_OFFLINE:"1",WANDB_DISABLED:"true",HF_HUB_DISABLE_TELEMETRY:"1",
    PYTHONDONTWRITEBYTECODE:"1",PYTHONUTF8:"1"});
  for(const file of fs.readdirSync(path.join(root,"electron"),{withFileTypes:true})){
    if(file.isFile()&&/^[\w-]+\.cjs$/.test(file.name))fs.copyFileSync(path.join(root,"electron",file.name),path.join(electron,file.name));
  }
  await require(path.join(root,"scripts/compile-engine.cjs")).compile(runtime);
  for(const f of ["worker.py","tune.py","engine.py"]){
    assert.deepEqual(fs.readFileSync(path.join(runtime,"companion",f)),fs.readFileSync(path.join(root,"tools","companion",f)));
  }
  assert.deepEqual(fs.readdirSync(adapterDir),[]);
  const app={isPackaged:false,getPath:key=>{assert.equal(key,"userData");return appData}};
  const secrets=new Map(),safeStorage={isEncryptionAvailable:()=>true,
    encryptString(secret){const k=randomUUID();secrets.set(k,secret);return Buffer.from(k)},
    decryptString(blob){return secrets.get(blob.toString())}};
  const url=pathToFileURL(path.join(profile,"index.html")).href;
  const sender=Object.assign(new EventEmitter(),{mainFrame:{url},isDestroyed:()=>false,getURL:()=>url});
  const win={isVisible:()=>true,isFocused:()=>true,isMinimized:()=>false,isDestroyed:()=>false,webContents:sender};
  let handle,decision=1;
  const ipcMain={handle:(key,callback)=>{assert.equal(key,"dongbean:engine");handle=callback}};
  const prompts=[];
  const dialog={
    async showOpenDialog(w,opts){assert.equal(w,win);assert.match(opts.title,/LoRA/);return {canceled:false,filePaths:[adapterDir]}},
    async showMessageBox(w,opts){
      assert.equal(w,win);assert.equal(opts.defaultId,0);assert.equal(opts.cancelId,0);assert.equal(opts.type,"question");
      const label=opts.message;
      const allowed=["允许在本机使用这些能力吗？","保存已核对样例","训练一份候选权重","复验并启用个人模型",
        "比较基座与个人模型的公开任务","停用自动训练并回退权重","本机独立实答对比"];
      assert.ok(allowed.includes(label.split(" · ")[0]));
      if(label==="比较基座与个人模型的公开任务")assert.ok(opts.detail.includes("不使用个人任务"));
      prompts.push({label,decision});
      return {response:decision};
    }};

  const {installCompanion}=require(path.join(electron,"companion.cjs"));
  const host=installCompanion({app,ipcMain,safeStorage,dialog,routeModel:null});
  host.bind(win,url);
  const event={sender,senderFrame:sender.mainFrame};
  const run=async(op,args={})=>{
    const data=await handle(event,{op,...args},"notice-v1");
    if(data?.dongBeanRefusal)throw Error(data.message);
    return data
  };
  const commit=async(op,args={})=>{
    const proposal=await run(op,args);
    assert.equal(proposal.kind,op);assert.ok(proposal.token);
    return run("confirm",{token:proposal.token});
  };
  // Distinct synthetic numerical examples. The published benchmark uses
  // different numbers. The split is fixed before training and never adjusted.
  const training={
    six:{train:[47,82,135,226,374,458],anchors:[26,69]},
    eight:{train:[23,56,89,167,239,321,435,574],anchors:[64,245]},
    twelve:{train:[11,45,83,123,219,269,342,411,523,686,719,842],anchors:[74,382]}
  };
  const groups={...training[cohort],
    exam:[51,114,293,618],recheck:[34,187,352,573]};
  const all=Object.values(groups).flat();
  assert.equal(new Set(all).size,all.length);
  const rows=inputs=>inputs.map(n=>({
    question:"实验耗时为 0."+String(n).padStart(3,"0")+" 秒，换算成毫秒，按记录格式回答。",
    answer:"实验记录为 "+n+" 毫秒。"}));
  const trial=async(op,args,label)=>{
    phase=label||op;
    log(phase+"-start");
    const t=performance.now(),value=await commit(op,args);
    log(phase+"-end",{ms:Math.round(performance.now()-t)});
    return value;
  };
  let selected=false;
  try{
    log("fixture",{cohort,groups});
    phase="session";
    assert.ok((await commit("enableContinuity")).enabled);
    const grant=await run("grantSession",{training:true});
    assert.ok(grant.training&&!grant.autoTrain&&!grant.useLearned);
    await assert.rejects(run("selectModel",{id:""}));
    await assert.rejects(run("train"));
    assert.equal((await run("answerPatterns")).length,0);
    assert.equal((await run("versions")).selected,"");
    for(const holdout of [true,false]){
      const samples=rows(holdout?groups.anchors:groups.train);
      assert.equal((await commit("correction",{samples,holdout})).accepted,samples.length);
    }
    const round=await trial("trainNext");
    const id=round.id;
    assert.match(id,/^[a-f0-9-]{36}$/i);
    const record=JSON.parse(fs.readFileSync(path.join(adapterDir,id,"report.json"),"utf8"));
    log("candidate",{approved:!!round.approved,activated:!!round.activated,checks:record.checks,metrics:record.metrics,
      train:record.trainKeys.length,review:record.reviewKeys.length,peakMiB:record.peakMiB,device:record.device,epochs:record.epochs});
    assert.ok(!round.activated&&!fs.existsSync(active));
    assert.equal(record.parent,"");
    assert.match(record.device,/NVIDIA/i);
    assert.equal(record.adapterSha256,hash(fs.readFileSync(path.join(adapterDir,id,"adapter_model.safetensors"))));
    if(!round.approved||!record.approved){
      assert.ok(!fs.existsSync(active));
      assert.equal((await run("versions")).selected,"");
      throw Error("训练未通过原有质量门槛，保留基础模型。");
    }
    const args={id,exam:rows(groups.exam)};
    phase="decline";
    decision=0;
    await assert.rejects(commit("activateTraining",args),/取消/);
    assert.ok(!fs.existsSync(active));
    decision=1;
    const change=await trial("activateTraining",args);
    const info=r=>({base:r.base.correct,parent:r.parent.correct,personal:r.candidate.correct,
      total:r.total,pass:r.pass,lost:r.vsBase.lost,consistent:r.trend.consistent});
    log("activation",{activated:change.activated,...info(change.report)});
    selected=change.activated;
    assert.ok(selected&&change.selected===id&&change.report.pass);
    assert.equal(fs.readFileSync(active,"utf8"),id);
    const growth=await run("growth");
    assert.ok(!growth.policy&&growth.runs[0].probes===3&&growth.runs[0].activated);
    const audit=await trial("progressCheck",{id,exam:rows(groups.recheck)});
    log("independent",info(audit));
    const challenged=await run("growth");
    phase="challenge-refused";
    decision=0;
    await assert.rejects(commit("challengeTraining",{id,kind:"create"}),/取消/);
    decision=1;
    for(const kind of ["create","study","compare"]){
      const r=await trial("challengeTraining",{id,kind},"challenge-"+kind);
      log("observation",{kind,base:r.base,personal:r.personal,changed:r.changed});
      assert.equal(r.changed,false);
      assert.ok(r.id===id&&r.base.total===2&&r.personal.total===2);
      assert.ok([r.base,r.personal].every(x=>x.calls>=1&&x.calls<=2));
      assert.equal(fs.readFileSync(active,"utf8"),id);
    }
    assert.deepEqual(await run("growth"),challenged);
    phase="rollback-refused";
    decision=0;
    await assert.rejects(commit("rollbackTraining"),/取消/);
    assert.equal(fs.readFileSync(active,"utf8"),id);
    decision=1;
    const reverted=await trial("rollbackTraining");
    assert.equal(reverted.selected,"");
    selected=false;
    assert.ok(!fs.existsSync(active));
    const final=await run("versions");
    assert.equal(final.selected,"");assert.ok(final.versions.some(x=>x.id===id&&x.approved));
    assert.equal((await run("answerPatterns")).length,0);
    log("restored",{selected:"base",retained:final.versions.length,prompts:prompts.length,
      declined:prompts.filter(x=>!x.decision).length});
    assert.ok(audit.pass&&audit.candidate.correct===audit.total);
  }finally{
    if(selected&&fs.existsSync(active)){
      decision=1;
      try{log("restore-after-interruption",{restored:(await commit("rollbackTraining")).selected===""})}
      catch{log("restore-failed")}
    }
    host.close();
  }
}
main().finally(()=>cleanup?.()).then(()=>log("PASS")).catch(error=>{
  const note=/^[\p{Script=Han}。、，！“”\s]+$/u.test(error.message)?error.message:"";
  log("FAIL",{phase,note,code:error.code,lines:error.stack?.match(/(?:real-lora|verify-personal)[\w-]*\.cjs:\d+/g)});
  process.exitCode=1;
});
