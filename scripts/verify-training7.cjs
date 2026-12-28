"use strict";
// Real CUDA training on synthetic examples, no private material or network.
// An optional, never-before-used second path retains ONLY synthetic adapters.
// Scheduler time is advanced by an hour between rounds; training is not mocked.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
// --foreground adds a real interruptible round before the two complete rounds.
// It never retains adapters or changes policy on a non-test profile.
const exerciseForeground=process.argv[3]==="--foreground";
const pairs=rows=>rows.map(([question,a])=>({question,answer:"今天可以试试："+a+"。"}));
const anchors=pairs([["如何锻炼观察力","记下三种云的形状"],["推荐简单的放松方式","听一首短曲"]]);
const first=pairs([["给我一个下雨天可以做的活动","画一幅窗景"],["周末怎么放松","散步十分钟"],
  ["我想学习外语","读一个简短故事"],["如何养成理财的习惯","记一笔支出"],
  ["如何与朋友保持联系","分享最近的趣事"],["怎么培养观察能力","找三片不同形状的叶子"]]);
const second=pairs([["如何练习写作","写一篇短日记"],["怎么亲近自然","观察一只小鸟"],
  ["午休活动有哪些","给植物浇水"],["想学绘画从哪里入手","画一只杯子"],
  ["推荐一项家庭活动","一起做三明治"],["怎样培养音乐兴趣","哼一段旋律"]]);
