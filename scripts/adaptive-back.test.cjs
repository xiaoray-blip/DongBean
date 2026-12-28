"use strict";
// Production IPC + compiled service + internal model bridge + loopback provider.
// Only generated material and a disposable profile. Never contact a public API.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {randomBytes,randomUUID}=require("node:crypto");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),http=require("node:http");
const {setTimeout:delay}=require("node:timers/promises");
const {installCompanion}=require("../electron/companion.cjs");
const server=require("../electron/localServer.cjs");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

const answers={
  create:{prepare:[["a","b"],["A B","a b"]],finish:[[1,2,3],["1. p1","2. p2","3. p10"]]},
  study:{prepare:[["风","雨"],["甲","丙"]],finish:["____绕太阳运行",["____照着____","星光"]]},
  compare:{prepare:[["a","c"],[1,1,1]],finish:[5,[1,1,1]]},
  board:{prepare:[[2,2,2],[4,3,4]],finish:[3,[1,4,6.5]]}
};
const programs={
  create:{prepare:[["trim","compact","unique"]],finish:["sort","number"]},
  study:{prepare:{unique:"seen",heading:"first"},finish:{prefer:"first",length:2}},
  compare:{prepare:{chunk:32},finish:["equal","different","review"]},
  board:{prepare:{palette:["#FFFFFF","#654321"],heights:[1,1.1]},finish:{scale:1.1,mirror:true,offset:[0]}}
};
function answer({kind,phase},mode){
  if(phase==="assessment"){
    if(mode==="weak")return "{}";
    if(mode==="partial")return JSON.stringify({prepare:answers[kind].prepare,finish:[]});
    return JSON.stringify(answers[kind]);
  }
  if(mode==="unsafe")return JSON.stringify({prepare:"invalid",finish:{unexpected:true}});
  if(mode==="replace"&&kind==="create")return JSON.stringify({...programs.create,prepare:[["right","left","compact","unique"]]});
  return JSON.stringify(programs[kind]);
}

const secret="SYNTHETICCANARY";
const job={action:"execute",kind:"create",text:secret+"10\n "+secret+"2 \n"+secret+"2",
  rules:["trim","compact","unique","sort","number"]};
const expected="1. "+secret+"2\n2. "+secret+"10";
const board={action:"composeBoard",preset:"custom",recipe:{style:"stack",shapes:["sphere","cone","box"]}};

async function desktop(t){
  const parent=fs.realpathSync.native(os.tmpdir());
  const folder=fs.mkdtempSync(path.join(parent,"adaptive-fixture-"));
  const messages=[],state={mode:"strong"},keys=new Map(),ipc=new Map();
  const provider=http.createServer(async(req,res)=>{
    let body="";
    for await(const chunk of req)body+=chunk;
    const sent=JSON.parse(body).messages;
    messages.push(sent);
    const content=answer(JSON.parse(sent.at(-1).content),state.mode);
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify({choices:[{message:{content}}]}));
  });
  await new Promise(resolve=>provider.listen(0,"127.0.0.1",resolve));
  let host;
  t.after(()=>{
    host?.close();server.stopLocalServer();provider.closeAllConnections();provider.close();
    assert.equal(path.dirname(fs.realpathSync.native(folder)),parent);
    assert.match(path.basename(folder),/^adaptive-fixture-[\w-]{6}$/);
    fs.rmSync(folder,{recursive:true,maxRetries:6,retryDelay:150});
  });
  const info=await server.startLocalServer({execPath:process.execPath,
    serverEntry:path.resolve(__dirname,"../server/server.mjs"),dataDir:folder,
    models:{key:randomBytes(32).toString("hex"),askBuiltin:async()=>{throw Error("No fallback")},imageToUrl:()=>""}});
  assert.equal(info.ready,true);
  const headers={authorization:"Bearer "+info.apiKey,"content-type":"application/json"};
  const url=info.baseUrl+"/api/v1/llm/routes";
  async function select(mode){
    const saved=await (await fetch(url,{headers})).json();
    const profile={id:"fixture-a",label:"Synthetic",model:"same-name",baseUrl:"http://127.0.0.1:"+provider.address().port+"/v1"};
    const body=JSON.stringify({...saved,profiles:[profile],global:profile.id,overrides:{}});
    const result=await fetch(url,{headers,method:"POST",body});
    assert.equal(result.status,200,JSON.stringify(await result.json()));state.mode=mode;
  }
  await select("strong");
  const entry="file:///fixture/index.html";
  const wc=Object.assign(new EventEmitter(),{getURL:()=>entry,isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{webContents:wc,isDestroyed:()=>false});
  const safeStorage={isEncryptionAvailable:()=>true,
    encryptString(value){const id=randomBytes(40);keys.set(id.toString("hex"),value);return id},
    decryptString(id){return keys.get(id.toString("hex"))}};
  host=installCompanion({app:{isPackaged:false,getPath:()=>folder},safeStorage,
    dialog:{showMessageBox:async()=>({response:1})},routeModel:server.routeModel,
    ipcMain:{handle:(key,fn)=>ipc.set(key,fn)}});
  host.bind(win,entry);
  const run=(op,args={})=>ipc.get("dongbean:engine")({sender:wc,senderFrame:wc.mainFrame},{op,...args});
  const agent=args=>run("serviceAgent",args);
  const approve=async(op,args)=>run("confirm",{token:(await run(op,args)).token});
  await approve("enableContinuity");
  await approve("settings",{learn:true,needs:true,level:3});
  const consent=await run("feedbackCenter",{action:"configure",enabled:true,habits:true,memory:true,includePreferences:true});
  assert.equal(consent.feedback?.memory,true);
  return {agent,select,messages,state,host};
}

