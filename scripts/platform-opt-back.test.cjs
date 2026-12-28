"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const child=require("node:child_process"),{PassThrough}=require("node:stream"),{EventEmitter}=require("node:events");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");
const {capabilities39}=require("../release/engine/core.cjs");
const packets=[];
let openEngine,oldPython;
const sample={version:1,title:"整理清单",summary:"提取不重复的行",fields:[{id:"f",label:"输入材料",type:"textarea",required:true}],
  steps:[{id:"s",label:"去重",op:"local.unique",from:["f"]}],views:[{id:"v",label:"清单",type:"list",from:"s"}]};
before(()=>{
  oldPython=process.env.DONGBEAN_PYTHON;
  process.env.DONGBEAN_PYTHON=process.execPath;
  const original=child.spawn;
  child.spawn=(_bin,args,options)=>{
    assert.equal(path.basename(args.at(-1)),"worker.py");
    assert.equal(options.env.HF_HUB_OFFLINE,"1");
    const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
    p.kill=()=>{p.killed=true;p.stdout.end();p.stdin.end()};
    p.stdin.on("data",line=>{
      const {id,messages}=JSON.parse(line.toString());
      packets.push(messages);
      p.stdout.write(JSON.stringify({id,type:"chunk",text:JSON.stringify(sample)})+"\n");
      p.stdout.write(JSON.stringify({id,type:"done"})+"\n");
    });
    return p;
  };
  try{({openEngine}=require("../release/engine/engine.cjs"))}finally{child.spawn=original}
});
after(()=>{
  if(oldPython===undefined)delete process.env.DONGBEAN_PYTHON;
  else process.env.DONGBEAN_PYTHON=oldPython;
});
const options={enabled:true,habits:true,memory:true,includePreferences:false};
const app={v:1,name:"演示转换",version:1,steps:[{kind:"upper"}],stateful:false,tests:[{input:"a",expected:"A"}]};
const signal=()=>new AbortController().signal;
async function fixture(t){
  const tmp=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(tmp,"dongbean-platform-"));
  const dir=()=>fs.mkdtempSync(path.join(root,"test-"));
  const approvals=[];
  let now=new Date(2026,3,12,10).valueOf(),approve=()=>true,engine,routed=0;
  const settings={vault:{directory:dir(),password:randomUUID()},adapterDir:dir(),modelDir:dir(),clock:()=>now,
    approveDesktop:async(kind,p)=>{approvals.push({kind,p});return approve(kind,p)},
    routeModel:async()=>{routed++;throw Error("禁止联网")}};
  function reopen(){engine?.close();engine=openEngine(settings)}
  reopen();
  t.after(()=>{
    engine.close();
    assert.equal(routed,0);
    assert.equal(path.dirname(fs.realpathSync.native(root)),tmp);
    assert.match(path.basename(root),/^dongbean-platform-[\w-]{6}$/);
    fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:160});
  });
  const run=(op,args)=>engine.dispatch({op,...args});
  const accept=async(op,args)=>run("confirm",{token:(await run(op,args)).token});
  const feedback=req=>engine.feedbackCenter(req);
  const send=(action,args)=>feedback({action,...args});
  const host=()=>({id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback,platform:engine.platform});
  const agent=createServiceAgent();
  const request=(event,args)=>agent.handle({action:"platform",event,...args},host());
  await accept("settings",{learn:true,needs:true,level:3});
  return {approvals,run,accept,request,send,allow:fn=>approve=fn,reopen,next:days=>now+=days*86400000,
    get bridge(){return engine.platform},catalog:()=>engine.platform.inventory({signal:signal()}),
    apply:(id,values)=>engine.platform.run(id,values,{signal:signal()})};
}
test("真实目录、启用的软件、隔离工坊和资料库经过原生单次确认，失效条目不可运行",async t=>{
  const f=await fixture(t),taskId=randomUUID();
  const {catalog}=await f.request("catalog",{taskId});
  assert.deepEqual(new Set(catalog.map(c=>c.op)),new Set(Object.keys(capabilities39)));
  assert.ok(catalog.find(c=>c.op==="stop"&&!c.available));
  assert.ok(catalog.find(c=>c.id==="local.fit"&&c.available));
  const {id}=await f.accept("importSoftware",{app});
  const cap=(await f.catalog()).find(c=>c.op==="useSoftware");
  assert.equal(cap.label,app.name);
  assert.equal(await f.apply(cap.id,["aBc"]),"ABC");
  f.allow(()=>false);
  await assert.rejects(f.apply(cap.id,["secret"]),/取消/);
  await assert.rejects(f.apply("engine.stop",[]));
  f.allow(()=>true);
  await f.accept("disableSoftware",{id});
  await assert.rejects(f.apply(cap.id,["aBc"]));
  const tool={name:"三倍",description:"样例",code:"return String(Number(input)*3)",
    fields:[{kind:"lines",label:"数字",value:"4"}],tests:[{input:"4",expected:"12"}]};
  const gate=await f.accept("loadTool",{json:JSON.stringify({format:"dongbean.tool/1",tool})});
  await f.run("confirm",{token:gate.token});
  const skill=(await f.catalog()).find(c=>c.op==="use");
  assert.equal(await f.apply(skill.id,["12"]),"36");
  assert.equal(f.approvals.at(-1).p.audit.join(""),tool.code);
  await f.accept("resource",{name:"合成样例",text:"数据批次合成甲"});
  const list=await f.catalog();
  assert.doesNotMatch(JSON.stringify(list),/数据批次合成甲|合成样例|String\(Number/);
  assert.equal(await f.apply(list.find(x=>x.op==="search").id,["批次"]),"合成样例");
  assert.equal(await f.apply(list.find(x=>x.op==="read").id,["合成样例"]),"数据批次合成甲");
});
test("授权前不持久化，跨任务证据按领域和类型汇总，重复、撤销、暂停和过期互不串用",async t=>{
  const f=await fixture(t);
  const record=(event,patch)=>f.send("platformSignals",{agent:true,domain:"software",code:"useSoftware",
    capability:"host.useSoftware.0123456789abcdef0123456789abcdef",
    input:"text",output:"text",event,...patch});
  const status=()=>f.send("status");
  await f.send("configure",options);
  assert.equal((await record("complete",{token:randomUUID()})).platform.persistent,false);
  await f.send("configure",{...options,platformMemory:true});
  assert.match(f.approvals.at(-1).p.notice,/工作模块记忆/);
  const token=randomUUID();
  assert.ok((await record("complete",{token})).changed);
  assert.equal((await record("complete",{token})).changed,false);
  assert.deepEqual((await record("read",{output:"table"})).platform.actions,{});
  const row=async()=> (await record("read")).platform.actions.useSoftware;
  assert.equal((await row()).accepted,1);
  f.next(1);f.reopen();
  const token2=randomUUID();
  await record("failed",{token:token2});
  assert.deepEqual(await row(),{accepted:1,dismissed:0,failed:1,days:2});
  assert.equal((await record("undo",{token})).changed,false);
  assert.ok((await record("undo",{token:token2})).changed);
  assert.equal((await row()).failed,0);
  await record("dismissed",{token:randomUUID()});
  assert.equal((await row()).dismissed,1);
  await record("pause");
  assert.equal((await record("complete",{token:randomUUID()})).changed,false);
  assert.equal((await status()).platformPreferences[0].paused,true);
  await record("resume");
  await assert.rejects(record("complete",{code:"stop",token:randomUUID()}));
  await assert.rejects(record("complete",{text:"不属于证据的原文",token:randomUUID()}));
  await f.send("forget",{key:"platform:software"});
  assert.equal(await row(),undefined);
  await record("complete",{token:randomUUID()});f.next(30);
  assert.equal(await row(),undefined);
  await record("complete",{token:randomUUID()});
  await f.send("configure",{...options,platformMemory:false});
  await f.send("configure",{...options,platformMemory:true});
  assert.deepEqual((await status()).platformPreferences,[]);
});
test("加密档案只保留经核对的结构，拒绝、取消与忘记不留下输入或结果",async t=>{
  const f=await fixture(t);
  const id=(await f.bridge.save({...sample,inputs:{f:"SYNTHETIC"},source:"SYNTHETIC",outputs:{s:"SYNTHETIC"}})).id;
  f.reopen();
  assert.deepEqual(await f.bridge.load(id),sample);
  assert.equal((await f.bridge.list()).length,1);
  await assert.rejects(f.bridge.save({...sample,title:"https://example.invalid"}));
  f.allow(()=>false);
  await assert.rejects(f.bridge.forget(id));
  const abort=new AbortController();
  f.allow(()=>{abort.abort();return true});
  await assert.rejects(f.bridge.save(sample,abort.signal));
  f.allow(()=>true);
  assert.equal((await f.bridge.list()).length,1);
  await f.bridge.forget(id);
  f.reopen();assert.deepEqual(await f.bridge.list(),[]);
  const selection={...sample,fields:[{...sample.fields[0],type:"select",options:["第一组","另一组"]}]};
  const saved=await f.bridge.save(selection);
  f.reopen();assert.deepEqual(await f.bridge.load(saved.id),selection);
});
test("本机规划仅在主动授权后向本机基座发送本轮目标和公开端口，拒绝材料和个人工具名称",async t=>{
  const f=await fixture(t);
  await f.accept("importSoftware",{app});
  const goal="制作工作模块，依次保留每类项目首次出现的那一条";
  const {catalog}=await f.request("catalog",{taskId:randomUUID()});
  const start=packets.length;
  await f.request("design",{taskId:randomUUID(),goal,source:"HIDDEN-SOURCE"});
  assert.equal(packets.length,start);
  const p=await f.request("design",{taskId:randomUUID(),allowLocalModel:true,goal,source:"HIDDEN-SOURCE"});
  assert.equal(packets.length,start+1);
  assert.equal(p.design.title,sample.title);
  const raw=packets.at(-1)[1].content;
  assert.doesNotMatch(raw,/演示转换|host\.|engine\.|HIDDEN-SOURCE/);
  const prompt=JSON.parse(raw);
  assert.equal(prompt.goal,goal);
  assert.ok(prompt.operations.some(x=>x[0]==="local.fit"));
  assert.equal(f.approvals.at(-1).kind,"platformPlan");
  for(const text of ["访问 https://example.invalid","调用演示转换","正文\n材料","密码是甲","材料：任意合成数据"])
    assert.equal(await f.bridge.propose(text,catalog,signal()),undefined);
  f.allow(()=>false);await assert.rejects(f.bridge.propose(goal,catalog,signal()));
  assert.equal(packets.length,start+1);
});

function signalRequest(c,event="read",extra={}){
  return {agent:true,domain:c.domain,code:c.op,input:c.input,output:c.output,capability:c.id,
    event,...(event==="read"?{}:{token:randomUUID()}),...extra};
}
const memoryFor=async(f,c)=>
  (await f.send("platformSignals",signalRequest(c))).platform.actions[c.op];

test("同类别同端口的两个实际软件独立归因，批准、拒绝、升级与重启都不会串用",async t=>{
  const f=await fixture(t);
  await f.send("configure",{...options,platformMemory:true});
  const other={...app,name:"另一转换",steps:[{kind:"lower"}],tests:[{input:"A",expected:"a"}]};
  const first=await f.accept("importSoftware",{app});
  await f.accept("importSoftware",{app:other});
  const taskId=randomUUID(),request=(event,args)=>f.request(event,{taskId,...args});
  const {design,catalog}=await request("design",{goal:"搭个工作模块，使用演示转换"});
  const a=catalog.find(c=>c.label===app.name),b=catalog.find(c=>c.label===other.name);
  assert.ok(a&&b&&a.id!==b.id&&a.op===b.op&&a.input===b.input&&a.output===b.output);
  assert.deepEqual(design.steps.map(s=>s.op),[a.id]);
  const output=await request("run",{version:design.version,inputs:{[design.fields[0].id]:"abC"}});
  assert.equal(output.outputs[design.steps[0].id],"ABC");
  assert.ok(!output.suggestion?.label.includes(b.label));
  assert.equal((await memoryFor(f,a)).accepted,1);
  assert.equal(await memoryFor(f,b),undefined);
  const rejected=signalRequest(b,"dismissed");
  await f.send("platformSignals",rejected);
  assert.equal((await memoryFor(f,a)).dismissed,0);
  assert.equal((await memoryFor(f,b)).dismissed,1);
  assert.equal((await f.send("platformSignals",signalRequest(a,"undo",{token:rejected.token}))).changed,false);
  f.reopen();
  assert.equal((await memoryFor(f,a)).accepted,1);
  assert.equal((await memoryFor(f,b)).dismissed,1);
  await f.accept("importSoftware",{id:first.id,app:{...app,version:2}});
  const updated=(await f.catalog()).find(c=>c.label===app.name);
  assert.notEqual(updated.id,a.id);
  assert.equal(await memoryFor(f,updated),undefined);
  await f.send("forget",{key:"platform:software"});
  assert.equal(await memoryFor(f,a),undefined);
  assert.equal(await memoryFor(f,b),undefined);
});
test("大写、排序和去重逐项计入。多次重放同一采纳后撤销，恢复原证据且不再提示同一项",async t=>{
  const f=await fixture(t);
  await f.send("configure",{...options,platformMemory:true});
  const taskId=randomUUID(),request=(event,args)=>f.request(event,{taskId,...args});
  const {design,catalog}=await request("design",{goal:"帮我搭个工作模块，把多行内容换成大写。"});
  const get=id=>catalog.find(c=>c.id==="local."+id);
  const run=d=>request("run",{version:d.version,inputs:{[d.fields[0].id]:"x\nb\nx"}});
  const one=await run(design);
  assert.equal((await memoryFor(f,get("upper"))).accepted,1);
  assert.equal(await memoryFor(f,get("lower")),undefined);
  assert.equal(await memoryFor(f,get("sort")),undefined);
  assert.equal(await memoryFor(f,get("unique")),undefined);
  const {design:next}=await request("next",{version:design.version,suggestionId:one.suggestion.id});
  assert.equal(next.steps.at(-1).op,"local.unique");
  await run(next);await run(next);
  assert.equal((await memoryFor(f,get("unique"))).accepted,1);
  const counts=async()=>(await f.send("status")).platformPreferences.find(x=>x.domain==="workflow");
  assert.equal((await counts()).accepted,2);
  const {design:restored}=await request("undo",{version:next.version});
  assert.equal((await counts()).accepted,1);
  assert.equal(await memoryFor(f,get("unique")),undefined);
  const again=await run(restored);
  assert.notEqual(again.suggestion?.label,one.suggestion.label);
  const updated=await request("design",{goal:"依次转换为大写、排序、去重"});
  assert.deepEqual(updated.design.steps.map(s=>s.op),["local.upper","local.sort","local.unique"]);
  assert.equal((await run(updated.design)).verified,true);
  assert.equal((await counts()).accepted,3);
  for(const id of ["upper","sort","unique"])assert.equal((await memoryFor(f,get(id))).accepted,1);
});
test("收起同一建议后当前任务不重提，仅明确拒绝影响新任务，目标可改变",async t=>{
  const f=await fixture(t);
  await f.send("configure",{...options,platformMemory:true});
  const goal="帮我搭个工作模块，把多行内容换成大写。";
  async function start(){
    const taskId=randomUUID(),{design,catalog}=await f.request("design",{taskId,goal});
    const version=design.version;
    const run=()=>f.request("run",{taskId,version,inputs:{[design.fields[0].id]:"x\nb\nx"}});
    return {taskId,version,run,catalog,unique:catalog.find(c=>c.id==="local.unique")};
  }
  const first=await start(),{suggestion}=await first.run();
  assert.ok(suggestion);
  await f.request("complete",{taskId:first.taskId,version:first.version});
  assert.notEqual((await first.run()).suggestion?.label,suggestion.label);
  assert.equal(await memoryFor(f,first.unique),undefined);
  f.next(1);
  const second=await start(),offer=(await second.run()).suggestion;
  assert.equal(offer.label,suggestion.label);
  await f.request("dismiss",{taskId:second.taskId,version:second.version,suggestionId:offer.id});
  assert.equal((await memoryFor(f,first.unique)).dismissed,1);
  f.next(1);
  const third=await start(),after=await third.run();
  assert.notEqual(after.suggestion?.label,suggestion.label);
  assert.equal((await memoryFor(f,first.unique)).dismissed,1);
  assert.equal((await memoryFor(f,third.catalog.find(c=>c.id==="local.upper"))).accepted,3);
});
test("旧版混合证据不能归给任何适配器，确认新用途后只保留原分类暂停，无名称和原始标识",async()=>{
  const data={paused:false,examples:[]};
  let approvals=0;
  const center=require("../electron/feedbackCenter.cjs").create({data,persistence:true,capabilities:capabilities39,
    now:()=>Date.UTC(2026,3,12),context:()=>({learningAllowed:true,needsAllowed:true,level:3}),
    save(){},approve:async()=>{approvals++}});
  const send=(action,req)=>center.handle({action,...req});
  await send("configure",options);
  const c={id:"host.useSoftware.0123456789abcdef0123456789abcdef",op:"useSoftware",domain:"software",
    label:"本机私有合成名",input:"text",output:"text"};
  const day=require("../electron/serviceExperience.cjs").dayOf(Date.UTC(2026,3,12));
  data.feedback.platformMemory=true;
  data.feedback.platformHistory={purpose:1,rows:{software:{paused:true,rows:{"useSoftware:text:text":{[day]:"complete"}}}}};
  const read=async()=> (await send("platformSignals",signalRequest(c))).platform;
  assert.deepEqual((await read()).actions,{});
  assert.equal((await read()).persistent,false);
  await send("configure",options);
  assert.equal((await read()).paused,true);
  await send("configure",{...options,platformMemory:true});
  assert.equal(approvals,2);
  assert.equal((await read()).paused,true);
  await send("platformSignals",signalRequest(c,"resume"));
  assert.deepEqual((await read()).actions,{});
  const receipt=signalRequest(c,"complete");
  await send("platformSignals",receipt);
  assert.equal((await read()).actions[c.op].accepted,1);
  const raw=JSON.stringify(data.feedback.platformHistory);
  for(const value of [receipt.token,c.label,c.id,c.id.split(".").at(-1)])assert.ok(!raw.includes(value));
  await send("forget",{key:"platform:software"});
  assert.equal((await send("platformSignals",{...receipt,event:"undo"})).changed,false);
  assert.equal((await read()).paused,false);
  assert.deepEqual((await read()).actions,{});
});
