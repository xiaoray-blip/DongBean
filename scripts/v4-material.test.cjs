"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],
  platform:"node",bundle:true,format:"cjs",external:["*?worker&inline"],write:false}).outputFiles[0].text;
function setup(t) {
  const mod={exports:{}};
  new Function("module","require",bundle)(mod,require);
  const service=mod.exports.createServiceAgent();
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,changed:true,items:[]})};
  return {host,service,send:request=>service.handle(request,host)};
}

function moduleScene(t){
  const {host,service,send}=setup(t),taskId=randomUUID(),log=[];
  const settings={enabled:true,persistent:true,paused:false,level:4,actions:{}};
  host.sensitive=require("../electron/feedbackCenter.cjs").privateText;
  host.feedback=async req=>{log.push(req);return {enabled:true,items:[],platform:structuredClone(settings)}};
  return {host,service,call:(event,args={})=>send({action:"platform",event,taskId,...args}),
    send,settings,log,latest:()=>service.activity().find(a=>a.scene==="module")};
}
function material(d,text="alpha\nbeta\nalpha"){
  return {version:d.version,inputs:{[d.fields[0].id]:text}};
}

test("资源编辑器单次免记录比较保留模块，真实私密切换撤销旧模块",async t=>{
  const {send,call,host,latest}=moduleScene(t);
  const {design}=await call("design",{goal:"按行拆分"});
  const task={action:"execute",kind:"compare",left:"姓名,数量\n甲,7",right:"姓名,数量\n甲,5",quiet:true};
  const before=latest();
  const cmp=await send(task);
  assert.equal(cmp.verified,true);assert.equal(cmp.session,"");
  assert.deepEqual(latest(),before);
  assert.equal((await call("run",material(design))).verified,true);
  host.blocked=()=>true;
  await send(task);
  host.blocked=()=>false;
  await assert.rejects(call("run",material(design)),/已更改|结束/);
  assert.equal(latest(),undefined);
});

test("活动目标跟随编辑、采纳和撤销，暂停运行不重建活动",async t=>{
  const {call,latest,settings}=moduleScene(t);
  const {design:a}=await call("design",{goal:"按行拆分"});
  const first=await call("run",material(a));
  const goalA=latest().goal;
  assert.ok(first.suggestion);
  const {design:b}=await call("next",{version:a.version,suggestionId:first.suggestion.id});
  assert.equal(latest().goal,goalA);
  const {design:c}=await call("revise",{version:b.version,design:b});
  assert.notEqual(latest().goal,goalA);
  const run=await call("run",material(c));
  assert.equal(run.cycle.evaluation.goalVersion,latest().goal);
  const {design:d}=await call("undo",{version:c.version});
  assert.equal(latest().goal,goalA);
  assert.equal((await call("run",material(d))).cycle.evaluation.goalVersion,latest().goal);
  settings.paused=true;
  await call("pause",{version:d.version});
  assert.equal(latest(),undefined);
  const paused=await call("run",material(d));
  assert.equal(paused.cycle.evaluation,undefined);
  assert.equal(latest(),undefined);
});

test("材料命中敏感规则后只做显式本地计算，预计算、试算、学习与反馈均静止",async t=>{
  const {call,latest,log,host}=moduleScene(t);
  const {design:d}=await call("design",{goal:"按行拆分"});
  const request=material(d,"token: SYNTHETIC_A\ntoken: SYNTHETIC_A\nlast");
  assert.equal(host.sensitive(Object.values(request.inputs)[0]),true);
  assert.equal((await call("precompute",request)).accepted,false);
  log.length=0;
  for(let i=0;i<2;i++){
    const r=await call("run",request);
    assert.equal(r.verified,true);assert.ok(r.outputs);
    assert.equal(r.cycle.reused,0);assert.equal(r.cycle.matched,0);
    for(const key of ["inventory","runId","evaluation","canStudy","researchUse"])assert.equal(r.cycle[key],undefined,key);
    assert.equal(r.suggestion,undefined);assert.equal(r.assessment,undefined);
    assert.notEqual(latest()?.action,"task");
  }
  assert.equal(log.length,0);
  assert.equal((await call("inspect",{version:d.version})).cycle,undefined);
  const clean=await call("run",material(d));
  assert.equal(clean.verified,true);assert.ok(clean.cycle.runId);
  assert.equal((await call("run",material(d))).cycle.reused,1);
});

const field=(id,label)=>({id,label,type:"textarea",required:true});
test("重复记录逐行检查，分散在不同字段的合成敏感值也不保留",async t=>{
  const {call,host,log}=moduleScene(t);
  const design={version:1,title:"记录",summary:"合成表格",repeat:true,fields:[field("a","项目"),field("b","标记")],
    steps:[{id:"one",op:"local.record",from:["a","b"],label:"记录"}],
    views:[{id:"v",label:"表格",type:"table",from:"one"}]};
  host.platform={load:async()=>design};
  const d=(await call("load",{moduleId:randomUUID()})).design;
  host.sensitive=s=>s.includes("secret")||s.includes("mark\npart");
  log.length=0;
  for(const row of [{a:"other",b:"secret"},{a:"mark",b:"part"}]){
    const r=await call("run",{version:d.version,rows:[{a:"plain",b:"one"},row]});
    assert.equal(r.verified,true);
    assert.equal(r.cycle.evaluation,undefined);
    assert.equal(r.cycle.reused,0);
  }
  assert.equal(log.length,0);
});