test("Real service IPC, verified programs, route replacement, privacy and feedback",{timeout:36000},async t=>{
  const {agent,select,messages,state,host}=await desktop(t);
  const first=await agent(job);
  assert.equal(first.ok,true,first.error);
  assert.equal(first.result.output,expected);
  assert.equal(first.allocation.mode,"model");
  assert.equal(first.allocation.source,"local");
  assert.equal(first.allocation.calls,2);
  assert.deepEqual(first.allocation.steps.map(s=>s.passed),[2,2]);
  assert.ok(first.session);
  const mark=event=>agent({action:"outcome",kind:"create",event,session:first.session});
  assert.equal((await mark("export")).recorded,true);
  const reports=async()=>(await agent({action:"capabilities"})).reports;
  assert.equal((await reports())[0].allocation.steps[0].observed.accepted,1);
  const reused=await agent(job);
  assert.equal(reused.allocation.reused,true);
  assert.equal(reused.allocation.calls,0);
  const cancel={action:"discardCandidate",kind:"create"};
  assert.equal((await agent(cancel)).discarded,true);
  assert.equal((await agent(cancel)).discarded,false);
  assert.equal((await agent(job)).allocation.mode,"tool");
  state.mode="replace";
  assert.equal((await agent(job)).allocation.mode,"model");
  await select("partial");
  assert.deepEqual(await reports(),[]);
  const hybrid=await agent(job);
  assert.equal(hybrid.result.output,expected);
  assert.equal(hybrid.allocation.mode,"hybrid");
  assert.deepEqual(hybrid.allocation.steps.map(s=>s.passed),[2,0]);
  await select("weak");
  const weak=await agent(job);
  assert.equal(weak.result.output,expected);
  assert.equal(weak.allocation.mode,"tool");
  assert.equal(weak.allocation.calls,1);
  await select("unsafe");
  const invalid=await agent(job);
  assert.equal(invalid.result.output,expected);
  assert.equal(invalid.allocation.mode,"tool");
  assert.equal(invalid.allocation.calls,3);
  await select("strong");
  for(const task of [board,{action:"execute",kind:"compare",left:"项目,数值\n甲,7\n乙,4",right:"项目,数值\n甲,7\n丙,3"},
    {action:"execute",kind:"study",text:"月球围绕地球公转。月面存在环形山。\n月球反射太阳光。"}]){
    const result=await agent(task);
    assert.equal(result.ok,true,result.error);
    assert.equal(result.verified,true);
    assert.notEqual(result.allocation.mode,"tool",task.kind||"board");
    if(task===board)assert.equal(result.result.parts[0].color,"#FFFFFF");
  }
  assert.doesNotMatch(JSON.stringify(messages),/SYNTHETICCANARY|月面存在环形山|项目,数值|same-name/);
  const before=messages.length;
  for(const field of ["demo","restored","quiet","private"]){
    assert.equal((await agent({...job,[field]:true})).allocation.mode,"tool");
  }
  assert.equal(messages.length,before);
  assert.deepEqual(await reports(),[]);
  await host.emergency();
  assert.equal((await agent(board)).allocation.mode,"tool");
  assert.equal(messages.length,before);
});

