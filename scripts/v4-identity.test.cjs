"use strict";
// Production desktop host and worker protocol. Only the Python child is a
// replacement: it reads a synthetic marker once and never loads model code.
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {compile}=require("./compile-engine.cjs");
const {build}=require("./engine-build.cjs");
const {assessmentEndpoint}=require("../electron/modelBridge.cjs");
const {modelVersion}=require("../electron/runtime23.cjs");
const tmp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(tmp,"v4-identity-")),runtime=path.join(root,"engine");
const token=()=>new AbortController().signal;
const previous=process.env.DONGBEAN_PYTHON;
const script=String.raw`import json, os, sys, time
from pathlib import Path
model = Path(os.environ["DONGBEAN_MODEL"])
assert os.environ.get("HF_HUB_OFFLINE") == "1"
marker = (model / "model.safetensors").read_text(encoding="utf-8")
with (model / "starts.log").open("a", encoding="utf-8") as out:
    out.write(marker + "\n")
def send(**msg):
    print(json.dumps(msg), flush=True)
if os.environ.get("DONGBEAN_PREPARE_BASE") == "1":
    send(type="prepared", model=marker, device="CPU")
for line in sys.stdin:
    req = json.loads(line)
    text = req["messages"][-1]["content"]
    output = marker
    if text == "hold":
        ready = model / "entered"
        ready.touch()
        for i in range(500):
            if (model / "release").exists():
                break
            time.sleep(0.01)
    elif text.startswith("{"):
        question = json.loads(text)
        if question.get("phase") in ("assessment", "program"):
            fixture = json.loads((model / "fixture.json").read_text(encoding="utf-8"))
            output = json.dumps(fixture[question["kind"]][question["phase"]])
    send(id=req["id"], type="chunk", text=output)
    send(id=req["id"], type="done", model=marker, device="CPU")
`;
async function load(name){
  const mod={exports:{}};
  new Function("module","require",await build(path.resolve(__dirname,"../src/lib/service/adaptive",name+".ts")))(mod,require);
  return mod.exports;
}
let openEngine,Allocator,makeServiceRecipe,suites;
before(async()=>{
  process.env.DONGBEAN_PYTHON=previous||execFileSync("python",["-I","-B","-c","import sys;print(sys.executable)"],
    {encoding:"utf8",windowsHide:true,timeout:10000}).trim();
  await compile(runtime);
  fs.writeFileSync(path.join(runtime,"companion/worker.py"),script);
  ({openEngine}=require(path.join(runtime,"engine.cjs")));
  [{Allocator},{makeServiceRecipe},{suites}]=await Promise.all(["allocator","programs","assessment"].map(load));
});
after(()=>{
  if(previous===undefined)delete process.env.DONGBEAN_PYTHON;else process.env.DONGBEAN_PYTHON=previous;
  assert.equal(path.dirname(fs.realpathSync.native(root)),tmp);
  assert.match(path.basename(root),/^v4-identity-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:6,retryDelay:200});
});
function workspace(){
  const home=fs.mkdtempSync(path.join(root,"synthetic-")),dir=path.join(home,"model");
  fs.mkdirSync(dir);
  const write=(name,data)=>fs.writeFileSync(path.join(dir,name),data);
  for(const name of ["config.json","tokenizer.json","tokenizer_config.json"])write(name,"{}");
  write("model.safetensors","one");
  const change=marker=>write("model.safetensors",marker);
  const starts=()=>fs.readFileSync(path.join(dir,"starts.log"),"utf8").trim().split(/\s+/);
  const stamp=()=>modelVersion(runtime,dir);
  const file=name=>path.join(dir,name);
  return {home,dir,file,write,change,starts,stamp};
}
function open(t,extra={}){
  const m=workspace(),engine=openEngine({modelDir:m.dir,approveDesktop:async()=>true,...extra});
  t.after(()=>engine.close());
  const ask=(user="run")=>engine.askBuiltin("public",user,token());
  const status=()=>engine.dispatch({op:"runtime"});
  return {...m,engine,ask,status};
}
async function until(condition){
  for(let count=0;count<500;count++){
    if(await condition())return;
    await delay(10);
  }
  throw Error("fixture did not reach the checkpoint");
}
const builtin=()=>({usable:true,builtin:true,cloud:false,model:"same-name"});
function endpoint(m,routeModel={inspect:async()=>builtin()},engine="tools"){
  return assessmentEndpoint({routeModel,root:m.home,runtime,blocked:()=>false,
    askBuiltin:(...args)=>m.engine.assessBuiltin(...args)},engine,token());
}

