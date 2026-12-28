"use strict";
// Exercise the production service, task clock, competition and IPC handlers.
// The host, model and permission choices are in-memory synthetic fixtures.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {EventEmitter}=require("node:events");
const path=require("node:path");
const {buildSync}=require("esbuild");
const source=buildSync({
  stdin:{resolveDir:path.resolve(__dirname,"../src/lib/service"),loader:"ts",contents:[
    'export {createServiceAgent} from "../serviceAgent";',
    'export {Allocator} from "./adaptive/allocator";',
    'export {suites} from "./adaptive/assessment";',
    'export {suite as plan} from "./adaptive/plan";',
    'export {suite as resources} from "./adaptive/resources";',
    'export {makeServiceRecipe} from "./adaptive/programs";',
    'export {eventOf,isServiceControl} from "./cycle/ingress";',
    'export * as bridgeWait from "../../platform/bridgeWait";'
  ].join("\n")},bundle:true,platform:"node",format:"cjs",external:["*?worker&inline"],write:false
}).outputFiles[0].text;
function bundle(clock=performance){
  const mod={exports:{}};
  new Function("module","require","performance",source)(mod,require,clock);
  return mod.exports;
}
const api=bundle();
const programs={
  plan:{
    prepare:{read:["研读","通读","精读"],audit:["比照","核验","对照"],play:["试听","重听","复听"],draw:["勾勒","描绘","绘制"]},
    finish:{read:"study",audit:"compare",play:"media",draw:"board"}},
  resources:{prepare:{read:["guide","reference","practice"],build:["example","tool","guide"],
    audit:["data","example","tool"],play:["media","practice","guide"]},finish:3},
  board:{prepare:{palette:["#FFFFFF","#654321"],heights:[1,1.1]},finish:{scale:1.1,mirror:true,offset:[0]}},
  create:{prepare:[["trim","compact","unique"]],finish:["sort","number"]}
};
const commands={
  plan:()=>({action:"plan",text:"请研读讲义"}),
  resources:()=>({action:"resources",key:randomUUID(),kind:"compare",text:"图表 合成筛选条件"}),
  board:()=>({action:"composeBoard",preset:"tree",operationId:randomUUID()}),
  create:()=>({action:"execute",kind:"create",assist:true,text:" a\nb\na",rules:["trim","compact","unique","sort","number"]})
};
const hold=()=>new Promise(()=>{});
const score=(kind,receipt)=>({action:"adaptiveOutcome",kind,receipt});
const signal=()=>new AbortController().signal;
function fixture(t,lib=api,probe){
  const agent=lib.createServiceAgent(probe);
  t.after(()=>agent.reset());
  const calls=[],dialogs=[],reads=[],inspect=[];
  const state={version:1,enabled:true,foreground:true,budget:2,identity:"local-v1",source:"local",vote:"accepted"};
  const profile={persistent:true,paused:false,research:true,level:4,actions:{},
    researchSample:{accepted:3,dismissed:0,failed:0,days:3}};
  const ask=async(_system,input)=>{
    const {kind,phase}=JSON.parse(input);
    calls.push({kind,phase});
    const suite=lib.suites[kind]??lib[kind];
    if(phase==="program"){
      if(state.fault==="transport")throw Error("disconnected");
      return JSON.stringify(state.program??programs[kind]);
    }
    return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>
      [k,state.weak===k?[]:[suite[k].easy[1],suite[k].hard[1]]])));
  };
  const host={id:randomUUID,sensitive:()=>false,guard(){},blocked:()=>!!state.blocked,
    foreground:()=>state.foreground,read:async()=>({}),
    feedback:async q=>{
      reads.push(q);
      return {enabled:state.enabled,items:[],changed:true,version:state.version,resources:{},platform:structuredClone(profile)};
    },
    resources:{checkpoint:()=>0,reset(){},collect:async()=>({index:["练习","手册","公开数据"].map((word,i)=>
      ({title:"合成样本"+word,url:"https://fixture.example.invalid/"+i,detail:"数据分析 图表实例"}))})},
    assess:async engine=>{
      inspect.push(engine);
      const identity=state.identity;
      return {identity,source:state.source,budget:state.budget,ask,
        current:async()=>identity===state.identity&&state.current!==false};
    },
    rateDecision:async(kind,token)=>{dialogs.push(kind);token.throwIfAborted();return state.vote}
  };
  const send=req=>agent.handle(req,host);
  const report=async kind=>(await send({action:"capabilities"})).reports.find(r=>r.kind===kind)?.allocation;
  const run=async()=>{
    const taskId=randomUUID();
    const invoke=(event,args)=>send({action:"platform",taskId,event,...args});
    const {design}=await invoke("design",{goal:"逐行去重"});
    const execute=()=>invoke("run",{version:design.version,inputs:{[design.fields[0].id]:"a\nb\na"}});
    return {invoke,execute,design};
  };
  return {agent,host,state,calls,reads,dialogs,inspect,send,report,run,ask};
}

