"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const path=require("node:path");
const {EventEmitter}=require("node:events");
const code=require("esbuild").buildSync({stdin:{resolveDir:path.join(__dirname,"../src/lib/service"),contents:[
  'export {createServiceAgent} from "../serviceAgent";',
  'export {suites} from "./adaptive/assessment";',
  'export {ServiceScheduler} from "./cycle/scheduler";',
  'export {verifyBoard} from "./adaptive/geometry";'
].join("\n")},bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;

// Native approval and a public board descriptor are the only inputs.
// Advance the monotonic clock during channel discovery and the original
// feedback read. Do not delay execution, fabricate a score or skip checks.
function fixture(t,{shade="C3",height=1.1}={}){
  let now=10;
  const m={exports:{}};
  new Function("module","exports","require","performance",code)(m,m.exports,require,{now:()=>now});
  const {createServiceAgent,suites,ServiceScheduler,verifyBoard}=m.exports;
  const jobs=new Map();
  ServiceScheduler.prototype.defer=function(key,priority,run){jobs.set(key,{priority,run});return true};
  ServiceScheduler.prototype.cancel=function(key){jobs.delete(key)};
  const state={version:"local-version",available:true,foreground:true,enabled:true,private:false,pressure:false,
    inspect:0,permission:0,rating:"accepted",beforeAnswer:()=>{},budget:2};
  const agent=createServiceAgent(()=>({idle:500,total:500,free:state.pressure?5:50,capacity:100}));
  t.after(()=>agent.reset());
  const calls=[],reads=[],dialogs=[];
  const program={prepare:{palette:["#EEEEEE","#"+shade.repeat(3)],heights:[1,height]},
    finish:{scale:1.03,mirror:true,offset:[0]}};
  const ask=async(_,raw)=>{
    assert.doesNotMatch(raw,/tree|chair|local-version/);
    const {phase}=JSON.parse(raw);
    calls.push(phase);
    return JSON.stringify(phase==="program"?program:Object.fromEntries(["prepare","finish"].map(k=>
      [k,[suites.board[k].easy[1],suites.board[k].hard[1]]])));
  };
  const host={id:randomUUID,guard(){},blocked:()=>state.private,foreground:()=>state.foreground,sensitive:()=>false,
    read:async()=>({}),feedback:async q=>{
      reads.push(q);
      now+=state.permission;
      return {enabled:state.enabled,items:[]};
    },rateDecision:async(kind,token,compare)=>{
      assert.equal(kind,"board");token.throwIfAborted();dialogs.push(compare);
      state.beforeAnswer();
      return state.rating;
    },assess:async engine=>{
      now+=state.inspect;
      const identity=state.version;
      return {identity,source:"local",budget:state.budget,current:async()=>state.available&&identity===state.version,ask};
    }};
  const send=q=>f.invoke(q);
  const run=async(preset="tree")=>{
    const result=await send({action:"composeBoard",operationId:randomUUID(),preset});
    assert.ok(result.verified);
    verifyBoard(result.result.parts,{preset});
    assert.equal(result.serviceTurn.outcome,"unknown");
    return result;
  };
  const rate=async(row,choice)=>{
    state.rating=choice;
    return send({action:"adaptiveOutcome",kind:"board",receipt:row.allocation.feedbackId});
  };
  const drain=async expected=>{
    const key="compete:board",job=jobs.get(key);
    assert.equal(job?.priority,4);
    jobs.delete(key);
    await job.run(new AbortController().signal);
    const r=(await send({action:"capabilities"})).reports.find(x=>x.kind==="board");
    assert.equal(r.allocation.review.result,expected);
  };
  const warm=async({inspect=0,permission=0,approve=true}={})=>{
    const first=await run();
    for(let i=0;i<3;i++)await run();
    await drain("leading");
    state.inspect=inspect;state.permission=permission;
    const old=await run();
    state.inspect=state.permission=0;
    assert.equal(old.serviceTurn.elapsedMs,inspect+permission);
    assert.equal(old.allocation.candidateId,first.allocation.candidateId);
    assert.equal(old.allocation.precomputed,"P4");
    if(approve)assert.equal((await rate(old,"accepted")).recorded,true);
    await run();
    await drain("prepared");
    const promoted=await run();
    assert.notEqual(promoted.allocation.candidateId,old.allocation.candidateId);
    assert.equal(promoted.serviceTurn.ready,false);
    assert.equal(promoted.allocation.precomputed,"P4");
    return {old,promoted};
  };
  const f={state,run,warm,rate,send,host,agent,ask,reads,dialogs,calls,invoke:q=>agent.handle(q,host),
    clock:{now:()=>now},advance:ms=>now+=ms};
  return f;
}

test("XA X15 X16 previously approved geometry must still beat the tool on this complete preset after an explicit regression",async t=>{
  for(const [shade,selected] of [["C5","tool"],["C3","history"]]){
    const f=fixture(t,{shade});
    const {old,promoted}=await f.warm();
    const next=await f.run();
    assert.equal(next.serviceTurn.ready,true);
    assert.equal(next.allocation.candidateId,promoted.allocation.candidateId);
    assert.equal(next.allocation.precomputed,"P4");
    assert.ok(old.allocation.valueEvidence.qualityGain>0);
    assert.equal((await f.rate(next,"rejected")).recorded,true);
    assert.deepEqual(f.dialogs,[false,true]);
    const before=f.reads.length;
    const applied=await f.run();
    const compare=applied.allocation.boardComparison;
    assert.equal(compare.selection,selected);
    assert.equal(compare.effort,undefined);
    assert.equal(compare.previous.qualityGain>0,selected==="history");
    assert.equal(compare.current.delivered,compare.current.expected);
    assert.equal(compare.previous.delivered,compare.previous.expected);
    assert.equal(compare.current.expected,2);
    assert.equal(compare.previous.expected,2);
    assert.equal(applied.allocation.mode==="tool",selected==="tool");
    if(selected==="history")assert.deepEqual(applied.result,old.result);
    else assert.notDeepEqual(applied.result,old.result);
    assert.equal(f.reads.length-before,1);
    assert.ok(f.reads.every(q=>q.action==="suggestions"&&Object.keys(q).length===1));
    assert.deepEqual(f.calls,["assessment","program"]);
    assert.doesNotMatch(JSON.stringify(compare),/tree|local-version|#|[a-f0-9]{8}-/);
    const report=(await f.send({action:"capabilities"})).reports.find(x=>x.kind==="board");
    assert.equal(report.allocation.boardComparison,undefined);
  }
});

test("XB X16 matched atomic service times can change restoration and exclude both editing and native choice time",async t=>{
  for(const [inspect,expected] of [[2,"history"],[60,"tool"]]){
    const f=fixture(t,{shade:"C2",height:1.06});
    const {old}=await f.warm({inspect,permission:7});
    f.advance(7500);
    f.state.inspect=2;f.state.permission=7;
    const current=await f.run();
    f.state.inspect=f.state.permission=0;
    f.state.beforeAnswer=()=>f.advance(9000);
    const result=await f.rate(current,{rating:"rejected",effort:"easier"});
    assert.equal(result.recorded,true);
    const applied=await f.run();
    const value=applied.allocation.boardComparison;
    assert.equal(value.previous.firstMs,inspect+7);
    assert.equal(value.previous.finishMs,old.serviceTurn.elapsedMs);
    assert.equal(value.current.firstMs,9);
    assert.equal(value.current.finishMs,current.serviceTurn.elapsedMs);
    assert.equal(value.extraWaitMs,inspect-2);
    assert.equal(value.selection,expected);
    assert.equal(applied.allocation.mode==="tool",expected==="tool");
    assert.equal(f.calls.length,2);
  }
});

test("XC X16 explicit burden applies only to matched versions and a skipped comparison adds no penalty",async t=>{
  for(const [effort,expected] of [["easier","tool"],["harder","history"],[undefined,"history"]]){
    const f=fixture(t);
    await f.warm();
    const fresh=await f.run();
    assert.equal((await f.rate(fresh,undefined)).cancelled,true);
    const q={action:"adaptiveOutcome",kind:"board",receipt:fresh.allocation.feedbackId};
    await assert.rejects(f.send({...q,effort:"easier"}));
    assert.equal((await f.rate(fresh,effort?{rating:"rejected",effort}:"rejected")).recorded,true);
    assert.equal((await f.send(q)).recorded,false);
    const result=await f.run();
    const compared=result.allocation.boardComparison;
    assert.equal(compared.selection,expected);
    assert.equal(compared.effort,effort);
    assert.equal(compared.changePenalty,effort==="easier"?1:0);
    assert.equal(result.allocation.mode==="tool",expected==="tool");
    assert.equal(f.calls.length,2);
  }
});

test("XA XB XC reject cold versus warm, changed preset, pressure, disabled memory and missing approval",async t=>{
  for(const change of ["cold","preset","load","memory","missing","expired","budget","before-use","private"]){
    const f=fixture(t);
    const {promoted}=await f.warm({approve:change!=="missing"});
    if(change==="load"){f.state.pressure=true;f.advance(600)}
    if(change==="memory")f.state.enabled=false;
    if(change==="budget")f.state.budget=3;
    if(change==="expired")f.advance(60_001);
    if(change==="private")f.state.private=true;
    const candidate=change==="cold"?promoted:await f.run(change==="preset"?"chair":"tree");
    if(["private","memory"].includes(change)){
      assert.equal(candidate.allocation.feedbackId,undefined);
      f.state.private=false;f.state.enabled=true;
      const active=await f.run();
      if(active.allocation.feedbackId)await f.rate(active,"accepted");
      assert.equal(f.dialogs.at(-1),false,change);
    }else if(change==="before-use"){
      assert.equal((await f.rate(candidate,{rating:"rejected",effort:"easier"})).recorded,true);
      assert.equal(f.dialogs.at(-1),true);
      f.state.pressure=true;
      f.advance(600);
    }else{
      assert.equal((await f.rate(candidate,{rating:"rejected",effort:"easier"})).recorded,false,change);
      assert.equal(f.dialogs.at(-1),false,change);
    }
    const active=await f.run();
    assert.equal(active.allocation.boardComparison,undefined,change);
  }
});

test("XA XB XC a late or withdrawn comparison cannot activate after confirmation, changing identity or expiry",async t=>{
  for(const change of ["permission","identity","clock","no-foreground","changed-before-use","late-permission","same-approval"]){
    const f=fixture(t);
    const {promoted}=await f.warm();
    const current=await f.run();
    const changeLater=["changed-before-use","late-permission","same-approval"].includes(change);
    f.state.beforeAnswer=()=>{
      if(change==="permission")f.state.enabled=false;
      if(change==="identity")f.state.version="local-v2";
      if(change==="clock")f.advance(60_001);
      if(change==="no-foreground")f.state.foreground=false;
    };
    const outcome=await f.rate(current,change==="same-approval"?"accepted":{rating:"rejected",effort:"easier"});
    assert.equal(outcome.recorded,changeLater,change);
    f.state.beforeAnswer=()=>{};
    f.state.enabled=f.state.foreground=true;
    if(change==="changed-before-use")f.state.version="local-v2";
    if(change==="late-permission")f.state.permission=46;
    const next=await f.run();
    assert.equal(next.allocation.boardComparison,undefined,change);
    if(change==="same-approval")assert.equal(next.allocation.candidateId,promoted.allocation.candidateId);
    if(change==="late-permission")assert.equal(next.allocation.feedbackId,undefined);
  }
});

test("X24 X27 discarding the delivered predecessor before or after rejection prevents its restoration",async t=>{
  for(const when of ["before","pending"]){
    const f=fixture(t);
    const {old}=await f.warm();
    const current=await f.run();
    const withdraw=()=>f.send({action:"discardCandidate",kind:"board",candidateId:old.allocation.candidateId});
    if(when==="before")assert.equal((await withdraw()).discarded,true);
    assert.equal((await f.rate(current,"rejected")).recorded,true);
    if(when==="pending")assert.equal((await withdraw()).discarded,true);
    const result=await f.run();
    assert.equal(result.allocation.boardComparison,undefined);
    assert.notDeepEqual(result.result,old.result);
  }
});

test("XC real desktop offers one optional burden comparison only after two eligible deliveries and ignores renderer intent",async t=>{
  const f=fixture(t),fs=require("node:fs"),ipc=new Map(),log=[];
  const entry="file:///fixture/index.html";
  const wc=Object.assign(new EventEmitter(),{getURL:()=>entry,isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{webContents:wc,isDestroyed:()=>false,
    isVisible:()=>true,isMinimized:()=>false,isFocused:()=>f.state.foreground});
  const root=path.resolve("fixture-board-root");
  const files={existsSync:()=>false,realpathSync:{native:file=>file},lstatSync(file){
    if(file===root||root.startsWith(file+path.sep))return {isDirectory:()=>true,isSymbolicLink:()=>false};
    throw Object.assign(Error("missing"),{code:"ENOENT"});
  }};
  // The actual IPC handler and model bridge run against isolated in-memory
  // transport, profile and dialog implementations. No native process starts.
  const modules={"node:crypto":require("node:crypto"),"node:path":path,"node:fs":files,
    "./projectRead.cjs":{createReader:()=>({reset(){}})},"./modelBridge.cjs":require("../electron/modelBridge.cjs"),
    "serviceAgent.cjs":{createServiceAgent:()=>f.agent},"feedbackCenter.cjs":{privateText:()=>false},
    "engine.cjs":{openEngine:()=>({feedbackCenter:f.host.feedback,close(){}})}};
  const m={exports:{}},file=require.resolve("../electron/companion.cjs");
  new Function("module","require","__dirname","performance",fs.readFileSync(file,"utf8"))(m,id=>{
    const key=path.isAbsolute(id)?path.basename(id):id;
    if(!Object.hasOwn(modules,key))throw Error(key);
    return modules[key];
  },path.dirname(file),f.clock);
  let choice=1;
  const route=Object.assign(async({system,user})=>f.ask(system,user),{
    inspect:async engine=>({usable:true,cloud:false,builtin:false,engine,model:f.state.version})
  });
  const desktop=m.exports.installCompanion({
    app:{isPackaged:false,getPath:()=>root},safeStorage:{isEncryptionAvailable:()=>false},
    ipcMain:{handle:(key,fn)=>ipc.set(key,fn)},routeModel:route,
    dialog:{showMessageBox:async(w,opts)=>{assert.equal(w,win);log.push(opts);return {response:choice}}}
  });
  t.after(()=>desktop.close());
  desktop.bind(win,entry);
  f.invoke=(q,frame=wc.mainFrame)=>ipc.get("dongbean:engine")({sender:wc,senderFrame:frame},
    {op:"serviceAgent",...q},"notice-v1");
  await f.warm();
  assert.equal(log.length,1);
  assert.deepEqual(log[0].buttons,["取消","合适","不合适"]);
  const current=await f.run();
  const q={action:"adaptiveOutcome",kind:"board",receipt:current.allocation.feedbackId};
  assert.equal((await f.invoke({...q,effort:"easier"})).ok,false);
  assert.equal((await f.invoke(q,{url:entry})).dongBeanRefusal,true);
  assert.equal(log.length,1);
  choice=3;
  assert.deepEqual(await f.invoke(q),{ok:true,recorded:true,rating:"rejected"});
  assert.equal(log.length,2);
  assert.equal(log[1].defaultId,0);
  assert.equal(log[1].cancelId,0);
  assert.deepEqual(log[1].buttons,["取消","合适","不合适","不合适，更省事","不合适，更费事"]);
  assert.doesNotMatch(JSON.stringify(log),/tree|local-version|[a-f0-9]{8}-/);
  const result=await f.run();
  assert.equal(result.allocation.boardComparison.selection,"tool");
  assert.equal(log.length,2);
  assert.equal(f.calls.length,2);
});