test("V1 基座和分词依赖按版本失效，记录、其他文件和未使用的权重不影响结果",async t=>{
  const f=open(t);
  const first=f.stamp();
  assert.match(first,/^[a-f0-9]{64}$/);
  for(const item of ["log.txt","notes.json","diagnostics.safetensors","readme.md"])f.write(item,"extra");
  assert.equal(f.stamp(),first);
  for(const item of ["tokenizer_config.json","tokenizer.json","vocab.json","merges.txt",
    "chat_template.jinja","special_tokens_map.json","generation_config.json"]){
    const previous=f.stamp();
    f.write(item,"synthetic");
    assert.notEqual(f.stamp(),previous,item);
  }
  const sameTime=1_700_000_000,weight=f.file("model.safetensors");
  fs.utimesSync(weight,sameTime,sameTime);
  const old=f.stamp();
  await delay(20);
  f.change("two");
  fs.utimesSync(weight,sameTime,sameTime);
  assert.notEqual(f.stamp(),old,"same size and restored mtime");
  const prior=f.stamp();
  f.write("replacement","new");
  fs.utimesSync(f.file("replacement"),sameTime,sameTime);
  fs.renameSync(f.file("replacement"),weight);
  assert.notEqual(f.stamp(),prior);
  f.write("adapter_config.json","{}");
  assert.equal(f.stamp(),undefined);
  assert.equal(await endpoint(f),undefined);
});

test("V1 分片目录严格限制实际引用的文件，不读取权重，缺失和非法索引不能复用",t=>{
  const f=workspace();
  fs.renameSync(f.file("model.safetensors"),f.file("a.safetensors"));
  f.write("b.safetensors","two");
  const index=(b="b.safetensors")=>f.write("model.safetensors.index.json",
    JSON.stringify({weight_map:{a:"a.safetensors",b}}));
  index();
  let reads=0,indexReads=0;
  for(const method of ["openSync","readFileSync"]){
    const fn=fs[method];
    t.mock.method(fs,method,(file,...args)=>{
      if(String(file).endsWith(".safetensors"))reads++;
      if(method==="readFileSync"&&String(file).endsWith(".index.json"))indexReads++;
      return fn(file,...args);
    });
  }
  const first=f.stamp();
  assert.ok(first);
  const elapsed=[];
  for(let i=0;i<100;i++){
    const started=performance.now(),version=f.stamp();
    elapsed.push(performance.now()-started);
    assert.equal(version,first);
  }
  elapsed.sort((a,b)=>a-b);
  t.diagnostic("metadata n=100 median_ms="+elapsed[49].toFixed(3)+" p95_ms="+elapsed[94].toFixed(3));
  assert.equal(reads,0);
  assert.equal(indexReads,1);
  f.write("b.safetensors","changed");
  assert.notEqual(f.stamp(),first);
  index("missing.safetensors");
  assert.equal(f.stamp(),undefined);
  index("../outside.safetensors");
  assert.equal(f.stamp(),undefined);
  assert.equal(reads,0);
});

test("X1、V5–V7 同名替换请求前退出旧 worker，状态查询和旧测验均不能借用",async t=>{
  const f=open(t);
  const initial=await endpoint(f);
  assert.equal(await f.ask(),"one");
  assert.equal(await f.ask(),"one");
  f.write("notes.json","ignored");
  assert.equal(await f.ask(),"one");
  assert.deepEqual(f.starts(),["one"]);
  f.change("second");
  assert.equal(await initial.current(token()),false);
  assert.equal(await f.ask(),"second");
  const next=await endpoint(f);
  assert.notEqual(next.identity,initial.identity);
  await assert.rejects(f.engine.assessBuiltin("public","read",token(),initial.base.version),/改变/);
  assert.equal(await next.ask("public","read",token()),"second");
  assert.deepEqual(f.starts(),["one","second"]);
  f.change("third");
  assert.equal((await f.status()).running,false);
  assert.equal(await f.ask(),"third");
  assert.deepEqual(f.starts(),["one","second","third"]);
  fs.unlinkSync(f.file("tokenizer.json"));
  await assert.rejects(f.ask(),/改变/);
  assert.equal((await f.status()).running,false);
  assert.equal(await endpoint(f),undefined);
});

