"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const {randomUUID,createHash}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {compile}=require("./compile-engine.cjs");
const tmp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(tmp,"v4-selection-")),runtime=path.join(root,"engine");
const previous=process.env.DONGBEAN_PYTHON;
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
let openEngine;
before(async()=>{
  process.env.DONGBEAN_PYTHON=previous||execFileSync("python",["-I","-B","-c","import sys;print(sys.executable)"],
    {encoding:"utf8",windowsHide:true,timeout:10000}).trim();
  await compile(runtime);
  fs.writeFileSync(path.join(runtime,"companion/worker.py"),worker);
  ({openEngine}=require(path.join(runtime,"engine.cjs")));
});
after(()=>{
  if(previous===undefined)delete process.env.DONGBEAN_PYTHON;else process.env.DONGBEAN_PYTHON=previous;
  assert.equal(fs.realpathSync.native(root),root);
  assert.equal(path.dirname(root),tmp);
  assert.match(path.basename(root),/^v4-selection-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:6,retryDelay:200});
});
async function until(condition){
  for(let i=0;i<500;i++){if(condition())return;await delay(10)}
  throw Error("worker did not reach checkpoint");
}
function fixture(t,options={}){
  const dir=()=>fs.mkdtempSync(path.join(root,"fixture-"));
  const adapterDir=dir(),modelDir=dir(),active=path.join(adapterDir,"active.txt");
  const file=name=>path.join(modelDir,name);
  for(const name of ["config.json","tokenizer.json","tokenizer_config.json"])fs.writeFileSync(file(name),"{}");
  fs.writeFileSync(file("model.safetensors"),"synthetic");
  function candidate(){
    const id=randomUUID(),folder=path.join(adapterDir,id);
    fs.mkdirSync(folder);
    const config=JSON.stringify({peft_type:"LORA",task_type:"CAUSAL_LM",r:4,lora_alpha:8,target_modules:["q_proj","v_proj"]});
    const report={format:3,id,parent:"",parentSha256:"",generation:1,base:hash("base"),
      ok:true,approved:true,checks:{heldout:true,general:true,frozen:true,baseGeneral:true,anchors:true},metrics:{anchors:{}},
      configSha256:hash(config),adapterSha256:hash(id),trainKeys:[1,2,3,4].map(n=>hash(String(n)))};
    const put=(name,data)=>fs.writeFileSync(path.join(folder,name),data);
    put("adapter_config.json",config);put("adapter_model.safetensors",id);put("report.json",JSON.stringify(report));
    return {id,report,put};
  }
  const engine=openEngine({modelDir,adapterDir,...options});
  t.after(()=>engine.close());
  const select=id=>fs.writeFileSync(active,id);
  const status=()=>engine.dispatch({op:"runtime"});
  const ask=(extra={})=>engine.interactive({op:"ask",text:"synthetic",...extra});
  return {active,file,candidate,engine,select,status,ask};
}

// Real catalog, child process, dispatcher and rating admission. Substitute
// only the numerical worker. Do not load a GPU or use a real profile.
const worker=String.raw`import json,os,sys,time
from pathlib import Path
model=Path(os.environ["DONGBEAN_MODEL"])
assert os.environ["HF_HUB_OFFLINE"]=="1"
label=Path(os.environ["DONGBEAN_ADAPTER"]).name if os.environ.get("DONGBEAN_ADAPTER") else "base"
for raw in sys.stdin:
    req=json.loads(raw)
    print(json.dumps(dict(id=req["id"],type="chunk",text=label)),flush=True)
    if req["messages"][-1]["content"]=="hold":
        (model/"entered").touch()
        for _ in range(600):
            if (model/"release").exists():break
            time.sleep(.01)
    print(json.dumps(dict(id=req["id"],type="done",model=label,device="CPU")),flush=True)
`;
for(const action of ["swap","withdraw","corrupt","replace","enable"]){
  test("V1/V6 对话生成期间改变个人权重，撤回未发布答复 "+action,async t=>{
    const m=fixture(t),prior=m.candidate(),next=m.candidate();
    if(action!=="enable")m.select(prior.id);
    const result=assert.rejects(m.ask({text:"hold"}),/个人模型版本已改变或失效/);
    await until(()=>fs.existsSync(m.file("entered")));
    if(action==="withdraw")fs.unlinkSync(m.active);
    else if(action==="corrupt")prior.put("adapter_model.safetensors","invalid");
    else if(action==="replace")prior.put("report.json",JSON.stringify({...prior.report,summary:"changed"}));
    else m.select(next.id);
    fs.writeFileSync(m.file("release"),"");
    await result;
    assert.equal((await m.status()).running,false);
    if(action==="corrupt")await assert.rejects(m.ask(),/失效/);
    m.select(next.id);
    assert.equal((await m.ask()).response,next.id);
  });
}
test("V6 仅撤回相关版本，无关候选不影响在用模型，私密问答与独立评测不读取损坏选择",async t=>{
  const m=fixture(t),prior=m.candidate(),other=m.candidate();
  m.select(prior.id);
  const pending=m.ask({text:"hold"});
  await until(()=>fs.existsSync(m.file("entered")));
  other.put("adapter_model.safetensors","unrelated");
  fs.writeFileSync(m.file("release"),"");
  assert.equal((await pending).response,prior.id);
  m.select(other.id);
  assert.equal((await m.status()).running,false);
  assert.equal((await m.ask({private:true})).response,"base");
  assert.equal(await m.engine.askBuiltin("public","public",new AbortController().signal),"base");
  await assert.rejects(m.ask(),/失效/);
});
