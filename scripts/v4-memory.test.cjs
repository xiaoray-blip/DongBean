"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const path=require("node:path");
function load(contents){
  const result=require("esbuild").buildSync({stdin:{contents,resolveDir:path.join(__dirname,"../src/lib/service")},
    platform:"node",format:"cjs",bundle:true,write:false,external:["*?worker&inline"],define:{"import.meta.env":"{}"}});
  const mod={exports:{}};
  new Function("module","exports","require",result.outputFiles[0].text)(mod,mod.exports,require);
  return mod.exports;
}
const {serviceAccess,savedTool,createServiceAgent}=load('export * from "./access";export * from "../serviceAgent"');
const hostFor=feedback=>({feedback,id:randomUUID,guard(){},blocked:()=>false,sensitive:()=>false,read:async()=>({})});
const execute=kind=>({action:"execute",kind,text:"练习材料\n练习材料\n清单",left:"ab",right:"cd"});
const row=(service,more)=>({service,positive:3,negative:0,confidence:.72,...more});
const snapshot=(...items)=>({enabled:true,items,detailMemory:true,resume:"create",preferredService:"study",changed:true,
  taste:{role:"student"},platform:{id:"foreign"},assistance:{token:"foreign"},resources:{opaque:{}},version:8,
  body:"never project input",path:"fixture/path"});