test("V6 模型正在生成时更换权重，最终一块文本仍不能作为有效答复",async t=>{
  const f=open(t);
  const pending=assert.rejects(f.ask("hold"),/改变/);
  await until(()=>fs.existsSync(f.file("entered")));
  f.change("different");
  f.write("release","");
  await pending;
  assert.equal((await f.status()).running,false);
  assert.equal(await f.ask(),"different");
  assert.deepEqual(f.starts(),["one","different"]);
});

test("X21 等待同名路由核验期间替换分词模板，不能继续推理",async t=>{
  const f=open(t);
  let checks=0;
  const route={inspect:async()=>{
    if(++checks===2)f.write("chat_template.jinja","updated");
    return builtin();
  }};
  const ep=await endpoint(f,route);
  assert.equal(await ep.current(token()),false);
  await assert.rejects(ep.ask("public","read",token()),/模型不可用/);
  assert.equal(fs.existsSync(f.file("starts.log")),false);
});

test("V1、OB 仅预热完成也要核对基座，旧 worker 不得绕过新的冷启动条件",async t=>{
  const f=open(t);
  const catalog=[{id:"local.trim",permission:"local",available:true,label:"清理首尾",input:"text",output:"text"}];
  const request=prepare=>f.engine.platform.propose("清理首尾",catalog,token(),{sequence:1,prepare});
  const warming=await request(true);
  assert.equal(warming,Symbol.for("dongbean.preparingBase"));
  await until(async()=>(await f.status()).model==="one");
  f.change("second");
  assert.equal(await request(false),undefined);
  assert.equal((await f.status()).running,false);
  assert.deepEqual(f.starts(),["one"]);
  assert.equal(await request(true),warming);
  await until(async()=>(await f.status()).model==="second");
  assert.deepEqual(f.starts(),["one","second"]);
});

test("X1、V6 同一基座的跨任务 PREF 和 READY 立即失效，独立 API 通道不受影响",async t=>{
  const f=open(t);
  const rules=["trim","compact","unique","sort","number"];
  const inputs={
    create:{kind:"create",rules,text:" c2 \n c1\nc1"},
    study:{kind:"study",text:"月球围绕地球公转。\n水蒸发形成水蒸气。"},
    compare:{kind:"compare",left:"项目,数值\n甲,7",right:"项目,数值\n甲,3"}
  };
  const programs={
    create:{prepare:[["trim","compact","unique"]],finish:["sort","number"]},
    study:{prepare:{unique:"seen",heading:"first"},finish:{prefer:"first",length:3}},
    compare:{prepare:{chunk:32},finish:["equal","different","review"]}
  };
  const fixture={};
  for(const [kind,program] of Object.entries(programs)){
    const suite=suites[kind];
    const assessment=Object.fromEntries(["prepare","finish"].map(key=>[key,[suite[key].easy[1],suite[key].hard[1]]]));
    if(kind==="create")assessment.finish=[];
    fixture[kind]={program,assessment};
  }
  f.write("fixture.json",JSON.stringify(fixture));
  const queued=new Map();
  const allocator=new Allocator({
    defer(key,priority,fn){queued.set(key,{priority,fn});return true},
    cancel(key){queued.delete(key)}
  });
  t.after(()=>allocator.reset());
  let apiCalls=0;
  const route=async({user})=>{
    apiCalls++;
    const q=JSON.parse(user);
    assert.equal(q.kind,"compare");
    return JSON.stringify(fixture[q.kind][q.phase]);
  };
  route.inspect=async key=>key==="workflow"?{builtin:false,cloud:false,usable:true,model:"unchanged"}:builtin();
  const ctx={host:{blocked:()=>false,assess:async engine=>endpoint(f,route,engine)},restricted:()=>false,guard(){}};
  const run=kind=>allocator.run(kind,suites[kind],makeServiceRecipe(inputs[kind]),ctx);
  async function warm(kind){
    assert.equal((await run(kind)).allocation.mode,"tool");
    const key="warm:"+kind;
    const task=queued.get(key);
    assert.equal(task?.priority,3,kind);
    queued.delete(key);
    await task.fn(token());
    const result=await run(kind);
    assert.equal(result.allocation.precomputed,"P3",kind);
    return result;
  }
  const local=await warm("create");
  assert.equal(allocator.benchmark("create"),"rejected");
  await warm("study");
  const other=await run("compare");
  assert.equal(other.allocation.source,"local");
  assert.equal(apiCalls,2);
  assert.equal((await allocator.reports(ctx)).length,3);
  for(let n=0;n<3;n++)await run("study");
  assert.ok(queued.has("compete:study"));
  f.change("fresh");
  assert.equal(allocator.benchmark("create"),undefined);
  assert.equal(queued.has("compete:study"),false);
  const reports=await allocator.reports(ctx);
  assert.deepEqual(reports.map(r=>r.kind),["compare"]);
  assert.equal((await run("compare")).allocation.candidateId,other.allocation.candidateId);
  assert.equal(apiCalls,2);
  const revised=await warm("create");
  assert.notEqual(revised.allocation.candidateId,local.allocation.candidateId);
  assert.deepEqual(revised.value,local.value);
  assert.deepEqual(f.starts(),["one","fresh"]);
  assert.doesNotMatch(JSON.stringify(await allocator.reports(ctx)),/fixture|synthetic-|[0-9a-f]{64}/);
});