for(const kind of ["board","resources","plan"]){
  test("V5–V7 "+kind+" 仅最新前台交付可显式评价一次，验收不代替用户选择",async t=>{
    const f=fixture(t);
    const first=await f.send(commands[kind]());
    const fresh=await f.send(commands[kind]());
    const {candidateId,feedbackId}=fresh.allocation;
    assert.ok(candidateId&&feedbackId&&feedbackId!==candidateId);
    assert.equal(candidateId,first.allocation.candidateId);
    assert.notEqual(feedbackId,first.allocation.feedbackId);
    assert.equal(fresh.serviceTurn.ready,true);
    assert.equal(fresh.serviceTurn.outcome,"unknown");
    assert.equal(f.calls.length,2);
    const initial=await f.report(kind);
    assert.equal(initial.feedbackId,undefined);
    assert.deepEqual(initial.steps[0].observed,{accepted:0,rejected:0});
    const row=()=>f.agent.activity().findLast(r=>r.scene===kind);
    const q=score(kind,feedbackId);
    assert.equal(api.eventOf(q,1,false,2,3).phase,"evidence");
    assert.equal(api.eventOf(q,1,false,2,3).scope,"scene");
    for(const invalid of [{...q,event:"accepted"},{...q,rating:"accepted"},{...q,candidateId},{...q,receipt:"bad"},
      {...q,kind:"create"},{...q,version:1}])await assert.rejects(f.send(invalid));
    for(const stale of [score(kind,candidateId),score(kind,first.allocation.feedbackId),
      score(kind==="board"?"plan":"board",feedbackId)])assert.equal((await f.send(stale)).recorded,false);
    f.state.foreground=false;
    assert.equal((await f.send(q)).recorded,false);
    f.state.foreground=true;
    assert.equal(f.dialogs.length,0);
    f.state.vote=undefined;
    assert.equal((await f.send(q)).cancelled,true);
    assert.deepEqual((await f.report(kind)).steps[0].observed,{accepted:0,rejected:0});
    f.state.vote="accepted";
    const pair=await Promise.all([f.send(q),f.send(q)]);
    assert.equal(pair.filter(r=>r.recorded).length,1);
    assert.equal((await f.send(q)).recorded,false);
    assert.deepEqual(f.dialogs,[kind,kind]);
    assert.deepEqual((await f.report(kind)).steps[0].observed,{accepted:1,rejected:0});
    assert.equal(row().outcome,"unknown");
    assert.equal(row().experience,"approved");
    assert.equal(row().phase,"evidence");
    assert.ok(!JSON.stringify(f.agent.activity()).includes(feedbackId));
    const next=await f.send(commands[kind]());
    assert.equal(next.allocation.candidateId,candidateId);
    assert.ok(next.allocation.valueEvidence.feedbackCredit>0);
    f.state.vote="rejected";
    const no=score(kind,next.allocation.feedbackId);
    assert.equal((await f.send(no)).recorded,true);
    assert.equal(row().experience,"difficulty");
    assert.equal(row().outcome,"unknown");
    assert.deepEqual((await f.report(kind)).steps[0].observed,{accepted:1,rejected:1});
    const last=await f.send(commands[kind]());
    assert.equal((await f.send(score(kind,last.allocation.feedbackId))).recorded,true);
    assert.equal((await f.report(kind)).candidateId,undefined);
    assert.equal(f.calls.length,2);
    assert.ok(f.reads.every(q=>["suggestions","resourceSignals"].includes(q.action)&&Object.keys(q).length===1));
  });
}