test("T4 仅预备端口时保留真实执行窗口，不能令同一沙箱操作第二次超时",async t=>{
  const {call,host}=moduleScene(t);
  let now=0;
  t.mock.method(performance,"now",()=>now);
  t.mock.timers.enable({apis:["setTimeout"]});
  const cap={id:"host.use.synthetic",op:"use",label:"合成文本工具",domain:"tools",available:true,
    input:"text",output:"text",permission:"sandbox",description:"仅合成端口"};
  const design={version:1,title:"合成文本",summary:"合成端口调用",fields:[field("a","输入")],
    steps:[{id:"result",op:cap.id,from:["a"],label:"读取"}],
    views:[{id:"v",label:"输出",type:"text",from:"result"}]};
  host.platform={inventory:async()=>[cap],load:async()=>design,run:async(id,input)=>{now+=795;return input[0]}};
  const {design:d}=await call("load",{moduleId:randomUUID()});
  const cold=await call("run",material(d,"first"));
  assert.equal(cold.verified,true);
  t.mock.timers.tick(40);await Promise.resolve();
  const ready=await call("run",material(d,"second"));
  assert.equal(ready.cycle.prepared,true);
  assert.equal(ready.cycle.matched,0);
  assert.equal(ready.cycle.finishMs,cold.cycle.finishMs);
  assert.equal(ready.verified,true);
  assert.equal(ready.cycle.elapsedMs,795);
});

test("TP0 在另一入口暂停后，已有的预计算与正式缓存都不得再命中一次",async t=>{
  for(const preview of [true,false]){
    const {settings,call,log}=moduleScene(t);
    const {design:d}=await call("design",{goal:"按行拆分"});
    const input=material(d);
    if(preview){
      assert.equal((await call("precompute",input)).accepted,true);
      await delay(120);
    }else assert.equal((await call("run",input)).verified,true);
    settings.paused=true;
    log.length=0;
    const r=await call("run",input);
    assert.equal(r.verified,true);
    assert.equal(r.cycle.matched,0);
    assert.equal(r.cycle.reused,0);
    assert.equal(r.cycle.evaluation,undefined);
    assert.equal(r.suggestion,undefined);
    assert.ok(log.length>0&&log.every(a=>a.event==="read"));
    settings.paused=false;
    await call("resume",{version:d.version});
    assert.equal((await call("run",input)).cycle.reused,0);
    assert.equal((await call("run",input)).cycle.reused,1);
  }
});

test("T4 旧授权状态不可读时不复用、不保留和不补写，仍在预算内完成显式计算",async t=>{
  const {call,host}=moduleScene(t);
  const {design:d}=await call("design",{goal:"按行拆分"});
  const input=material(d);
  assert.equal((await call("run",input)).verified,true);
  const log=[],saved=host.feedback,late=Promise.withResolvers();
  host.feedback=async req=>{log.push(req.event);return late.promise};
  const r=await call("run",input);
  assert.equal(r.verified,true);
  assert.equal(r.cycle.reused,0);
  assert.equal(r.cycle.evaluation,undefined);
  assert.equal(r.cycle.firstWithinBudget,true);
  assert.deepEqual(log,["read"]);
  host.feedback=saved;
  late.resolve(await saved({event:"read"}));
  assert.equal((await call("run",input)).cycle.reused,0);
  assert.equal((await call("run",input)).cycle.reused,1);
});

test("V6 敏感材料不交给扩展，失败后不留下行为或试验",async t=>{
  const {call,host,log}=moduleScene(t);
  const cap={id:"host.use.synthetic",op:"use",label:"合成文本工具",domain:"tools",available:true,
    input:"text",output:"text",permission:"sandbox",description:"仅合成端口"};
  const design={version:1,title:"合成文本",summary:"合成端口调用",fields:[field("a","输入")],
    steps:[{id:"result",op:cap.id,from:["a"],label:"读取"}],
    views:[{id:"v",label:"输出",type:"text",from:"result"}]};
  let calls=0;
  host.platform={inventory:async()=>[cap],load:async()=>design,run:async(id,input)=>{calls++;return input[0]}};
  const {design:d}=await call("load",{moduleId:randomUUID()});
  const r=await call("run",material(d,"token: SYNTHETIC_A"));
  assert.equal(r.ok,false);
  assert.equal(calls,0);
  assert.equal(log.length,0);
  assert.doesNotMatch(JSON.stringify(r),/SYNTHETIC_A/);
});