test("X24 旧回答的回执不再证明新基座的版本，评价仍可记录",async t=>{
  const center=require(path.join(runtime,"feedbackCenter.cjs"));
  const create=center.create,verified=[];
  t.mock.method(center,"create",settings=>create({...settings,currentVersion(version){
    const valid=settings.currentVersion(version);
    verified.push(valid);
    return valid;
  }}));
  const vault={directory:fs.mkdtempSync(path.join(root,"vault-")),password:randomUUID()};
  const f=open(t,{vault});
  const feedback=req=>f.engine.feedbackCenter(req);
  await feedback({action:"configure",enabled:true,habits:false,includePreferences:false});
  const ask=text=>f.engine.dispatch({op:"ask",text});
  const earlier=await ask("合成问题甲");
  const later=await ask("合成问题乙");
  assert.ok(earlier.reviewId&&later.reviewId);
  const rate=itemId=>feedback({action:"rate",engine:"companion",itemId,vote:"down"});
  await rate(earlier.reviewId);
  f.change("another");
  await rate(later.reviewId);
  assert.deepEqual(verified,[true,false]);
  await rate((await ask("合成问题丙")).reviewId);
  assert.deepEqual(verified,[true,false,true]);
});

test("V1 运行代码变化同步撤销宿主资格，非模型脚本变化不影响结果",async t=>{
  const f=open(t);
  const original=await endpoint(f);
  await f.ask();
  fs.appendFileSync(path.join(runtime,"companion/read_doc.py"),"\n# independent fixture\n");
  assert.equal(await original.current(token()),true);
  for(const name of ["engine.py","prefill.py","worker.py"]){
    const before=await endpoint(f);
    fs.appendFileSync(path.join(runtime,"companion",name),"\n# fixture revision\n");
    assert.equal(await before.current(token()),false);
    assert.equal((await f.status()).running,false);
    assert.equal(await f.ask(),"one");
  }
  assert.equal(f.starts().length,4);
});

test("OB / V1 主进程预热接通实际子进程，应答复用，换版或撤销立即失效",async t=>{
  const f=open(t),engine=f.engine;
  await assert.rejects(engine.dispatch({op:"prepareBase"}));
  assert.equal(engine.baseReady(),false);
  assert.equal(await engine.prepareBase(token()),true);
  assert.equal(engine.baseReady(),true);
  assert.equal((await engine.dispatch({op:"ask",text:"new"})).response,"one");
  assert.equal(fs.readFileSync(f.file("starts.log"),"utf8").trim(),"one");
  f.change("two");
  assert.equal(engine.baseReady(),false);
  const controller=new AbortController();
  const start=engine.prepareBase(controller.signal);
  controller.abort();
  assert.equal(await start,false);
  assert.equal((await engine.dispatch({op:"runtime"})).running,false);
});
