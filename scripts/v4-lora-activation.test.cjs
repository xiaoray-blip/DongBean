"use strict";
// Real encrypted local vault, scheduler, trainer catalog, subprocess protocol,
// scoring, activation, version checks and rollback. The isolated numerical
// child uses synthetic data only. No GPU, user profile or actual checkpoint.
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {compile}=require("./compile-engine.cjs");
const tmp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(tmp,"v4-activation-")),runtime=path.join(root,"engine");
const previous=process.env.DONGBEAN_PYTHON;
const python=String.raw` import hashlib,json,os,sys,time
from pathlib import Path
assert os.environ["HF_HUB_OFFLINE"]=="1"
model=Path(os.environ["DONGBEAN_MODEL"])
def digest(blob):
    return hashlib.sha256(blob).hexdigest()
def text(v):
    return json.dumps(v,separators=(',',':')).encode()
version=Path(sys.argv[-1])
key=version.name
body=json.loads(sys.stdin.read() or "{}")
mode=(model/"mode").read_text() if (model/"mode").exists() else ""
if len(sys.argv)==2:
    assert len(body['samples'])>=6 and len(body['anchors'])>=2
    version.mkdir()
    weights=key.encode()
    config=text(dict(peft_type="LORA",task_type="CAUSAL_LM",r=4,lora_alpha=8,target_modules=["q_proj","v_proj"]))
    parent=body["parent"]
    keys=[digest(s["question"].encode()) for s in body["samples"][:4]]
    report=dict(ok=True,id=key,format=3,parent=parent,parentSha256=body["parentSha256"],base=digest(b"base"),
      generation=1 if not parent else 2,approved=True,checks=dict(heldout=True,general=True,frozen=True,
      anchors=True,baseGeneral=True),metrics=dict(anchors=[1,1]),trainKeys=keys,answerKeys=keys,
      reviewKeys=keys,reviewAnswerKeys=keys,configSha256=digest(config),adapterSha256=digest(weights))
    (version/"adapter_config.json").write_bytes(config)
    (version/"adapter_model.safetensors").write_bytes(weights)
    (version/"report.json").write_bytes(text(report))
    print(json.dumps(report))
else:
    raw=(version/"report.json").read_bytes()
    parent=json.loads(raw)["parent"]
    result=dict(id=key,ok=True,approved=True,parent=parent,digest=digest(raw))
    if sys.argv[1]=="--blind":
        assert set(body)=={"questions","digest"} and body["digest"]==result["digest"]
        cases=body["questions"]
        correct=[q.replace("题目","解答") for q in cases]
        other=["unknown" for q in cases]
        result["results"]=[dict(id=i,answers=correct if i==key or mode=="tie" else other)
                           for i in dict.fromkeys(["",parent,key])]
    elif sys.argv[1]=="--verify-live":
        if mode=="hold":
            (model/"entered").touch()
            for _ in range(500):
                if (model/"release").exists():break
                time.sleep(.01)
        result["live"]=2 if mode=="unstable" else 3
    else:
        assert sys.argv[1]=="--verify"
    print(json.dumps(result))
`.trimStart();
const probeWorker=String.raw`import os,json,sys,time
from pathlib import Path
root=Path(os.environ["DONGBEAN_MODEL"])
assert (root/"model.safetensors").read_bytes()==b"synthetic"
assert os.environ["HF_HUB_OFFLINE"]=="1"
name="personal" if os.environ.get("DONGBEAN_ADAPTER") else "base"
for line in sys.stdin:
    req=json.loads(line)
    messages=req["messages"]
    assert len(messages)==2 and not any(s in str(messages) for s in ["独立题目","验收题目","训练题目","独立解答"])
    body=json.loads(messages[1]["content"])
    assert body["kind"] in ["create","study","compare"]
    phase=body["phase"]
    assert set(body)==({"phase","kind","version","prepare","finish"} if phase=="assessment" else {"phase","kind","version","instructions"})
    mode=(root/"mode").read_text() if (root/"mode").exists() else ""
    with (root/"events").open("a") as stream: stream.write(name+" "+phase+" "+body["kind"]+"\n")
    if mode=="hold" and name=="personal":
        (root/"probe").touch()
        for _ in range(400):
            if (root/"release").exists():break
            time.sleep(.01)
    if phase=="program" and mode=="offline":sys.exit(3)
    if mode=="bad": text="invalid-private-response"
    elif phase=="assessment": text=json.dumps({"prepare":[["a","b"],["A B","a b"]],"finish":[[1,2,3],["1. p1","2. p2","3. p10"]]})
    elif name=="base": text="invalid-private-response"
    else: text=json.dumps({"prepare":[["trim","compact","unique"]],"finish":["sort","index"]})
    print(json.dumps({"type":"chunk","id":req["id"],"text":text}),flush=True)
    print(json.dumps({"type":"done","id":req["id"],"device":"CPU","model":"synthetic"}),flush=True)
`;
let openEngine;
before(async()=>{
  process.env.DONGBEAN_PYTHON=previous||execFileSync("python",["-I","-B","-c","import sys;print(sys.executable)"],
    {encoding:"utf8",windowsHide:true,timeout:10000}).trim();
  await compile(runtime);
  fs.writeFileSync(path.join(runtime,"companion/tune.py"),python);
  fs.writeFileSync(path.join(runtime,"companion/worker.py"),probeWorker);
  ({openEngine}=require(path.join(runtime,"engine.cjs")));
});