function access(data,req={action:"home"}){
  return serviceAccess(req,hostFor(async()=>data),()=>{});
}
test("execute reads exactly the requested service, detaches nested fields and never evaluates accessors",async()=>{
  let reads=0;
  const data=snapshot(row("study"),row("create",{method:"list",ruleSource:"kept",recipeV1:5,
    defaults:{rules:["trim","unique"],view:"changes",content:"fixture"},raw:{text:"fixture"}}));
  Object.defineProperty(data,"trace",{get(){reads++;throw Error("extra")}});
  Object.defineProperty(data.items[1],"method",{get(){reads++;return "list"}});
  const memory=await access(data,execute("create")).suggestions();
  assert.deepEqual(memory,{enabled:true,detailMemory:true,items:[row("create",{ruleSource:"kept",recipeV1:5,defaults:{rules:["trim","unique"]}})]});
  assert.equal(reads,0);
  assert.ok(Object.isFrozen(memory)&&Object.isFrozen(memory.items)&&Object.isFrozen(memory.items[0])&&
    Object.isFrozen(memory.items[0].defaults.rules));
  data.items[1].defaults.rules[0]="sort";
  data.items[1].positive=0;
  assert.deepEqual(savedTool(memory).rules,["trim","unique"]);
  assert.equal(memory.items[0].positive,3);
});
test("grant, open acknowledgement, outcome and resource preference have separate shapes",async()=>{
  const data=snapshot(row("study",{method:"recall",mastered:true,defaults:{hints:"hidden"}}));
  const plan=access(data,{action:"plan"});
  assert.deepEqual(await plan.suggestions(),{enabled:true,items:[]});
  assert.deepEqual(await plan.record({event:"open",service:"study",session:randomUUID()}),
    {enabled:true,items:[],detailMemory:true,changed:true});
  assert.deepEqual(await plan.record({event:"undo",service:"study",session:randomUUID()}),
    {enabled:true,items:[],changed:true});
  const resources=await access(data,{action:"resources"}).suggestions();
  assert.deepEqual(resources,{enabled:true,resume:"create",preferredService:"study",items:[row("study",{method:"recall"})]});
});
test("negative votes suppress inference but keep manually pinned recipes available for all 31 masks",async()=>{
  const steps=["trim","compact","unique","sort","number"];
  for(let recipeV1=1;recipeV1<=31;recipeV1++){
    const data=snapshot(row("create",{kept:true,method:"list",ruleSource:"kept",negative:1,recipeV1}));
    const memory=await access(data).suggestions();
    assert.equal(memory.items[0].negative,1);
    assert.equal(memory.items[0].method,undefined);
    assert.deepEqual(savedTool(memory),{ruleSource:"kept",rules:steps.filter((_,i)=>recipeV1&(1<<i))});
    data.items[0].ruleSource="learned";
    assert.equal(savedTool(await access(data).suggestions()).rules,undefined);
  }
});
test("detail consent is independent, methods are service-specific, invalid choices cannot override valid methods",async()=>{
  for(const [kind,methods] of Object.entries({study:["recall","excerpt"],compare:["changes","all"],create:["list","stats","csv","budget","unit"]})){
    for(const method of methods){
      const data=snapshot(row(kind,{method,defaults:{width:"wide",rules:["sort"],view:"changes"}}));
      data.detailMemory=false;
      const memory=await access(data,execute(kind)).suggestions();
      assert.equal(memory.items[0].method,method);
      assert.equal(memory.items[0].defaults,undefined);
    }
  }
  const data=snapshot(row("study",{method:"stats",mastered:true,defaults:{width:"wide",hints:"bad",view:"all"}}),
    row("compare",{method:"changes",defaults:{view:"all",order:"name",rules:["trim"]}}),
    row("create",{method:"recall",mastered:true,recipeV1:32,defaults:{rules:["trim","trim"]}}));
  const study=(await access(data,execute("study")).suggestions()).items[0];
  assert.deepEqual(study,row("study",{mastered:true,defaults:{width:"wide"}}));
  assert.deepEqual((await access(data,execute("compare")).suggestions()).items[0],row("compare",{defaults:{view:"all",order:"name"}}));
  assert.deepEqual((await access(data,execute("create")).suggestions()).items[0],row("create"));
});
test("malformed or ambiguous service records never turn a negative vote into a positive",async()=>{
  for(const items of [[row("board")],[row("study",{negative:"0"})],[row("create"),row("create",{negative:1})],
    [row("focus",{confidence:Infinity})],[row("media",{positive:366})],[Object.create(row("study"))],new Array(300)]){
    assert.deepEqual(await access(snapshot(...items)).suggestions(),{enabled:false,items:[]});
  }
  const revoked=snapshot(row("study"));
  revoked.enabled=1;
  assert.equal((await access(revoked).suggestions()).enabled,false);
});
test("late replies, mid-request blocks and changed profiles never regain access",async()=>{
  let finish,blocked=false,reads=0,expired=false;
  const host=hostFor(()=>{reads++;return new Promise(resolve=>{finish=resolve})});
  host.blocked=()=>blocked;
  const guard=()=>{if(expired)throw Error("profile changed")};
  const call=serviceAccess({action:"home"},host,guard),pending=call.suggestions();
  blocked=true;finish(snapshot(row("study")));
  assert.equal((await pending).enabled,false);
  blocked=false;
  assert.equal((await call.suggestions()).enabled,false);
  assert.equal(reads,1);
  const late=serviceAccess({action:"home"},host,guard).suggestions({signal:new AbortController().signal,until:performance.now()+10});
  assert.equal((await late).enabled,false);
  finish(snapshot(row("create")));
  const stale=serviceAccess({action:"home"},host,guard).suggestions();
  expired=true;finish(snapshot(row("create")));
  await assert.rejects(stale,/profile changed/);
});
test("trusted execute and detail baseline never forward unrelated options, raw values, paths or tokens",async t=>{
  const agent=createServiceAgent(),calls=[];
  t.after(()=>agent.reset());
  const data=snapshot(row("study",{defaults:{width:"narrow",uri:"fixture/path",view:"changes"},method:"fixture"}));
  const host=hostFor(async req=>{calls.push(req);return data});
  const result=await agent.handle({action:"execute",kind:"study",text:"合成练习。第二句合成练习。"},host);
  assert.equal(result.detail,true);
  assert.ok(result.session);
  const opening=calls.find(x=>x.event==="open");
  assert.deepEqual(opening.detail.baseline,{width:"narrow",hints:"shown"});
  assert.deepEqual(opening.detail.origins,{width:"preference",hints:"default"});
  assert.doesNotMatch(JSON.stringify(calls),/fixture|合成练习|foreign/);
  data.detailMemory=false;
  const next=await agent.handle({action:"execute",kind:"study",text:"新的合成练习。"},host);
  assert.equal(next.detail,undefined);
  assert.equal(calls.filter(x=>x.event==="open").at(-1).detail,undefined);
});
test("home preference editing exposes only allowed choices with separately scoped pins",()=>{
  const {homeMemory,tasteChoices}=load('export * from "./cycle/memory"');
  for(const [key,values] of Object.entries({
    role:["student","creator","professional","explorer","office_worker","freelancer","retired","custom"],
    intent:["relax","learn","work","create","discover","news"],
    time:["morning","noon","evening","weekend","anytime"]})){
    for(const value of values)assert.deepEqual(tasteChoices({[key]:value,action:"configure",path:"fixture"}),{[key]:value});
  }
  assert.deepEqual(tasteChoices({role:"constructor",time:"fixture",intent:"__proto__"}),{});
  const data=snapshot(row("create",{kept:true,method:"unit",recipeV1:7,ruleSource:"kept",defaults:{rules:["trim"]}}));
  data.taste.time="anytime";data.taste.prompt="fixture";
  assert.deepEqual(homeMemory(data),{enabled:true,resume:"create",preferredService:"study",taste:{role:"student",time:"anytime"},
    items:[row("create",{kept:true,method:"unit"})]});
  data.enabled=false;
  assert.deepEqual(homeMemory(data),{enabled:false,taste:{},items:[]});
});
test("resource reads limit the selected cell to public buckets and discard foreign signal fields",()=>{
  const {resourceMemory}=load('export * from "./cycle/memory"');
  const day=Math.floor(Date.now()/86400000);
  const data=snapshot();
  let reads=0;
  data.resources={"library/public/guide":{kept:true,day,dismissed:true,uses:3,token:"fixture"},
    "library/network/tool":{useful:true,day:day-46,kept:true},"library/index/unknown":{kept:true},
    "library/index/reference":{day:day-45,uses:8},"library/app/tool":{kept:true},"library/index/data":{day:day+2,uses:8},
    "library/public/data":{uses:9},"board/public/guide":{uses:2}};
  Object.defineProperty(data.resources,"board/app/tool",{get(){reads++;throw Error("other cell")}});
  const value=resourceMemory(data,"library");
  assert.deepEqual(value,{version:8,changed:true,signals:{"library/public/guide":{kept:true,day,dismissed:true,uses:3},
    "library/network/tool":{kept:true},"library/index/reference":{day:day-45,uses:8},"library/app/tool":{kept:true}}});
  assert.ok(Object.isFrozen(value.signals["library/public/guide"]));
  assert.equal(reads,0);
  Object.defineProperty(data.resources,"library/public/guide",{get(){reads++;throw Error("permission only")}});
  assert.deepEqual(resourceMemory(data),{version:8,changed:true,signals:{}});
  assert.equal(reads,0);
  for(const version of [NaN,2.5,-1,"8"])assert.equal(resourceMemory({...data,version}),undefined);
  assert.equal(resourceMemory({...data,enabled:false}),undefined);
});
test("a persisted resource vote and undo never copy opaque host fields back into the journal",async t=>{
  const agent=createServiceAgent(),writes=[];
  t.after(()=>agent.reset());
  const table={},data={enabled:true,items:[],resources:table,version:5};
  const host=hostFor(async req=>{
    if(req.action!=="resourceSignals")return {enabled:false,items:[]};
    if(req.update){
      writes.push(req);
      const {bucket,value}=req.update;
      table[bucket]=value;
      return {...data,version:++data.version,changed:true};
    }
    return data;
  });
  const plan=await agent.handle({action:"resources",key:"fixture",kind:"study",text:""},host);
  assert.equal(plan.scope,"local");
  const item=plan.items[0];
  for(const role of ["practice","guide","media","example","tool","data","reference"])
    table["library/public/"+role]={kept:true,token:"foreign",body:"fixture/path"};
  const send=event=>agent.handle({action:"resourceOutcome",event,id:item.id,session:plan.session},host);
  assert.equal((await send("dismiss")).recorded,true);
  assert.equal((await send("undo")).recorded,true);
  assert.deepEqual(writes[1].update.value,{kept:true});
  assert.doesNotMatch(JSON.stringify(writes),/foreign|fixture/);
  data.enabled=false;
  await assert.rejects(send("keep"),/请检查本次服务的选项/);
  assert.equal(writes.length,2);
});
test("assistance is independent of service memory and carries no token, unrelated actions or raw examples",()=>{
  const {assistanceMemory}=load('export * from "./cycle/memory"');
  const profile={level:4,persistent:true,paused:true,actions:{practice:{accepted:1,dismissed:2,last:123,token:"foreign"},
    excerpt:{accepted:31,dismissed:0},clip:{accepted:1,dismissed:0},resources:{accepted:0,dismissed:30}}};
  const data={...snapshot(),assistance:profile};
  assert.deepEqual(assistanceMemory(data,"study"),{changed:true,profile:{level:4,persistent:true,paused:true,
    actions:{practice:{accepted:1,dismissed:2},resources:{accepted:0,dismissed:30}}}});
  data.enabled=false;
  assert.equal(assistanceMemory(data,"study"),undefined);
  profile.persistent=false;
  assert.deepEqual(assistanceMemory(data,"study"),{changed:false,profile:{level:4,persistent:false,paused:true,actions:{}}});
  profile.level=6;
  assert.equal(assistanceMemory(data,"study"),undefined);
});
test("detail receipts distinguish an open grant from an explicit committed change",()=>{
  const {serviceMemory}=load('export * from "./cycle/memory"');
  const data=snapshot(row("study",{method:"recall"}));
  assert.deepEqual(serviceMemory(data,"detail"),{enabled:true,detailMemory:true,changed:true,items:[]});
  data.detailMemory=false;
  assert.equal(serviceMemory(data,"detail").changed,false);
  data.enabled=false;
  assert.equal(serviceMemory(data,"detail").enabled,false);
});
test("one-session help never claims a persisted vote, even when a different journal supplied changed=true",async t=>{
  const agent=createServiceAgent(),reply={enabled:false,items:[],changed:true,
    assistance:{persistent:false,level:3,paused:false,actions:{}}};
  t.after(()=>agent.reset());
  const host=hostFor(async()=>reply);
  const status=()=>agent.handle({action:"assist",kind:"study",event:"status"},host);
  const session=await status();
  assert.equal(session.ok,true);
  assert.equal(session.persistent,false);
  assert.equal(session.recorded,false);
  reply.assistance.persistent=true;
  assert.equal((await status()).ok,false);
  reply.enabled=true;reply.assistance.paused=true;
  const local=await status();
  assert.equal(local.paused,true);
  assert.equal(local.persistent,true);
});

