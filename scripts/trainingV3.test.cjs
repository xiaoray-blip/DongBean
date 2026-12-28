"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID,createHash}=require("node:crypto");
const {EventEmitter}=require("node:events");
const {PassThrough}=require("node:stream");
const source=fs.readFileSync(require.resolve("../electron/labTraining.cjs"),"utf8");
const digest=b=>createHash("sha256").update(b).digest("hex");
const questions=Array.from({length:6},(_,i)=>({question:"问题"+i,answer:"答复"+i}));
const anchors=[{question:"独立题一",answer:"验收一"},{question:"独立题二",answer:"验收二"}];

// Exercise actual disk state and mocked child-process responses. Python tests
// separately exercise real PEFT weights and the production admission logic.
function fixture(t){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),"dongbean-train-test-"));
  const calls=[],prefs={failVerify:false,wait:false,regress:false};
  function artifact(id,parent="",parentSha256="",generation=1,good=true){
    const dir=path.join(folder,id);
    fs.mkdirSync(dir);
    const weights=Buffer.from("weights-"+id),cfg=JSON.stringify({peft_type:"LORA",task_type:"CAUSAL_LM",
      r:4,lora_alpha:8,target_modules:["q_proj","v_proj"]});
    fs.writeFileSync(path.join(dir,"adapter_model.safetensors"),weights);
    fs.writeFileSync(path.join(dir,"adapter_config.json"),cfg);
    const report={format:3,id,parent,parentSha256,generation,base:digest("base"),ok:true,approved:good,
      configSha256:digest(cfg),adapterSha256:digest(weights),trainKeys:questions.slice(0,4).map(v=>digest(v.question)),
      checks:{general:true,heldout:true,frozen:true,baseGeneral:true,anchors:good},metrics:{anchors:{count:2}},
      summary:good?"通过":"旧任务回归未通过"};
    fs.writeFileSync(path.join(dir,"report.json"),JSON.stringify(report));
    return report;
  }
  function spawn(py,args,options){
    assert.equal(options.shell,false);assert.equal(options.env.DONGBEAN_ADAPTER,undefined);
    assert.equal(args[2],path.join(folder,"tune.py"));
    const dir=args.at(-1),id=path.basename(dir);
    assert.equal(path.dirname(dir),folder);
    const proc=new EventEmitter();
    proc.stdin=new PassThrough();proc.stdout=new PassThrough();
    proc.kill=()=>{proc.killed=true;queueMicrotask(()=>proc.emit("close",1));return true};
    let raw="";
    proc.stdin.on("data",part=>{raw+=part.toString()});
    proc.stdin.on("end",()=>{
      if(proc.killed||prefs.wait)return;
      if(args[3]==="--verify"){
        const digestOfReport=digest(fs.readFileSync(path.join(dir,"report.json")));
        proc.stdout.write(JSON.stringify({ok:true,approved:!prefs.failVerify,id,digest:digestOfReport}));
      }else{
        const payload=JSON.parse(raw);calls.push(payload);
        const previous=payload.parent?JSON.parse(fs.readFileSync(path.join(folder,payload.parent,"report.json"))):null;
        const generation=previous?previous.generation+1:1;
        proc.stdout.write(JSON.stringify(artifact(id,payload.parent,payload.parentSha256,generation,!prefs.regress)));
      }
      proc.emit("close",0);
    });
    return proc;
  }
  const mod={exports:{}};
  new Function("module","require",source)(mod,n=>n==="node:child_process"?{spawn}:require(n));
  const engine=mod.exports.training({folder,root:folder,py:"test",env:{DONGBEAN_ADAPTER:"untrusted"}});
  t.after(()=>{engine.clear();fs.rmdirSync(folder)});
  return {folder,calls,prefs,artifact,engine};
}
test("获准启用后才从父版继续，落盘链路可回退且父版本不能误删",async t=>{
  const {folder,calls,engine}=fixture(t);
  const first=await engine.train(questions);
  assert.equal(first.selected,"");
  assert.equal(calls[0].parent,"");
  const id=first.candidate;
  await engine.select(id);
  const next=await engine.train(questions,anchors);
  const parentDigest=digest(fs.readFileSync(path.join(folder,id,"report.json")));
  assert.deepEqual(calls[1],{samples:questions,anchors,parent:id,parentSha256:parentDigest});
  assert.equal(next.selected,id);
  const child=next.versions.find(v=>v.id===next.candidate);
  assert.equal(child.generation,2);
  assert.equal(child.parent,id);
  assert.equal(child.metrics.anchors.count,2);
  assert.throws(()=>engine.discard(id));
  await engine.select(child.id);
  assert.equal(engine.adapter(),path.join(folder,child.id));
  await engine.select(id);
  assert.equal(engine.adapter(),path.join(folder,id));
  await engine.select("");
  assert.equal(engine.adapter(),"");
});
test("回归失败、预检不匹配或祖先内容变化均不切换",async t=>{
  const {folder,prefs,engine}=fixture(t);
  const {candidate:a}=await engine.train(questions);
  await engine.select(a);
  prefs.regress=true;
  const {candidate:bad}=await engine.train(questions,anchors);
  await assert.rejects(engine.select(bad));
  prefs.regress=false;
  const {candidate:b}=await engine.train(questions,anchors);
  prefs.failVerify=true;
  await assert.rejects(engine.select(b));
  assert.equal(engine.status().selected,a);
  prefs.failVerify=false;
  await engine.select(b);
  fs.appendFileSync(path.join(folder,a,"report.json")," ");
  assert.equal(engine.status().invalidSelection,true);
  assert.throws(()=>engine.adapter());
  await assert.rejects(engine.train(questions));
  await engine.select("");
  assert.equal(engine.status().invalidSelection,false);
});
test("越界、损坏文件、伪造父版本和单道回归题均拒绝",async t=>{
  const {folder,calls,artifact,engine}=fixture(t);
  await assert.rejects(engine.select("../foo"));
  await assert.rejects(engine.train(questions,anchors.slice(0,1)));
  assert.equal(calls.length,0);
  const invalid=randomUUID(),damaged=randomUUID();
  artifact(invalid,"../unsafe",digest("anything"),2);
  artifact(damaged);
  fs.appendFileSync(path.join(folder,damaged,"adapter_model.safetensors"),"x");
  assert(engine.status().versions.every(v=>!v.approved));
  await assert.rejects(engine.select(invalid));
  await assert.rejects(engine.select(damaged));
});
test("停止训练不会更换当前版本，下一轮仍能继续",async t=>{
  const {engine,prefs}=fixture(t);
  const {candidate}=await engine.train(questions);
  await engine.select(candidate);
  prefs.wait=true;
  const job=engine.train(questions,anchors);
  assert(engine.busy());engine.stop();
  await assert.rejects(job);
  assert.equal(engine.status().selected,candidate);
  assert.equal(engine.status().versions.length,1);
  prefs.wait=false;
  const next=await engine.train(questions,anchors);
  assert.equal(next.versions.length,2);
});