test("X9/X10/X12 仅经独立确认的本机公开挑战，验证方案收益而不改变任何选择",async t=>{
  const m=fixture(t),{id}=await m.train(true);
  const args={id,kind:"create"};
  await assert.rejects(m.run("challengeTraining",args));
  assert.ok((await m.activate(id)).activated);
  m.restart();
  const before=await m.run("growth"),active=fs.readFileSync(m.active);
  assert.doesNotMatch(JSON.stringify(before),/reviewKey|independent/);
  for(const extra of [{private:true},{question:"inject"},{id:""},{kind:"foo"},{approved:true},{program:{}},{adapter:"any"}])
    await assert.rejects(m.run("challengeTraining",{...args,...extra}));
  m.deny("challengeTraining");
  await assert.rejects(m.commit("challengeTraining",args),/取消/);
  assert.ok(!fs.existsSync(m.file("events")));
  m.deny("");
  const result=await m.commit("challengeTraining",args);
  assert.equal(result.changed,false);
  assert.equal(result.id,id);
  assert.deepEqual(fs.readFileSync(m.file("events"),"utf8").trim().split(/\r?\n/),[
    "base assessment create","base program create","personal assessment create","personal program create"]);
  const {base,personal}=result;
  assert.equal(base.outcome,"rejected");
  assert.equal(personal.outcome,"qualified");
  assert.equal(personal.prepare+personal.finish,4);
  assert.deepEqual(personal.tool,base.tool);
  assert.ok(personal.sample.quality>=base.tool.quality&&personal.sample.work<base.tool.work);
  assert.equal(personal.calls,2);assert.equal(base.calls,2);
  assert.doesNotMatch(JSON.stringify(result),/invalid-private-response|trim|compact|private|训练题目|独立解答|题目0|version|digest/);
  assert.deepEqual((await m.run("growth")),before);
  assert.deepEqual(fs.readFileSync(m.active),active);
  m.mode("bad");
  for(const kind of ["study","compare"]){
    const report=await m.commit("challengeTraining",{id,kind});
    assert.equal(report.personal.outcome,"exam");assert.equal(report.personal.calls,1);
    assert.equal(report.base.outcome,"exam");assert.equal(report.base.calls,1);
    assert.equal(report.changed,false);
  }
  m.mode("offline");
  await assert.rejects(m.commit("challengeTraining",args));
  assert.deepEqual(fs.readFileSync(m.active),active);
});
test("X12 训练或盲测出现公开挑战中的已知问题，就不再使用该组挑战",async t=>{
  const repeated='去掉每行首尾空格并保留首个不同的行。输入 [" a","b ","a"]，返回字符串数组。';
  for(const inTrain of [true,false]){
    const m=fixture(t),rows=pairs("训练",6);
    if(inTrain)rows[0].question=repeated;
    const {id}=await m.train(false,rows);
    const independent=pairs("另选",3);
    if(!inTrain)independent[0]={question:repeated,answer:repeated};
    assert.ok((await m.commit("activateTraining",{id,exam:independent})).activated);
    await assert.rejects(m.run("challengeTraining",{id,kind:"create"}),/重合|独立/);
    assert.ok(!fs.existsSync(m.file("events")));
  }
});
for(const event of ["stop","change","withdraw"]){
  test("V6/X12 公开挑战在途中止或发生换版，不得交付旧报告 "+event,async t=>{
    const m=fixture(t),{id}=await m.train();
    await m.activate(id);m.mode("hold");
    const promise=assert.rejects(m.commit("challengeTraining",{id,kind:"create"}));
    for(let i=0;i<500&&!fs.existsSync(m.file("probe"));i++)await delay(10);
    assert.ok(fs.existsSync(m.file("probe")));
    if(event==="stop")await m.run("stop");
    if(event==="change")fs.writeFileSync(m.file("config.json"),"different");
    if(event==="withdraw")fs.unlinkSync(m.active);
    fs.writeFileSync(m.file("release"),"");
    await promise;
    if(event!=="withdraw")assert.equal(fs.readFileSync(m.active,"utf8"),id);
    assert.ok(!fs.readFileSync(m.file("events"),"utf8").includes("personal program"));
  });
}
after(()=>{
  if(previous===undefined)delete process.env.DONGBEAN_PYTHON;else process.env.DONGBEAN_PYTHON=previous;
  assert.equal(fs.realpathSync.native(root),root);
  assert.equal(path.dirname(root),tmp);
  assert.match(path.basename(root),/^v4-activation-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:6,retryDelay:200});
});
const pairs=(prefix,n)=>Array.from({length:n},(_,i)=>({question:prefix+"题目"+i,answer:prefix+"解答"+i}));
const exam=pairs("独立",2);
function fixture(t){
  const dir=()=>fs.mkdtempSync(path.join(root,"synthetic-"));
  const adapterDir=dir(),modelDir=dir(),vault={directory:dir(),password:randomUUID()};
  const file=name=>path.join(modelDir,name),active=path.join(adapterDir,"active.txt");
  for(const name of ["config.json","tokenizer.json","tokenizer_config.json"])fs.writeFileSync(file(name),"{}");
  fs.writeFileSync(file("model.safetensors"),"synthetic");
  let deny="",log=[];
  const options={modelDir,adapterDir,vault,autoTrain:true,approveDesktop:async(kind,preview)=>{
    log.push(kind);
    if(kind==="activateTraining")assert.ok(preview.exam&&preview.parent!==undefined);
    return kind!==deny;
  },routeModel:async()=>assert.fail("no network")};
  let engine=openEngine(options);
  t.after(()=>engine.close());
  const run=(op,args={})=>engine.dispatch({op,...args});
  const commit=async(op,args)=>{
    const plan=await run(op,args);
    assert.equal(plan.kind,op);
    assert.ok(plan.token);
    return run("confirm",{token:plan.token});
  };
  async function train(scheduled=false,samples=pairs("训练",6)){
    await commit("correction",{samples:pairs("验收",2),holdout:true});
    await commit("correction",{samples});
    if(scheduled){
      await commit("learningPolicy",{enabled:true,activate:false,threshold:6,hours:1,rounds:2});
      return run("tick");
    }
    return commit("trainNext");
  }
  const mode=s=>fs.writeFileSync(file("mode"),s);
  const activate=id=>commit("activateTraining",{id,exam});
  return {adapterDir,active,file,train,mode,run,commit,activate,log,deny:s=>deny=s,
    restart(){engine.close();engine=openEngine(options)}};
}
test("P6 / Q6 手动生成只产生候选，独立对照与三项重载检查后启用，再次确认回退",async t=>{
  const m=fixture(t),candidate=await m.train();
  assert.ok(candidate.approved&&!candidate.activated);
  assert.equal(fs.existsSync(m.active),false);
  m.restart();
  const result=await m.activate(candidate.id);
  assert.ok(result.activated&&result.report.pass&&result.report.trend.consistent);
  assert.equal(result.selected,candidate.id);
  assert.equal(fs.readFileSync(m.active,"utf8"),candidate.id);
  assert.equal((await m.run("growth")).runs[0].probes,3);
  await assert.rejects(m.activate(candidate.id));
  assert.equal((await m.commit("rollbackTraining")).selected,"");
  assert.ok(!fs.existsSync(m.active));
  assert.equal((await m.run("versions")).versions[0].approved,true);
  await assert.rejects(m.activate(candidate.id));
});
test("P6 未授权自动启用的定时训练，独立确认后仅恢复剩余候选计划",async t=>{
  const m=fixture(t),candidate=await m.train(true);
  const pending=(await m.run("growth")).policy;
  assert.equal(pending.awaiting,candidate.id);
  assert.equal(pending.enabled,false);
  assert.ok((await m.activate(candidate.id)).activated);
  const policy=(await m.run("growth")).policy;
  assert.ok(policy.enabled&&!policy.activate&&!policy.autoRollback);
  assert.equal(policy.remaining,1);
  assert.equal(policy.awaiting,"");
});
test("Q4 拒绝、私密、过期、越权字段及训练重叠不改变选择",async t=>{
  const m=fixture(t),{id}=await m.train();
  for(const args of [{id,exam,private:true},{id,exam,path:"bad"},{id,exam,live:true},{id,exam:pairs("训练",2)}])
    await assert.rejects(m.run("activateTraining",args));
  m.deny("activateTraining");
  const plan=await m.run("activateTraining",{id,exam});
  await assert.rejects(m.run("confirm",{token:plan.token}),/取消/);
  await assert.rejects(m.run("confirm",{token:plan.token}));
  assert.equal(fs.existsSync(m.active),false);
  m.deny("");
  const second=await m.run("activateTraining",{id,exam});
  fs.writeFileSync(m.file("tokenizer.json"),"different");
  await assert.rejects(m.run("confirm",{token:second.token}),/变化/);
  await assert.rejects(m.activate(id),/记录不一致/);
  assert.equal(fs.existsSync(m.active),false);
});
test("Q6 实答持平、复验不稳定或工作中取消都不能启用",async t=>{
  const m=fixture(t),{id}=await m.train();
  m.mode("tie");
  assert.equal((await m.activate(id)).activated,false);
  assert.equal(fs.existsSync(m.active),false);
  m.mode("unstable");
  await assert.rejects(m.commit("activateTraining",{id,exam:pairs("其他",2)}),/生成检查/);
  assert.equal(fs.existsSync(m.active),false);
  m.mode("hold");
  const result=assert.rejects(m.commit("activateTraining",{id,exam:pairs("再次",2)}));
  for(let i=0;i<500&&!fs.existsSync(m.file("entered"));i++)await delay(10);
  assert.ok(fs.existsSync(m.file("entered")));
  await m.run("stop");
  await result;
  assert.equal(fs.existsSync(m.active),false);
});
test("V6 损坏选择只在复核未变的选择文件后隔离，可保留历史并终止策略",async t=>{
  const m=fixture(t),candidate=await m.train(true);
  await assert.rejects(m.run("recoverBase"));
  fs.writeFileSync(m.active,"invalid");
  assert.ok((await m.run("versions")).invalidSelection);
  m.deny("recoverBase");
  await assert.rejects(m.commit("recoverBase"),/取消/);
  m.deny("");
  const stale=await m.run("recoverBase");
  fs.writeFileSync(m.active,candidate.id);
  await assert.rejects(m.run("confirm",{token:stale.token}));
  assert.equal((await m.run("versions")).selected,candidate.id);
  await assert.rejects(m.run("recoverBase"));
  fs.writeFileSync(m.active,"broken");
  await assert.rejects(m.run("recoverBase",{path:"elsewhere"}));
  assert.equal((await m.commit("recoverBase")).recovered,true);
  assert.equal(fs.existsSync(m.active),false);
  const saved=fs.readdirSync(m.adapterDir).filter(name=>name.startsWith("inactive-"));
  assert.equal(saved.length,1);
  assert.equal(fs.readFileSync(path.join(m.adapterDir,saved[0]),"utf8"),"broken");
  assert.equal((await m.run("growth")).policy,null);
  const status=await m.run("versions");
  assert.ok(!status.invalidSelection&&status.selected===""&&status.versions[0].approved);
});