const temp=fs.realpathSync.native(os.tmpdir());
async function main(){
  const directory=fs.mkdtempSync(path.join(temp,"dongbean-train7-"));
  const adapterDir=!exerciseForeground&&process.argv[3]?path.resolve(process.argv[3]):path.join(directory,"versions");
  const vault={directory,password:randomUUID()};
  let now=Date.now(),host;
  const service=exerciseForeground?require(path.resolve(process.argv[2]||"release/engine","serviceAgent.cjs"))
    .createServiceAgent(undefined,()=>host.foregroundDemand()):undefined;
  const start=(scheduler=true)=>{
    host?.close();
    host=openEngine({adapterDir,autoTrain:true,scheduler,pollMs:1250,clock:()=>now,vault,
      ...(service?{serviceIdle:()=>service.canStartBackground()}:{})});
  };
  const run=(op,opts)=>host.dispatch({op,...opts});
  const approve=async(op,opts)=>{const p=await run(op,opts);assert(p.token);return run("confirm",{token:p.token})};
  async function foregroundRound(){
    const view={guard(){},blocked:()=>false,id:randomUUID,foreground:()=>true,sensitive:()=>false};
    const canvas={action:"canvas",template:2};
    const token=await service.handle({...canvas,event:"begin"},view);
    const initial=await run("growth");
    assert.equal(initial.policy.remaining,2);
    assert.equal(initial.available,12);
    assert.equal((await run("tick")).idle,true);
    assert.equal((await service.handle({...canvas,event:"cancel",operationId:token.operationId},view)).ok,true);
    const flight=run("tick");
    // Observe the real scheduled job twice. Neither read may stop it.
    // Avoid an unhandled rejection if worker startup fails during the wait.
    flight.catch(()=>{});
    try{
      await wait(400);
      assert.equal((await run("growth")).background,"training");
      await wait(16000);
      assert.equal((await run("growth")).background,"training");
      const t=performance.now();
      const result=await service.handle({action:"plan",text:"帮我做一个去重、排序并编号的清单工具"},view);
      const responseMs=performance.now()-t;
      assert.equal(result.ok,true);
      assert.equal(result.recipe,"list");
      assert.equal(result.serviceTurn.scene,"plan");
      assert.equal((await flight).deferred,true);
      const yieldedMs=performance.now()-t;
      const current=await run("growth");
      assert.equal(current.background,undefined);
      assert.equal(current.runs.length,0);
      assert.equal(current.available,initial.available);
      assert.equal(current.policy.remaining,initial.policy.remaining);
      assert.equal(current.policy.deferrals,1);
      assert.equal(current.policy.retryAt,now+60000);
      assert.equal((await run("versions")).selected,"");
      assert.equal((await run("tick")).idle,true);
      assert.deepEqual(fs.readdirSync(adapterDir),[]);
      console.log(JSON.stringify({interrupted:true,responseMs,yieldedMs,firstBy:result.serviceTurn.firstMs,
        withinFirst:result.serviceTurn.withinFirst,retryInMs:current.policy.retryAt-now,remaining:current.policy.remaining}));
      now=current.policy.retryAt;
    }finally{
      service.reset();
      if((await run("growth").catch(()=>null))?.background)host.foregroundDemand();
      await flight.catch(()=>{});
    }
  }
  async function complete(n){
    const end=Date.now()+670000;
    while(Date.now()<end){
      await wait(600);
      let state;
      try{state=await run("growth")}catch(e){if(e.message.includes("上一项操作"))continue;throw e}
      if(state.runs.length<n&&state.policy?.enabled)continue;
      const row=state.runs[0];
      console.log(JSON.stringify({n,policy:state.policy,row}));
      assert.equal(state.runs.length,n);assert(row.automatic&&row.approved&&row.activated);
      const selection=await run("versions");
      assert.equal(selection.selected,row.id);assert.equal(row.probes,3);
      const filename=path.join(adapterDir,row.id,"adapter_model.safetensors");
      const report=JSON.parse(fs.readFileSync(path.join(adapterDir,row.id,"report.json")));
      assert.equal(report.adapterSha256,createHash("sha256").update(fs.readFileSync(filename)).digest("hex"));
      assert(report.checks.frozen&&report.parameters>0&&report.metrics.heldout.count===2);
      assert.equal(report.generation,n);
      console.log(JSON.stringify({id:row.id,base:report.base,weights:report.adapterSha256,parameters:report.parameters,peakMiB:report.peakMiB,device:report.device}));
      return report;
    }
    throw Error("训练超时");
  }
  try{
    fs.mkdirSync(adapterDir);
    start(!exerciseForeground);
    await approve("settings",{learn:true,level:3});
    await approve("correction",{samples:anchors,holdout:true});
    await approve("correction",{samples:[...first,...second]});
    await approve("learningPolicy",{enabled:true,activate:true,threshold:6,rounds:2,hours:1});
    if(service)await foregroundRound();
    start();
    const one=await complete(1);
    assert.equal((await run("growth")).available,6);
    assert.equal((await run("growth")).policy.remaining,1);
    await wait(1600);
    assert.equal((await run("growth")).runs.length,1);
    now+=3600001;
    start();
    const two=await complete(2);
    assert.equal(two.parent,one.id);assert.equal(two.base,one.base);assert.notEqual(one.adapterSha256,two.adapterSha256);
    assert.equal((await run("growth")).policy.remaining,0);
    assert.equal((await run("growth")).available,0);
    assert.equal((await run("growth")).policy.enabled,false);
    start();
    const q="请给我一个轻松的周末活动建议，只写一句。";
    const response=await run("ask",{text:q});
    assert(response.response&&!response.via);
    const live=await run("runtime");
    assert.match(live.model,/LoRA/);
    console.log(JSON.stringify({live,response:response.response.slice(0,100)}));
    assert.equal((await approve("rollbackTraining")).selected,one.id);
    assert.equal((await run("growth")).policy,null);
    assert.equal((await approve("rollbackTraining")).selected,"");
    start();
    await run("ask",{text:"阿拉伯数字回答 1 加 1 等于几。"});
    const base=await run("runtime");
    assert(base.model&&!base.model.includes("LoRA"));
    assert.equal((await run("versions")).selected,"");
    console.log(JSON.stringify({rolledBackTo:[one.id,"base"],base,passed:true}));
  }finally{
    service?.reset();host?.close();
    assert.equal(fs.realpathSync.native(directory),directory);
    assert.equal(path.dirname(directory),temp);
    assert.match(path.basename(directory),/^dongbean-train7-[\w-]{6}$/);
    fs.rmSync(directory,{recursive:true,maxRetries:4,retryDelay:200});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