function fixture(assess){
  const agent=createServiceAgent();
  const host={guard(){},blocked:()=>false,id:randomUUID,sensitive:()=>false,read:async()=>{},
    feedback:async()=>({enabled:false,items:[]}),assess};
  const run=req=>agent.handle(req,host);
  const reports=async()=>(await run({action:"capabilities"})).reports;
  return {agent,host,run,reports};
}
function endpoint(values){
  return {source:"local",identity:"version-a",budget:3,current:async()=>true,...values};
}
function deferred(){
  let resolve;
  const promise=new Promise(ok=>{resolve=ok});
  return {promise,resolve};
}

test("Cloud refusal spends zero calls and leaves the measurement retryable",async()=>{
  let approved=false,asked=0;
  const {run,reports}=fixture(async()=>endpoint({source:"cloud",budget:2,
    authorize:async()=>approved,ask:async(_,raw)=>{asked++;return answer(JSON.parse(raw),"strong")}}));
  const first=await run(job);
  assert.equal(asked,0);
  assert.equal(first.allocation.calls,0);
  assert.equal(first.allocation.budget,0);
  assert.match(first.allocation.reason,/未授权/);
  assert.deepEqual(await reports(),[]);
  approved=true;
  const next=await run(job);
  assert.equal(asked,2);
  assert.equal(next.allocation.steps[0].passed,2);
});

test("A cancelled board cannot spend another call or leave a reusable result",async()=>{
  const entered=deferred(),release=deferred();
  let calls=0;
  const {run,reports}=fixture(async()=>endpoint({ask:async(_,raw)=>{
    calls++;entered.resolve();await release.promise;return answer(JSON.parse(raw),"strong");
  }}));
  const operationId=randomUUID();
  const pending=run({...board,operationId});
  await entered.promise;
  const cancel=id=>run({action:"cancelBoard",operationId:id});
  await assert.rejects(cancel("wrong"));
  assert.equal((await cancel(randomUUID())).cancelled,false);
  const stopped=assert.rejects(pending,/取消/);
  assert.equal((await cancel(operationId)).cancelled,true);
  release.resolve();
  await stopped;
  assert.equal(calls,1);
  assert.deepEqual(await reports(),[]);
  const next=await run({...board,operationId:randomUUID()});
  assert.ok(next.allocation.calls>=2);
  assert.equal(next.allocation.reused,false);
});

test("Cold native assessment is asynchronous, shared, and invalidated by privacy",{timeout:4000},async()=>{
  const entered=deferred(),release=deferred();
  let calls=0,cancelled=0;
  const {run,reports}=fixture(async()=>endpoint({source:"builtin",ask:async(_,raw,signal)=>{
    calls++;signal.addEventListener("abort",()=>cancelled++,{once:true});
    entered.resolve();await release.promise;return answer(JSON.parse(raw),"strong");
  }}));
  assert.equal((await run(job)).allocation.mode,"tool");
  assert.equal((await run(job)).result.output,expected);
  await entered.promise;
  assert.equal(calls,1);
  await run({...job,private:true});
  assert.equal(cancelled,1);
  release.resolve();await delay(20);
  assert.equal(calls,1);
  assert.deepEqual(await reports(),[]);
  await run(job);
  for(let i=0;i<50&&calls<3;i++)await delay(20);
  assert.equal(calls,3);
  assert.equal((await reports())[0].allocation.steps[0].passed,2);
  const next=await run(job);
  assert.equal(next.allocation.mode,"model");
  assert.equal(next.allocation.calls,0);
});

test("Late work cannot replace a newer receipt in the same service",async()=>{
  const entered=deferred(),release=deferred();
  const {run,host}=fixture(async()=>{entered.resolve();await release.promise});
  let latest,opens=0;
  host.feedback=async request=>{
    if(request.event==="open"){latest=request.session;opens++}
    return {enabled:true,items:[],changed:latest===request.session};
  };
  const old=run(job);
  await entered.promise;
  host.assess=async()=>undefined;
  const current=await run(job);
  assert.ok(current.session);
  release.resolve();
  assert.equal((await old).session,"");
  assert.equal(opens,1);
  assert.equal((await run({action:"outcome",session:current.session,kind:"create",event:"export"})).recorded,true);
});

