"use strict";
// Production scheduler, engine and a CPU-only, gated child. No model or network.
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const os=require("node:os"),fs=require("node:fs"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const {setTimeout:delay}=require("node:timers/promises");
const {compile}=require("./compile-engine.cjs");
const tmp=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(tmp,"db-answer-"));
const runtime=path.join(dir,"engine"),previous=process.env.DONGBEAN_PYTHON;
const script=String.raw`import sys, os, json, time
from pathlib import Path
root = Path(os.environ["DONGBEAN_MODEL"])
assert os.environ.get("HF_HUB_OFFLINE") == "1"
assert "DONGBEAN_ADAPTER" not in os.environ
def emit(tag, **data):
    print(json.dumps(dict(type=tag, **data)), flush=True)
def event(tag):
    with (root / "events").open("a", encoding="ascii") as out:
        out.write(tag + "\n")
if os.environ.get("DONGBEAN_PREPARE_BASE") == "1":
    event("warm")
    for _ in range(800):
        if (root / "release").is_file():
            break
        time.sleep(.01)
    else:
        raise TimeoutError()
    event("ready")
    emit("prepared", model="synthetic", device="CPU")
else:
    assert os.environ.get("DONGBEAN_ACCELERATE_BASE") == "1"
    event("cold")
for line in sys.stdin:
    req = json.loads(line)
    assert req["type"] == "ask"
    event("ask")
    emit("chunk", id=req["id"], text="synthetic answer")
    emit("done", id=req["id"], model="synthetic", device="CPU")
`;
before(async()=>{
  process.env.DONGBEAN_PYTHON=previous||execFileSync("python",["-I","-B","-c","import sys;print(sys.executable)"],
    {encoding:"utf8",windowsHide:true,timeout:10000}).trim();
  await compile(runtime);
  fs.writeFileSync(path.join(runtime,"companion/worker.py"),script);
});
after(()=>{
  if(previous===undefined)delete process.env.DONGBEAN_PYTHON;else process.env.DONGBEAN_PYTHON=previous;
  assert.equal(dir,fs.realpathSync.native(dir));
  assert.equal(path.dirname(dir),tmp);
  assert.match(path.basename(dir),/^db-answer-[\w-]{6}$/);
  fs.rmSync(dir,{recursive:true,maxRetries:8,retryDelay:120});
});
async function wait(fn){
  const until=performance.now()+4000;
  do{
    if(fn())return;
    await delay(10);
  }while(performance.now()<until);
  assert.fail("worker deadline");
}
async function setup(t,route=async()=>null){
  const home=fs.mkdtempSync(path.join(dir,"synthetic-")),file=s=>path.join(home,s);
  for(const s of ["config.json","tokenizer.json","tokenizer_config.json"])fs.writeFileSync(file(s),"{}");
  fs.writeFileSync(file("model.safetensors"),"base");
  const events=()=>fs.existsSync(file("events"))?fs.readFileSync(file("events"),"ascii").trim().split(/\s+/):[];
  const service=require(path.join(runtime,"serviceAgent.cjs")).createServiceAgent();
  const routed=Promise.withResolvers();
  const engine=require(path.join(runtime,"engine.cjs")).openEngine({modelDir:home,routeModel:async(...args)=>{
    routed.resolve();return route(...args);
  }});
  t.after(()=>{service.reset();engine.close()});
  let focused=true;
  const live=()=>focused;
  const host={guard(){},foreground:live,blocked:()=>false,
    base:{available:live,confirm:async()=>true,prepare:engine.prepareBase,ready:engine.baseReady}};
  const warm=event=>service.handle({action:"prepareBase",event},host);
  const answer=(text="合成问题",mode="conversation")=>engine.withPreparingBase(()=>
    service.answer(signal=>engine.interactive({op:"ask",text},signal),()=>{},false,mode),live);
  assert.equal((await warm("queue")).accepted,true);
  await wait(()=>events().includes("warm"));
  return {service,engine,answer,routed:routed.promise,events,warm,host,blur(){focused=false},
    change(){fs.writeFileSync(file("model.safetensors"),"revision")},
    ready(){fs.writeFileSync(file("release"),"")},running:async()=>(await engine.dispatch({op:"runtime"})).running};
}

test("T6/T7 已授权的前台问答接管原进程，等握手，后续复用",async t=>{
  const f=await setup(t);
  const job=f.answer();
  await f.routed;
  await delay(60);
  assert.deepEqual(f.events(),["warm"]);
  assert.equal((await f.warm("status")).state,"deferred");
  assert.equal(f.engine.baseReady(),false);
  f.ready();
  const first=await job;
  assert.equal(first.response,"synthetic answer");
  assert.equal(first.serviceTurn.firstMs,330);
  assert.equal(first.serviceTurn.finishMs,1080);
  assert.ok(f.engine.baseReady());
  assert.equal((await f.answer("另一个问题")).response,"synthetic answer");
  assert.deepEqual(f.events(),["warm","ready","ask","ask"]);
});

