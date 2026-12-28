"use strict";
// The first case goes through the compiled service and a real, disposable
// local engine. All examples use synthetic workspaces. Never open a URL.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const root=process.env.DONGBEAN_TEST_ROOT||path.join(__dirname,"..");
const runtime=path.join(root,"release","engine");
const {openEngine}=require(path.join(runtime,"engine.cjs"));
const {createServiceAgent}=require(path.join(runtime,"serviceAgent.cjs"));
const normalized=items=>items.map(({id,...item})=>item);

test("O2→O4 已确认的阅读计划提前准备视频目录，完成上一步后首次命中且减少实际校验",async t=>{
  const temp=fs.realpathSync.native(os.tmpdir());
  const directory=fs.mkdtempSync(path.join(temp,"dongbean-flow-"));
  let modelCalls=0;
  const engine=openEngine({vault:{directory,password:randomUUID()},adapterDir:directory,
    clock:()=>new Date(2026,11,21,9,15).getTime(),approveDesktop:async()=>true,
    routeModel:async()=>{modelCalls++;throw Error("This flow must stay local")}});
  const agent=createServiceAgent();
  t.after(()=>{
    agent.reset();
    engine.close();
    assert.equal(fs.realpathSync.native(directory),directory);
    assert.equal(path.dirname(directory),temp);
    assert.match(path.basename(directory),/^dongbean-flow-[\w-]{6}$/);
    fs.rmSync(directory,{recursive:true,maxRetries:3});
  });
  const send=(op,args={})=>engine.dispatch({op,...args});
  const approve=async(op,args)=>send("confirm",{token:(await send(op,args)).token});
  const next=(s,op,args={})=>send(op,{sessionId:s.sessionId,turn:s.turn,...args});
  await approve("settings",{learn:true,needs:true,level:4});
  const answer=await next(await send("needStart"),"needAnswer",{text:"工作日 09:00 阅读资料，然后看视频"});
  const draft=await next(answer,"needDraft");
  const {board}=await send("confirm",{token:(await next(draft,"needApply")).token});
  await engine.feedbackCenter({action:"configure",enabled:true,habits:true,memory:true,includePreferences:false});
  const log=[];
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,
    read:op=>{log.push(op);return engine.serviceRead(op)},
    feedback:req=>{log.push(req.action);return engine.feedbackCenter(req)},
    resources:{checkpoint:()=>0,reset(){},async collect(req){log.push("collect");assert.ok(!req.apps&&!req.network);return {}}}};
  const offer=await agent.handle({action:"home",selected:[]},host);
  assert.equal(offer.priority,"study");
  assert.equal(offer.board,board);
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.deepEqual(log,["status","needContext","spaceRead","suggestions"]);
  const plan=(await send("status")).plans.find(p=>p.board===board);
  assert.equal(plan.next.kind,"library");
  assert.equal(plan.completed,0);
  assert.ok(!JSON.stringify(offer).includes(plan.next.key));
  await approve("finish",{plan:plan.id,key:plan.next.key});
  assert.equal((await send("status")).plans.find(p=>p.board===board).next.kind,"player");
  const Original=global.URL;
  let checks=0;
  global.URL=class extends Original{constructor(...args){super(...args);checks++}};
  t.after(()=>{global.URL=Original});
  const request={action:"resources",kind:"media",key:"media",apps:false,network:false};
  const warm=await agent.handle(request,host);
  const reused=checks;
  assert.equal(warm.serviceTurn.ready,false);
  assert.ok(warm.items.length>0&&warm.items.every(x=>x.source==="public"));
  assert.equal(warm.predictedPublicCount,warm.items.length);
  assert.equal(warm.preparedPublicCount,warm.items.length);
  assert.ok(!JSON.stringify(warm).includes(plan.id));
  const cold=await agent.handle({...request,refresh:true},host);
  const rebuilt=checks-reused;
  assert.equal(cold.predictedPublicCount,undefined);
  assert.equal(cold.preparedPublicCount,undefined);
  assert.deepEqual(normalized(cold.items),normalized(warm.items));
  assert.ok(!cold.items.some(a=>warm.items.some(b=>a.id===b.id)));
  assert.ok(reused>=warm.items.length&&rebuilt>reused);
  assert.equal(log.filter(x=>x==="collect").length,2);
  assert.equal(modelCalls,0);
  t.diagnostic(JSON.stringify({predicted:warm.predictedPublicCount,warmUrlChecks:reused,coldUrlChecks:rebuilt}));
});