test("Active steps, reuse, refusal and costs are scoped to the selected operations",async()=>{
  let calls=0,inspections=0;
  const {run,reports}=fixture(async()=>{
    inspections++;
    return endpoint({ask:async(_,raw)=>{calls++;return answer(JSON.parse(raw),"strong")}});
  });
  const list=async rules=>(await run({...job,rules})).allocation;
  const trim=await list(["trim"]);
  assert.equal(trim.mode,"tool");
  assert.equal(trim.steps.length,1);
  assert.equal(inspections,0);
  const number=await list(["number"]);
  assert.equal(number.mode,"hybrid");
  assert.equal(number.steps.length,1);
  assert.equal(number.steps[0].mode,"model");
  assert.equal(number.reused,false);
  await list(["trim"]);
  const trimSummary=(await reports())[0].allocation;
  assert.deepEqual(trimSummary.steps,trim.steps);
  assert.equal(trimSummary.candidateId,undefined);
  const all=await list(job.rules);
  assert.equal(all.mode,"model");
  assert.equal(all.steps.length,2);
  assert.equal(all.reused,false);
  assert.ok(number.candidateId&&all.candidateId&&number.candidateId!==all.candidateId);
  const drop=candidateId=>run({action:"discardCandidate",kind:"create",candidateId});
  assert.equal((await drop(randomUUID())).discarded,false);
  assert.equal((await drop(number.candidateId)).discarded,true);
  assert.equal((await drop(number.candidateId)).discarded,false);
  const before=calls;
  assert.equal((await list(job.rules)).candidateId,all.candidateId);
  assert.equal(calls,before);
  assert.equal((await list(["number"])).mode,"tool");
});

test("An obsolete route and a private session cannot accept an old assessment",async()=>{
  const entered=deferred(),release=deferred();
  let current=true,calls=0;
  const {run,reports}=fixture(async()=>endpoint({
    current:async()=>current,
    ask:async(_,raw)=>{calls++;entered.resolve();await release.promise;return answer(JSON.parse(raw),"strong")}
  }));
  const task=run(job);
  await entered.promise;
  current=false;
  release.resolve();
  assert.equal((await task).allocation.mode,"tool");
  assert.equal(calls,1);
  assert.deepEqual(await reports(),[]);
});

test("One shared cold challenge never shares private input or computation results",async()=>{
  const entered=deferred(),release=deferred();
  let assessments=0;
  const {run}=fixture(async()=>endpoint({ask:async(_,raw)=>{
    const task=JSON.parse(raw);
    if(task.phase==="assessment"){assessments++;entered.resolve();await release.promise}
    return answer(task,"strong");
  }}));
  const pending=run(job);
  await entered.promise;
  const newer=run({...job,text:"z\na"});
  await delay(1);release.resolve();
  const [first,last]=await Promise.all([pending,newer]);
  assert.equal(first.result.output,expected);
  assert.equal(last.result.output,"1. a\n2. z");
  assert.equal(assessments,1);
  assert.equal(last.allocation.mode,"model");
});

test("An obsolete cloud ticket cannot authorize program generation after trim completed",async()=>{
  const entered=deferred(),release=deferred();
  const phases=[];
  const {run}=fixture(async()=>endpoint({source:"cloud",budget:2,authorize:async()=>true,
    ask:async(_,raw)=>{
      const task=JSON.parse(raw);
      phases.push(task.phase);
      entered.resolve();await release.promise;
      return answer(task,"strong");
    }}));
  const pending=run(job);
  await entered.promise;
  const trim=await run({...job,rules:["trim"]});
  assert.equal(trim.allocation.mode,"tool");
  release.resolve();
  assert.equal((await pending).allocation.mode,"tool");
  assert.deepEqual(phases,["assessment"]);
});

test("Reassessment governs stable choices even when a different rule caused it",async()=>{
  let full=true;
  const {run,host}=fixture(async()=>endpoint({ask:async(_,raw)=>{
    const task=JSON.parse(raw);
    if(!full&&task.phase==="assessment")return JSON.stringify({prepare:[["a","b"],null],finish:[]});
    return answer(task,"strong");
  }}));
  host.feedback=async()=>({enabled:true,items:[{service:"create",positive:1,negative:0,confidence:1,
    ruleSource:"kept",recipeV1:5}]});
  const kept={...job,rules:["trim","unique"]},number={...job,rules:["number"]};
  const first=await run(kept);
  assert.equal(first.allocation.mode,"hybrid");
  const prior=await run(number);
  assert.equal(prior.allocation.mode,"hybrid");
  assert.ok(prior.allocation.candidateId);
  assert.equal((await run({action:"discardCandidate",kind:"create",candidateId:prior.allocation.candidateId})).discarded,true);
  full=false;
  assert.equal((await run(number)).allocation.mode,"tool");
  const rechecked=await run(kept);
  assert.equal(rechecked.allocation.steps[0].passed,1);
  assert.equal(rechecked.allocation.mode,"tool");
  assert.equal(rechecked.result.output,first.result.output);
});