for(const [kind,spent] of [["plan",183],["board",200],["resources",93]]){
  test("T6 / READY "+kind+" 命中已有方案后，识别时间须计入收紧后的期限",async t=>{
    const clock={ms:0,now(){return this.ms}};
    const f=fixture(t,bundle(clock));
    const first=await f.send(commands[kind]());
    assert.ok(first.allocation.feedbackId);
    const inspect=f.host.assess;
    f.host.assess=async name=>{clock.ms+=spent;return inspect(name)};
    f.reads.length=0;
    const result=await f.send(commands[kind]());
    assert.equal(result.serviceTurn.ready,true);
    assert.equal(result.serviceTurn.withinFirst,true);
    if(kind==="plan"){
      // No default route exists for this phrase. The previously verified
      // classifier may still serve locally, with no additional inference.
      assert.equal(result.kind,"study");
      assert.equal(result.allocation.candidateId,first.allocation.candidateId);
      assert.equal(result.allocation.calls,0);
    }else assert.equal(result.allocation.mode,"tool");
    assert.equal(result.allocation.feedbackId,undefined);
    if(kind!=="resources")assert.deepEqual(f.reads,[]);
    assert.equal(f.calls.length,2);
    f.host.assess=inspect;
    assert.ok((await f.send(commands[kind]())).allocation.feedbackId);
  });
}

test("T6 规划的已验证分类器超过交付期限时不得猜测结果或重发",async t=>{
  const clock={ms:0,now(){return this.ms}};
  const f=fixture(t,bundle(clock));
  assert.ok((await f.send(commands.plan())).allocation.feedbackId);
  const inspect=f.host.assess;
  f.host.assess=async name=>{clock.ms+=202;return inspect(name)};
  f.reads.length=0;
  await assert.rejects(f.send(commands.plan()),/请说一件/);
  assert.deepEqual(f.reads,[]);
  assert.equal(f.calls.length,2);
  f.host.assess=inspect;
  assert.equal((await f.send(commands.plan())).kind,"study");
});

test("T6 高压下评价许可读取仍须给交付留出时间，不接受迟到的许可",async t=>{
  const clock={ms:0,now(){return this.ms}};
  const f=fixture(t,bundle(clock),()=>({idle:0,total:1,free:0,capacity:1024}));
  assert.ok((await f.send(commands.plan())).allocation.feedbackId);
  const inspect=f.host.assess,read=f.host.feedback;
  f.host.assess=async name=>{clock.ms+=62;return inspect(name)};
  f.host.feedback=async req=>{clock.ms+=28;return read(req)};
  const result=await f.send(commands.plan());
  assert.equal(result.serviceTurn.firstMs,99);
  assert.equal(result.serviceTurn.ready,true);
  assert.equal(result.serviceTurn.withinFirst,true);
  assert.ok(result.allocation.candidateId);
  assert.equal(result.allocation.feedbackId,undefined);
});

