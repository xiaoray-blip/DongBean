"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:[path.join(__dirname,"../src/platform/assistance/contract.ts")],
  platform:"node",format:"cjs",bundle:true,write:false});
const fixture={exports:{}};
new Function("module","exports","require",bundle.outputFiles[0].text)(fixture,fixture.exports,require);
const {usable,guidanceRequest}=fixture.exports;
const offer={id:"example",action:"list",title:"整理",detail:"按行整理。",label:"先看看",rules:["trim","unique"],verified:true};

test("only finite verified recipes are editable in the current kind",()=>{
  assert.equal(usable("create",offer),true);
  for(const patch of [{id:"not valid"},{action:"other"},{verified:false},{rules:[]},
      {rules:["trim","trim"]},{rules:["run"]},{label:null},{detail:"a".repeat(4096)}]){
    assert.equal(usable("create",{...offer,...patch}),false);
  }
  assert.equal(usable("study",offer),false);
  assert.equal(usable("compare",{...offer,action:"review",index:0}),true);
  for(const index of [undefined,-1,NaN,1.2])assert.equal(usable("study",{...offer,action:"practice",index}),false);
});

test("specific local media shortcuts leave general dialogue and home intact",()=>{
  for(const text of ["字幕在哪里？","找字幕功能","怎么给视频加字幕","怎么加字幕"])
    assert.equal(guidanceRequest("media",text),"subtitle");
  assert.equal(guidanceRequest("media","带我剪第一部作品"),"first");
  assert.equal(guidanceRequest("create","下一步怎么做"),"ask");
  assert.equal(guidanceRequest("compare","找相关资料"),"resources");
  assert.equal(guidanceRequest("haven","下一步怎么做"),undefined);
  for(const text of ["先不要加字幕","字幕是什么意思","字幕怎么加到网站","推荐三本书","怎么加字幕并自动上传"])
    assert.equal(guidanceRequest("media",text),undefined);
});

function loadRenderer(name,imports,window={}){
  const result=buildSync({entryPoints:[path.join(__dirname,"../src/platform/"+name+".ts")],
    platform:"node",format:"cjs",write:false});
  const loaded={exports:{}};
  new Function("module","exports","require","window",result.outputFiles[0].text)(
    loaded,loaded.exports,key=>{assert.ok(Object.hasOwn(imports,key),key);return imports[key]},window);
  return loaded.exports;
}
test("local tool output and its question never enter later history; review identifiers come from the trusted reply",async()=>{
  const requests=[];
  let response;
  const {askQuestion}=loadRenderer("help/conversation",{
    "../../lib/store":{loadState:()=>({privacyMode:false})},
    "../engineGateway":{invokeBackendEngine:(op,args)=>{assert.equal(op,"ask");requests.push(args);return response}}
  },{dongBeanEngine:{}});
  let turns=[];
  for(const via of ["software","correction"]){
    response={via,response:"local result",reviewId:"receipt-"+via};
    turns=await askQuestion("study",turns,{role:"user",content:"local query"},"");
    assert.equal(turns.at(-1).reviewId,response.reviewId);
    assert.ok(turns.slice(-2).every(turn=>turn.localOnly));
  }
  response={via:"cloud",response:"ordinary answer"};
  turns=await askQuestion("study",turns,{role:"user",content:"ordinary query"},"");
  assert.deepEqual(requests.at(-1).history,[]);
  assert.ok(turns.at(-1).reviewId);
  await askQuestion("study",turns,{role:"user",content:"continue"},"");
  assert.deepEqual(requests.at(-1).history.map(t=>t.content),["ordinary query","ordinary answer"]);
});

test("permission changes invalidate in-flight replies but allow the next explicit task",async()=>{
  const events=new EventTarget();
  const {assistSignal}=loadRenderer("assistance/lifetime",{},events);
  const first=assistSignal();
  events.dispatchEvent(new Event("dongbean:assist-permission"));
  assert.equal(first.aborted,true);
  const next=assistSignal();
  assert.equal(next.aborted,false);
  events.dispatchEvent(new Event("playmate:profile-reset"));
  assert.equal(next.aborted,true);
  assert.equal(assistSignal().aborted,false);
});