test("P0 握手前撤销、切档、换版、失焦和超时都不接受迟到的就绪",async t=>{
  for(const what of ["stop","switch","version","blur","deadline"]){
    const f=await setup(t);
    const failed=assert.rejects(f.answer("合成问题",what==="deadline"?"short":"conversation"),
      what==="deadline"?/时限/:/停止|改变|abort/i);
    await f.routed;
    await delay(25);
    if(what==="stop"){f.engine.stopPreparingBase();await f.warm("stop")}
    if(what==="switch")f.service.reset();
    if(what==="version"){f.change();f.ready()}
    if(what==="blur"){f.blur();f.ready()}
    await failed;
    await delay(50);
    assert.equal(await f.running(),false,what);
    assert.equal(f.engine.baseReady(),false);
    assert.ok(!f.events().includes("ask"),what);
    assert.equal(f.service.canStartBackground(),true);
  }
});

test("P1 纯工具、直接计算与外部路由不保留后台加载",async t=>{
  const f=await setup(t);
  const run=await f.service.handle({action:"execute",kind:"create",text:"a\nb\na",rules:["unique"]},
    {...f.host,id:require("node:crypto").randomUUID,sensitive:()=>false,read:async()=>({}),feedback:async()=>({enabled:false})});
  assert.equal(run.verified,true);
  assert.equal(await f.running(),false);
  const g=await setup(t);
  assert.equal((await g.answer("计算 2+3")).via,"calculation");
  assert.equal(await g.running(),false);
  const h=await setup(t,async()=>"synthetic provider");
  assert.equal((await h.answer()).response,"synthetic provider");
  assert.equal(await h.running(),false);
  for(const trial of [f,g,h])assert.deepEqual(trial.events(),["warm"]);
});

test("P0 路由未确认前停止或更换基座，迟来的本机路由不能重新发送问题",async t=>{
  for(const what of ["stop","version"]){
    const decision=Promise.withResolvers();
    const f=await setup(t,()=>decision.promise);
    const failed=assert.rejects(f.answer(),/停止|改变/);
    await f.routed;
    if(what==="stop")f.engine.stopPreparingBase();else f.change();
    decision.resolve(null);
    await failed;
    assert.equal(await f.running(),false);
    assert.deepEqual(f.events(),["warm"]);
  }
});

test("TP0 后问只等待已撤销前问清理，忽略迟到答复，不重放也不抢占正常任务",async t=>{
  const service=require(path.join(runtime,"serviceAgent.cjs")).createServiceAgent();
  let calls=0;
  const first=Promise.withResolvers(),late=Promise.withResolvers();
  const engine=require(path.join(runtime,"engine.cjs")).openEngine({routeModel:async(_,signal)=>{
    if(++calls===1){first.resolve(signal);return late.promise}
    return "current";
  }});
  t.after(()=>{late.resolve("late");service.reset();engine.close()});
  const ask=text=>service.answer(signal=>engine.interactive({op:"ask",text},signal),()=>{},false);
  const obsolete=assert.rejects(ask("合成甲"),/停止/);
  const signal=await first.promise;
  await assert.rejects(engine.interactive({op:"ask",text:"无权代替"}),/请先结束/);
  assert.equal(signal.aborted,false);
  const next=await ask("合成乙");
  assert.equal(signal.aborted,true);
  assert.equal(next.response,"current");
  // Both P1 leases existed at admission. Preserve the measured 1/4 load.
  assert.equal(next.serviceTurn.firstMs,289);
  assert.equal(next.serviceTurn.finishMs,945);
  late.resolve("late");
  await obsolete;
  assert.equal(calls,2);
});

test("S、TP1 对话在生成时独立读取三种当前状态，不插入新的普通引擎操作",async t=>{
  const entered=Promise.withResolvers(),response=Promise.withResolvers();
  let calls=0;
  const engine=require(path.join(runtime,"engine.cjs")).openEngine({routeModel:async()=>{
    calls++;
    entered.resolve();
    return response.promise;
  }});
  t.after(()=>{response.resolve("结束");engine.close()});
  const request=engine.interactive({op:"ask",text:"合成问题甲"});
  void request.catch(()=>{});
  await entered.promise;
  await assert.rejects(engine.dispatch({op:"status"}),/请先/);
  for(const op of ["status","needContext","spaceRead"]){
    const view=await engine.serviceRead(op);
    assert.ok(view&&typeof view==="object");
    view.changed=true;
    assert.equal((await engine.serviceRead(op)).changed,undefined);
  }
  for(const op of ["versions","forget","stop","backup","ask",{op:"status"}])
    await assert.rejects(engine.serviceRead(op));
  response.resolve("完整答复");
  assert.equal((await request).response,"完整答复");
  assert.equal(calls,1);
});