test("V1、V6 原目标或模型变化、切换前台、撤权和离开场景都不能对旧版本投票",async t=>{
  for(const reason of ["model","budget","version","permission","activity","replacement","cancel","leave","discard","private"]){
    const f=fixture(t);
    const kind=reason==="version"||reason==="leave"?"resources":reason==="cancel"?"board":"plan";
    const request=commands[kind]();
    const {allocation}=await f.send(request);
    const q=score(kind,allocation.feedbackId);
    assert.ok(q.receipt);
    const entered=Promise.withResolvers(),answer=Promise.withResolvers();
    f.host.rateDecision=(_kind,token)=>{entered.resolve(token);return answer.promise};
    const waiting=f.send(q);
    const owner=await entered.promise;
    if(reason==="model")f.state.identity="v2";
    if(reason==="budget")f.state.budget=0;
    if(reason==="version")f.state.version++;
    if(reason==="permission")f.state.enabled=false;
    if(reason==="activity")f.state.foreground=false;
    if(reason==="replacement")await f.send({action:"plan",text:"专注15分钟"});
    if(reason==="cancel")await f.send({action:"cancelBoard",operationId:request.operationId});
    if(reason==="leave")f.agent.leaveResources(request.key);
    if(reason==="discard")await f.send({action:"discardCandidate",kind,candidateId:allocation.candidateId});
    if(reason==="private"){
      const stopped=assert.rejects(waiting);
      await f.send({action:"home",private:true});
      await stopped;
      assert.equal(owner.aborted,true);
    }else{
      if(["replacement","cancel","leave","discard"].includes(reason))assert.equal(owner.aborted,true,reason);
      answer.resolve("accepted");
      assert.equal((await waiting).recorded,false,reason);
    }
    assert.equal(f.calls.length,2);
    assert.ok(f.agent.activity().every(row=>row.experience!=="approved"));
  }
});

test("许可缺失、后台和缺少主机评价能力均不签发回执，挂起状态读取限时返回",async t=>{
  for(const cause of ["permission","foreground","adapter","hang"]){
    const f=fixture(t);
    if(cause==="permission")f.state.enabled=false;
    if(cause==="foreground")f.state.foreground=false;
    if(cause==="adapter")delete f.host.rateDecision;
    if(cause==="hang")f.host.feedback=hold;
    const {allocation}=await f.send(commands.plan());
    assert.ok(allocation.candidateId);
    assert.equal(allocation.feedbackId,undefined);
    assert.equal(f.dialogs.length,0);
  }
});

test("回执期限不随重试延长，失联的许可查询和较晚确认都不能生效",async t=>{
  const clock={ms:0,now(){return this.ms}};
  const f=fixture(t,bundle(clock));
  const {allocation}=await f.send(commands.board());
  const q=score("board",allocation.feedbackId);
  const read=f.host.feedback;
  f.host.feedback=hold;
  assert.equal((await f.send(q)).recorded,false);
  assert.equal(f.dialogs.length,0);
  f.host.feedback=read;
  clock.ms=4*60_000;
  f.state.vote=undefined;
  assert.equal((await f.send(q)).cancelled,true);
  clock.ms=5*60_000;
  f.state.vote="accepted";
  assert.equal((await f.send(q)).recorded,false);
  assert.equal(f.dialogs.length,1);
  assert.deepEqual((await f.report("board")).steps[0].observed,{accepted:0,rejected:0});
  assert.equal(f.calls.length,2);
});

test("资源等待原生确认后仍能读取本机许可和存反馈，模型不获额外时间",async t=>{
  const clock={ms:0,now(){return this.ms}};
  const f=fixture(t,bundle(clock));
  const collect=f.host.resources.collect;
  f.host.resources.collect=async()=>{clock.ms+=2500;return collect()};
  const result=await f.send({...commands.resources(),apps:true});
  assert.equal(result.serviceTurn.withinFinish,false);
  assert.equal(result.scope,"local");
  assert.equal(f.inspect.length,0);
  assert.equal(f.calls.length,0);
  assert.ok(!result.allocation?.feedbackId);
  const kept=await f.send({action:"resourceOutcome",event:"keep",session:result.session,id:result.items[0].id});
  assert.equal(kept.recorded,true);
  assert.equal(f.reads.filter(r=>r.action==="resourceSignals"&&r.update).length,1);
});

test("X14→B0 合成验收不通过才记录能力差距，传输中断不计失败",async t=>{
  for(const mode of ["rejected","transport"]){
    const f=fixture(t);
    f.state.program={prepare:"invalid",finish:"invalid"};
    f.state.fault=mode;
    const baseline=await f.send(commands.create());
    assert.equal(baseline.allocation.mode,"tool");
    const work=await f.run();
    const result=await work.execute();
    assert.equal(result.cycle.depth,mode==="rejected"?"deep":"light");
    const study=await work.invoke("study",{version:work.design.version,runId:result.cycle.runId});
    assert.equal(study.study.factors.includes("rejected"),mode==="rejected");
    assert.equal(f.calls.length,2);
  }
});