// Exercise the production readers without a browser, profile, renderer IPC or timers.
function renderer(file,bridge,initial){
  const fs=require("node:fs"),{transformSync}=require("esbuild");
  const source=fs.readFileSync(path.join(__dirname,"../src/platform",file+".ts"),"utf8");
  const code=transformSync(source,{loader:"ts",format:"cjs"}).code;
  const mod={exports:{}},writes=[];
  const api={
    react:{useMemo:fn=>fn(),useCallback:fn=>fn,useEffect(){},useRef:current=>({current}),
      useState:value=>[value?.taste&&initial?initial:value,v=>writes.push(v)]},
    "../../lib/service/cycle/memory":load('export * from "./cycle/memory"'),
    "../../lib/serviceDetails":load('export * from "../serviceDetails"'),
    "../../lib/worldNeeds":load('export * from "../worldNeeds"'),
    "../../lib/unifiedFeedback":{feedbackHost:()=>bridge.enabled},
    "../engineGateway":{invokeBackendEngine:bridge.invoke},
    "../Backdrop":{},"../serviceAgent":{}
  };
  new Function("module","exports","require",code)(mod,mod.exports,key=>api[key]);
  return {...mod.exports,writes};
}
test("desk front end checks consent again after a delayed read and only returns relevant defaults",async()=>{
  const data=snapshot(row("study",{defaults:{width:"wide",hints:"hidden",order:"name",raw:"fixture"}}));
  let reads=0,finish;
  const bridge={enabled:true,invoke:()=>{reads++;return new Promise(resolve=>{finish=()=>resolve({ok:true,feedback:data})})}};
  const {initialDetails}=renderer("serviceDesk/useDetails",bridge);
  const signal=new AbortController().signal;
  assert.equal(await initialDetails("study",signal,true),undefined);
  assert.equal(reads,0);
  const first=initialDetails("study",signal);
  bridge.enabled=false;finish();
  assert.equal(await first,undefined);
  bridge.enabled=true;
  const second=initialDetails("study",signal);
  finish();
  assert.deepEqual(await second,{width:"wide",hints:"hidden"});
  const controller=new AbortController();
  const third=initialDetails("study",controller.signal);
  controller.abort();finish();
  assert.equal(await third,undefined);
  data.detailMemory=false;
  const last=initialDetails("study",signal);
  finish();
  assert.equal(await last,undefined);
});
test("home sends only explicit enumeration choices, supports clear and keeps ephemeral edits off disk",async()=>{
  const calls=[];
  const bridge={enabled:true,invoke:async(op,args)=>{calls.push({op,args});return {ok:true,feedback:snapshot(row("study",{kept:true}))}}};
  const edit={role:"student",action:"configure",intent:"fixture",path:"fixture"};
  const ui=renderer("haven/useHomeSuggestions",bridge,{enabled:true,taste:{},items:[]});
  const desktop=ui.useHomeSuggestions({});
  assert.equal(await desktop.applyTaste(edit),true);
  assert.deepEqual(calls[0],{op:"feedbackCenter",args:{action:"taste",role:"student"}});
  assert.deepEqual(ui.writes[0].items,[row("study",{kept:true})]);
  assert.equal(ui.writes[0].resources,undefined);
  assert.equal(await desktop.applyTaste({intent:"fixture"}),false);
  assert.equal(await desktop.applyTaste({}),true);
  assert.deepEqual(calls[1].args,{action:"taste",clear:true});
  const local=renderer("haven/useHomeSuggestions",bridge);
  assert.equal(await local.useHomeSuggestions({}).applyTaste(edit),true);
  assert.deepEqual(local.writes,[{role:"student"}]);
  assert.equal(calls.length,2);
});
test("an actual home decline leaves manual picks visible and applies only an explicitly retained tool",async t=>{
  const data=snapshot(row("create",{negative:1,ruleSource:"kept",recipeV1:16}),
    row("study",{negative:1,mastered:true}),row("media",{negative:1}),row("focus",{negative:1}),row("compare",{negative:1}));
  const agent=createServiceAgent(),host=hostFor(async()=>data);
  t.after(()=>agent.reset());
  const home=await agent.handle({action:"home",manual:["board","create"]},host);
  assert.equal(home.priority,undefined);
  assert.deepEqual(home.tools,["board","create"]);
  assert.equal(home.mastered,false);
  assert.equal(home.ruleSource,"kept");
  assert.deepEqual(home.rules,["number"]);
  const run=()=>agent.handle({action:"execute",kind:"create",text:"甲\n甲"},host);
  assert.equal((await run()).result.output,"1. 甲\n2. 甲");
  data.items[0].ruleSource="learned";
  assert.equal((await run()).result.output,"甲");
  data.enabled=false;
  assert.equal((await agent.handle({action:"home",selected:["focus"]},host)).scope,"session");
});
test("each of the 16 approved cells admits precisely its 28 public combinations without enumerating the source table",()=>{
  const {resourceMemory}=load('export * from "./cycle/memory"');
  const cells=["library","dev","terminal","forge","data","record","records","talk","player",
    "game","board","pad","life","todo","web","launch"];
  const resources=Object.create(null),day=Math.floor(Date.now()/86400000);
  for(const cell of cells)for(const source of ["public","network","index","app"])
    for(const role of ["practice","guide","media","example","tool","data","reference"])
      resources[[cell,source,role].join("/")]={day,uses:1};
  let visits=0;
  const table=new Proxy(resources,{ownKeys(){throw Error("unbounded traversal")},
    getOwnPropertyDescriptor(target,key){visits++;return Reflect.getOwnPropertyDescriptor(target,key)}});
  const data={enabled:true,resources:table,version:0};
  for(const cell of cells){
    const start=visits;
    const selected=resourceMemory(data,cell).signals;
    assert.equal(Object.keys(selected).length,28);
    assert.equal(visits-start,28);
    assert.ok(Object.keys(selected).every(k=>k.startsWith(cell+"/")));
  }
  assert.deepEqual(resourceMemory(data,"fixture/path").signals,{});
});