// Keep the real scheduler and deadlines. Drive its idle turns individually so
// changes of state can be placed before/after a particular job deterministically.
const bundle=require("esbuild").buildSync({stdin:{resolveDir:path.resolve("src/lib"),
  contents:'export {createServiceAgent} from "./serviceAgent";export {finishStep,resumeStep} from "./workflows";export {ServiceScheduler} from "./service/cycle/scheduler";export {ResourcePreparation} from "./service/resourcePreparation";export {publicScope} from "./service/resourcePlan";'},
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
function scheduler(){
  const mod={exports:{}},idle=new Set(),jobs=[];
  new Function("module","exports","require","requestIdleCallback","cancelIdleCallback",bundle)(
    mod,mod.exports,require,fn=>{idle.add(fn);return fn},fn=>idle.delete(fn));
  const proto=mod.exports.ServiceScheduler.prototype;
  const defer=proto.defer;
  proto.defer=function(key,priority,work,until,discarded){
    jobs.push({key,priority,until});
    return defer.call(this,key,priority,work,until,discarded);
  };
  async function drain(){
    let count=0;
    while(idle.size){
      assert.ok(++count<10);
      const [fn]=idle;
      idle.delete(fn);
      fn({timeRemaining:()=>10});
      await new Promise(done=>setImmediate(done));
    }
  }
  return {...mod.exports,jobs,drain};
}
function fixture(t){
  const api=scheduler(),agent=api.createServiceAgent();
  t.after(()=>agent.reset());
  const state={visible:true,enabled:true,level:4,learn:true,locked:false,signals:{},
    memory:{enabled:true,items:[]},plan:{id:randomUUID(),board:randomUUID(),
      steps:["library","player","data"].map(kind=>({key:randomUUID(),cell:randomUUID(),kind,done:false}))}};
  const finish=()=>{state.plan=api.finishStep(state.plan,api.resumeStep(state.plan).key)};
  const host={guard(){},id:randomUUID,blocked:()=>false,foreground:()=>state.visible,sensitive:()=>false,
    async read(op){
      const {plan,enabled,level,learn,locked}=state;
      const {board,steps}=plan,next=api.resumeStep(plan);
      const flow={...plan,next,completed:steps.filter(s=>s.done).length,total:steps.length};
      if(op==="status")return {learn,level,boards:[{id:board}],slot:{id:board},plans:state.duplicate?[flow,flow]:[flow]};
      if(op==="needContext")return {enabled,level,current:{...flow,plan:state.other??plan.id}};
      assert.equal(op,"spaceRead");
      return {space:{current:board,locked:locked?[board]:[]}};
    },
    async feedback(req){
      if(req.action==="resourceSignals"){
        if(state.missing)throw Error("unavailable");
        return {enabled:true,resources:state.signals,version:0};
      }
      assert.equal(req.action,"suggestions");
      return state.memory;
    }};
  const send=req=>agent.handle(req,host);
  const home=(opts={})=>send({action:"home",selected:[],...opts});
  const request=(opts={})=>send({action:"resources",kind:"media",key:"flow",...opts});
  const stage=async()=>{
    await home();
    assert.deepEqual(api.jobs.map(j=>j.key),["resources:public"]);
    await api.drain();
    assert.deepEqual(api.jobs.map(j=>j.key),["resources:public","resources:successor"]);
  };
  return {agent,state,home,request,send,finish,stage,...api};
}
const decline={service:"media",positive:0,negative:1,confidence:1};
test("O2 仅用当前授权计划，手选、固定、拒绝、缺权、重复或不一致的上下文均不安排后继",async t=>{
  for(const mode of ["manual","selected","resume","preferred","negative","disabled","context","memory","level","locked","two","unknown","same","bad","duplicate"]){
    const f=fixture(t),s=f.state;
    const request={};
    if(mode==="manual")request.manual=["study","media"];
    if(mode==="selected")request.selected=["study"];
    if(mode==="resume")s.memory.resume="study";
    if(mode==="preferred")s.memory.preferredService="study";
    if(mode==="negative")s.memory.items=[decline];
    if(mode==="disabled")s.learn=false;
    if(mode==="context")s.enabled=false;
    if(mode==="memory")s.memory.enabled=false;
    if(mode==="level")s.level=1;
    if(mode==="locked")s.locked=true;
    if(mode==="two")s.duplicate=true;
    if(mode==="unknown")s.plan.steps[1].kind="unsupported";
    if(mode==="same")s.plan.steps[1].kind="pad";
    if(mode==="bad")s.other=randomUUID();
    if(mode==="duplicate")s.plan.steps[1].key=s.plan.steps[0].key;
    await f.home(request);
    await f.drain();
    assert.equal(f.jobs.filter(job=>job.key==="resources:successor").length,0,mode);
    f.agent.reset();
  }
});
test("O2→O4 保留当前项优先级与同一截止，按真实下一步回绕，跨首页刷新也仅命中一次",async t=>{
  const f=fixture(t);
  f.state.plan.steps=[f.state.plan.steps[1],f.state.plan.steps[2],f.state.plan.steps[0]];
  f.state.plan.resume=f.state.plan.steps[2].key;
  await f.stage();
  assert.deepEqual(f.jobs.map(job=>job.priority),[3,3]);
  assert.equal(f.jobs[0].until,f.jobs[1].until);
  const first=await f.request({kind:"study"});
  assert.ok(first.preparedPublicCount);
  assert.equal(first.predictedPublicCount,undefined);
  f.finish();
  assert.equal((await f.home()).priority,"media");
  await f.drain();
  const hit=await f.request({kind:"player"});
  assert.ok(hit.predictedPublicCount);
  await f.drain();
  const again=await f.request();
  assert.equal(again.predictedPublicCount,undefined);
  assert.ok(again.preparedPublicCount);
});
test("O2 只接受预测的精确完成状态，未经推进、换板换版、变更顺序、跳步及显式改题不复用",async t=>{
  for(const mode of ["early","board","plan","key","cell","order","kind","skipped","topic","different","refresh","apps","preview"]){
    const f=fixture(t);
    await f.stage();
    if(mode!=="early")f.finish();
    const p=f.state.plan,original=structuredClone(p),request={};
    if(mode==="board")p.board=randomUUID();
    if(mode==="plan")p.id=randomUUID();
    if(mode==="key")p.steps[2].key=randomUUID();
    if(mode==="cell")p.steps[0].cell=randomUUID();
    if(mode==="order")p.steps.reverse();
    if(mode==="kind")p.steps[2].kind="forge";
    if(mode==="skipped")p.steps[2].done=true;
    if(mode==="topic")request.text="Python";
    if(mode==="different")request.kind="compare";
    if(mode==="refresh")request.refresh=true;
    if(mode==="apps")request.apps=true;
    if(mode==="preview")request.catalogOnly=true;
    assert.equal((await f.request(request)).predictedPublicCount,undefined,mode);
    f.state.plan=original;
    if(mode==="early")f.finish();
    assert.equal((await f.request()).predictedPublicCount,undefined,mode);
    f.agent.reset();
  }
});
test("O2 预备中及命中前的撤权、上锁、拒绝、隐私、离开与重置均不能恢复旧预测",async t=>{
  for(const mode of ["before","hidden","after","learn","level","memory","negative","fixed","dismiss","item","missing","lock","privacy","leave","reset"]){
    const f=fixture(t),s=f.state;
    await f.home();
    if(mode==="before")f.agent.resetFeedback();
    if(mode==="hidden")s.visible=false;
    await f.drain();
    s.visible=true;
    if(mode==="leave"){await f.request({kind:"study"});f.agent.leaveResources("flow")}
    if(mode==="dismiss")assert.equal((await f.send({action:"outcome",kind:"media",event:"dismiss"})).recorded,true);
    if(mode==="privacy")await f.home({private:true});
    if(mode==="reset")f.agent.resetFeedback();
    f.finish();
    if(mode==="after")s.enabled=false;
    if(mode==="learn")s.learn=false;
    if(mode==="level")s.level=3;
    if(mode==="memory")s.memory.enabled=false;
    if(mode==="negative")s.memory.items=[decline];
    if(mode==="fixed")s.memory.resume="media";
    if(mode==="item")s.signals["player/public/media"]={dismissed:true};
    if(mode==="missing")s.missing=true;
    if(mode==="lock")s.locked=true;
    assert.equal((await f.request()).predictedPublicCount,undefined,mode);
    f.agent.reset();
  }
});
test("O4 迟到的后继工作和已撤销的读取票据不能写回，刷新不续五分钟有效期",()=>{
  const {ResourcePreparation,publicScope}=scheduler();
  const initial={task:"study",stamp:"a",following:{task:"media",stamp:"b"}};
  const scope={path:initial,allowed:()=>true},live={...scope,path:initial.following};
  const host={foreground:()=>true},access={guard(){},restricted:()=>false};
  for(const mode of ["late","aborted","withdraw","expired"]){
    let now=0;
    const jobs=[],queue={cancel(){},defer(key,priority,work){jobs.push(work)}};
    const preview=new ResourcePreparation(queue,()=>now),turn=preview.begin();
    preview.stage(turn,publicScope("study"),host,access,120,undefined,scope);
    assert.equal(jobs.length,1);
    const signal=new AbortController().signal;
    jobs[0](signal);
    assert.equal(jobs.length,2);
    if(mode==="late")now=120;
    jobs[1](mode==="aborted"?AbortSignal.abort():signal);
    if(mode==="expired"){
      now=299999;
      assert.ok(preview.match(preview.begin(),publicScope("media"),host,access,live,true));
      now++;
    }
    const ticket=preview.begin();
    if(mode==="withdraw")preview.withdrawForecast();
    assert.equal(preview.match(ticket,publicScope("media"),host,access,live),undefined,mode);
  }
});