test("X13 硬性校验与 X16 收益比较分离，同分和成本较高不能误记能力缺口",async t=>{
  for(const quality of [49,50,50.01]){
    const f=fixture(t),allocator=new api.Allocator();
    t.after(()=>allocator.reset());
    const recipe={key:"fixed",instructions:"synthetic",
      trial:()=>3,benchmark:p=>({quality:Object.keys(p).length?quality:50,work:10,checks:3}),
      execute:()=>"synthetic"};
    const result=await allocator.run("create",api.suites.create,recipe,{host:f.host,guard(){},restricted:()=>false});
    assert.equal(result.allocation.mode,"tool");
    assert.equal(allocator.benchmark("create"),quality<50?"rejected":undefined);
  }
});

test("API 配置改变或不可用时，任务难度和研究入口不依赖先打开能力报告",async t=>{
  for(const cause of ["unchanged","identity","source","budget","current","missing","hang","changed-after-run"]){
    const f=fixture(t);
    f.state.weak="finish";
    f.state.program={prepare:programs.create.prepare};
    await f.send(commands.create());
    const work=await f.run();
    let pending;
    if(cause==="identity")f.state.identity="local-v2";
    if(cause==="source")f.state.source="cloud";
    if(cause==="budget")f.state.budget=0;
    if(cause==="current")f.state.current=false;
    if(cause==="missing")delete f.host.assess;
    if(cause==="hang")f.host.assess=(_engine,token)=>{pending=token;return hold()};
    const result=await work.execute();
    if(cause==="hang")assert.equal(pending.aborted,true);
    assert.equal(result.cycle.depth,["unchanged","changed-after-run"].includes(cause)?"deep":"light",cause);
    if(cause==="changed-after-run")f.state.identity="local-v2";
    const study=await work.invoke("study",{version:work.design.version,runId:result.cycle.runId});
    assert.equal(study.study.factors.includes("rejected"),cause==="unchanged",cause);
    assert.equal(f.calls.length,2,cause);
    assert.ok(f.inspect.every(engine=>engine==="tools"));
  }
});

test("X17→B0 并存和晋升均产生可追溯的研究机会，切换后不继续沿用",async t=>{
  for(const reason of ["conditional","promoted"]){
    const f=fixture(t);
    f.state.program={prepare:"a",finish:"b"};
    let job,ready=0;
    const allocator=new api.Allocator({
      defer(_key,priority,run){assert.equal(priority,4);job=run;return true},
      cancel(){job=undefined}
    });
    const quality={tool:50,ab:75,a:65,b:62,az:74};
    const code=p=>(p.prepare??"")+(p.finish??"")||"tool";
    const task={key:"synthetic",instructions:"synthetic",
      capability:{revision:"1",steps:[{stage:"finish",value:"z"}]},
      trial:()=>3,benchmark:p=>({quality:quality[code(p)],work:p.finish==="z"?1:10,checks:4}),execute:code};
    const run=()=>allocator.run("create",api.suites.create,task,{host:f.host,guard(){},restricted:()=>false,ready:()=>ready++});
    const label=()=>allocator.verifiedBenchmark("create",f.host,signal(),performance.now()+200);
    for(let i=0;i<4;i++)assert.equal((await run()).value,"ab");
    assert.equal(ready,3);
    if(reason==="promoted")quality.a=95;
    await job(signal());
    assert.equal(await label(),"opportunity");
    if(reason==="promoted"){
      assert.equal((await run()).value,"ab");
      await job(signal());
      const before=ready;
      const promoted=await run();
      assert.equal(promoted.value,"a");
      assert.equal(promoted.allocation.review.result,"prepared");
      assert.equal(before,ready,"challenger is not the cached incumbent");
      assert.equal(await label(),"opportunity");
    }else{
      const current=(await allocator.reports({host:f.host,guard(){},restricted:()=>false}))[0];
      assert.equal(current.allocation.review.result,"conditional");
    }
    f.state.identity="other";
    assert.equal(await label(),undefined);
    assert.equal(allocator.benchmark("create"),undefined);
    assert.equal(f.calls.length,2);
    allocator.reset();
  }
});

