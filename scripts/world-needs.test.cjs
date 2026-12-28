"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {outputFiles}=require("esbuild").buildSync({
  entryPoints:["src/lib/worldNeeds.ts"],platform:"node",bundle:true,format:"cjs",write:false
});
const mod={exports:{}};
new Function("module","require",outputFiles[0].text)(mod,require);
const {readWorldNeeds,worldNeeds,projectWorldNeeds}=mod.exports;

test("an empty world stays unassigned until a user chooses a destination",()=>{
  const snapshot=projectWorldNeeds({plans:[{steps:[{kind:"player"}]}],shortcuts:["study"]},
    {shortcuts:["study","physics"]},{space:null});
  assert.deepEqual(worldNeeds({snapshot,memory:{enabled:true,order:["media","study"]}}),{tools:[]});
  const selected=["board","create","study","board","bad"];
  assert.deepEqual(worldNeeds({selected}).tools,["board","create","study"]);
  assert.deepEqual(worldNeeds({allowBoard:false,selected}).tools,["create","study"]);
  assert.equal(worldNeeds({selected}).priority,undefined);
});

test("an interview stays provisional and the projected island contains no titles or raw responses",async t=>{
  const root=process.env.DONGBEAN_TEST_ROOT||path.join(__dirname,"..");
  const {openEngine}=require(path.join(root,"release","engine","engine.cjs"));
  const host=openEngine({clock:()=>new Date(2026,11,21,9,15).getTime()});
  t.after(()=>host.close());
  const send=(op,args={})=>host.dispatch({op,...args});
  const next=(s,op,args={})=>send(op,{sessionId:s.sessionId,turn:s.turn,...args});
  assert.deepEqual(worldNeeds({snapshot:await readWorldNeeds(send)}),{tools:[]});
  const answer=await next(await send("needStart"),"needAnswer",{text:"工作日 09:00 阅读资料，然后看视频"});
  const draft=await next(answer,"needDraft");
  assert.deepEqual(worldNeeds({snapshot:await readWorldNeeds(send)}),{tools:[]});
  const prepared=await next(draft,"needApply");
  const {board}=await send("confirm",{token:prepared.token});
  const snapshot=await readWorldNeeds(send);
  assert.deepEqual(snapshot,{board,plan:["study","media"]});
  assert.equal(worldNeeds({snapshot}).priority,"study");
  assert.deepEqual(worldNeeds({snapshot,manual:["board"]}),{board,tools:["board"]});
  await send("undo");
  assert.deepEqual(worldNeeds({snapshot:await readWorldNeeds(send)}),{tools:[]});
});

test("current unfinished step takes precedence and stale or locked workspace IDs are ignored",()=>{
  const status={boards:[{id:"secret",cells:["board"]},{id:"b",cells:["library","forge","player"]}],
    plans:[{board:"b",next:{kind:"player"},steps:[{kind:"library",done:true},{kind:"forge"},{kind:"player"}]}],
    slot:{id:"secret"},day:{moments:[{id:"gone"},{id:"b"}]}};
  const context={current:{board:"secret"}};
  const project=locked=>projectWorldNeeds(status,context,{space:{current:"gone",locked}});
  assert.deepEqual(project(["secret"]),{board:"b",plan:["media","create"]});
  assert.deepEqual(project(["secret","b"]),{});
  assert.deepEqual(projectWorldNeeds(status,context,{}),{});
  assert.deepEqual(worldNeeds({snapshot:{board:"../x",plan:["media"]}}),{tools:[]});
});

test("the host's suggestion is inert, category-only, consent-bound and suppressed during quiet time",()=>{
  const status={level:3,learn:true};
  const context={enabled:true,level:3,suggestions:[
    {kind:"plan",apps:["site:https://example.org"],confidence:81},
    {kind:"design",title:"private title",apps:["studio"],confidence:74}]};
  const snapshot=projectWorldNeeds(status,context,{space:null});
  assert.deepEqual(snapshot,{suggestion:"board"});
  assert.deepEqual(projectWorldNeeds(status,{...context,enabled:false},{space:null}),{});
  assert.deepEqual(projectWorldNeeds({...status,learn:false},context,{space:null}),{});
  assert.deepEqual(projectWorldNeeds(status,{...context,level:1},{space:null}),{});
  assert.deepEqual(worldNeeds({snapshot,quiet:true,selected:["focus"]}),{tools:["focus"]});
  assert.deepEqual(worldNeeds({snapshot,manual:[]}),{tools:[]});
});

test("only stable, non-rejected methods or explicit pins shape a new session",()=>{
  const memory={enabled:true,preferredService:"create",items:[
    {service:"media",negative:0,positive:1,confidence:.36},
    {service:"study",negative:0,positive:2,confidence:.72},
    {service:"compare",negative:1,positive:3,confidence:.86}]};
  assert.deepEqual(worldNeeds({memory}).tools,["create","study"]);
  assert.deepEqual(worldNeeds({memory:{...memory,enabled:false}}),{tools:[]});
  assert.equal(worldNeeds({memory:{...memory,resume:"focus"}}).priority,"focus");
  assert.deepEqual(worldNeeds({memory,manual:["board"]}),{tools:["board"]});
  assert.deepEqual(worldNeeds({memory,snapshot:{suggestion:"compare"}}).tools,["create","study"]);
});

test("home does not create requests, commit a draft or keep reading after an interruption",async()=>{
  for(const [reply,expected,calls] of [
    [null,{},["status"]],[{quiet:true},{quiet:true},["status"]],
    [{}, {},["status","needContext","spaceRead"]]
  ]){
    const observed=[];
    const snapshot=await readWorldNeeds(async op=>{observed.push(op);return reply});
    assert.deepEqual(snapshot,expected);assert.deepEqual(observed,calls);
  }
  assert.deepEqual(await readWorldNeeds(async()=>{throw Error("private")}),{});
});