test("V6 失效检查迟到不能覆盖新确认，只有相关标签查询通道",async t=>{
  const f=fixture(t);
  f.state.weak="finish";
  f.state.program={prepare:programs.create.prepare};
  const allocator=new api.Allocator();
  t.after(()=>allocator.reset());
  const run=()=>allocator.run("create",api.suites.create,api.makeServiceRecipe(commands.create()),
    {host:f.host,guard(){},restricted:()=>false});
  await run();
  const late=Promise.withResolvers();
  const old=allocator.verifiedBenchmark("create",{...f.host,assess:()=>late.promise},signal(),performance.now()+500);
  await run();
  late.resolve({identity:"stale",budget:1,source:"local",current:async()=>true});
  assert.equal(await old,undefined);
  assert.equal(allocator.benchmark("create"),"rejected");
  const count=f.inspect.length;
  assert.equal(await allocator.verifiedBenchmark("study",f.host,signal(),performance.now()+100),undefined);
  assert.equal(await allocator.verifiedBenchmark("create",f.host,signal(),performance.now()-1),undefined);
  assert.equal(f.inspect.length,count);
  assert.equal(await allocator.verifiedBenchmark("create",f.host,signal(),performance.now()+100),"rejected");
});

test("桌面主窗口校验真实评分，副框架、伪造事件与换页不能投票",async t=>{
  const f=fixture(t);
  const log=[],ipc=new Map();
  const entry="file:///fixture/index.html";
  const wc=Object.assign(new EventEmitter(),{getURL:()=>entry,isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{webContents:wc,isDestroyed:()=>false,
    isVisible:()=>true,isMinimized:()=>false,isFocused:()=>f.state.foreground});
  const root=path.resolve("synthetic-root");
  const files={
    existsSync:()=>false,realpathSync:{native:file=>file},
    lstatSync(file){
      if(file===root||root.startsWith(file+path.sep))return {isDirectory:()=>true,isSymbolicLink:()=>false};
      throw Object.assign(Error("not present"),{code:"ENOENT"});
    }
  };
  // Install the actual IPC boundary. The runtime modules are injected in
  // memory, preventing any launch of a native worker, crawl or disk profile.
  const modules={
    "node:crypto":require("node:crypto"),"node:path":path,"node:fs":files,
    "./projectRead.cjs":{createReader:()=>({reset(){}})},
    "./modelBridge.cjs":require("../electron/modelBridge.cjs"),
    "serviceAgent.cjs":{createServiceAgent:()=>f.agent},
    "feedbackCenter.cjs":{privateText:()=>false},
    "engine.cjs":{openEngine:()=>({feedbackCenter:f.host.feedback,close(){}})}
  };
  const loaded={exports:{}};
  const filename=require.resolve("../electron/companion.cjs");
  new Function("module","require","__dirname",require("node:fs").readFileSync(filename,"utf8"))(loaded,id=>{
    const key=path.isAbsolute(id)?path.basename(id):id;
    if(!Object.hasOwn(modules,key))throw Error("unexpected dependency: "+key);
    return modules[key];
  },path.dirname(filename));
  const route=Object.assign(async({system,user})=>f.ask(system,user),{
    inspect:async engine=>({usable:true,cloud:false,builtin:false,engine,model:f.state.identity})
  });
  let choice=0;
  const desktop=loaded.exports.installCompanion({
    app:{isPackaged:false,getPath:()=>root},safeStorage:{isEncryptionAvailable:()=>false},
    ipcMain:{handle:(key,fn)=>ipc.set(key,fn)},routeModel:route,
    dialog:{showMessageBox:async(w,opts)=>{assert.equal(w,win);log.push(opts);return {response:choice}}}
  });
  t.after(()=>desktop.close());
  desktop.bind(win,entry);
  const invoke=(q,frame=wc.mainFrame)=>ipc.get("dongbean:engine")({sender:wc,senderFrame:frame},
    {op:"serviceAgent",...q},"notice-v1");
  const plan=await invoke(commands.plan());
  assert.equal(plan.kind,"study");
  const q=score("plan",plan.allocation.feedbackId);
  assert.ok(q.receipt);
  assert.equal((await invoke(q,{url:entry})).dongBeanRefusal,true);
  assert.equal((await invoke({...q,event:"accepted"})).ok,false);
  assert.equal((await invoke(score("plan",plan.allocation.candidateId))).recorded,false);
  assert.equal(log.length,0);
  assert.equal((await invoke(q)).cancelled,true);
  assert.equal(log[0].cancelId,0);
  assert.equal(log[0].defaultId,0);
  assert.deepEqual(log[0].buttons,["取消","合适","不合适"]);
  assert.ok(!JSON.stringify(log).includes(q.receipt));
  assert.doesNotMatch(JSON.stringify(log),/请研读讲义|local-v1/);
  choice=2;
  assert.deepEqual(await invoke(q),{ok:true,recorded:true,rating:"rejected"});
  assert.equal((await invoke(q)).recorded,false);
  const fresh=await invoke(commands.board());
  wc.emit("did-start-navigation",{isMainFrame:true,isSameDocument:false});
  assert.equal((await invoke(score("board",fresh.allocation.feedbackId))).recorded,false);
  assert.equal(log.length,2);
});

test("界面只为实际交付显示评价，评分不排在慢模型后面且页面不能传评分",async t=>{
  const {transformSync}=require("esbuild");
  const fs=require("node:fs");
  const React=require("react");
  const {renderToStaticMarkup}=require("react-dom/server");
  const f=fixture(t);
  const issued=(await f.send(commands.plan())).allocation;
  const pending=Promise.withResolvers();
  t.after(()=>pending.resolve({}));
  const calls=[];
  const window={dongBeanEngine:{dispatch:async request=>{
    if(request.op==="ask")return pending.promise;
    calls.push(request);
    return {ok:true,recorded:true};
  }}};
  const load=(file,imports={})=>{
    const m={exports:{}};
    const text=fs.readFileSync(path.resolve(__dirname,"../src/platform",file),"utf8");
    const code=transformSync(text,{format:"cjs",loader:file.endsWith("x")?"tsx":"ts",jsx:"automatic"}).code;
    new Function("module","exports","require","window",code)(m,m.exports,id=>{
      if(id==="react"||id==="react/jsx-runtime")return require(id);
      return imports[id]??{};
    },window);
    return m.exports;
  };
  const engine=load("engineGateway.ts",{"../lib/service/cycle/ingress":api,
    "./answerQueue":load("answerQueue.ts"),"./bridgeWait":api.bridgeWait});
  const evidence=load("adaptive/evidence.ts");
  const reports=load("adaptive/reports.ts",{"../engineGateway":engine,"./evidence":evidence,
    "../../lib/unifiedFeedback":{feedbackHost:()=>true}});
  const ui=load("adaptive/DecisionEvidence.tsx",{"./evidence":evidence,"./reports":reports,
    "../../en/tr":{tr:zh=>zh}});
  const html=(kind,value=issued)=>renderToStaticMarkup(React.createElement(ui.DecisionEvidence,{kind,value}));
  assert.match(html("plan"),/评价任务分工/);
  assert.match(html("board"),/评价初始布景/);
  assert.match(html("resources"),/评价这次排序/);
  assert.doesNotMatch(html(),/<button/);
  assert.doesNotMatch(html("plan",await f.report("plan")),/<button/);
  assert.ok(!html("plan").includes(issued.feedbackId));
  const waiting=engine.invokeBackendEngine("ask",{});
  await Promise.resolve();
  const rated=reports.rateDecision("plan",issued.feedbackId,signal());
  assert.deepEqual(calls,[{op:"serviceAgent",...score("plan",issued.feedbackId)}]);
  pending.resolve({});
  await waiting;
  assert.equal(await rated,"recorded");
});

