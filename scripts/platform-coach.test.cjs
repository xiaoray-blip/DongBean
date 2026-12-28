"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const loaded={exports:{}};
const file=path.join(__dirname,"../src/platform/generated/coachPlan.ts");
const source=buildSync({entryPoints:[file],bundle:true,platform:"node",format:"cjs",write:false});
new Function("module","exports","require",source.outputFiles[0].text)(loaded,loaded.exports,require);
const {buildGuide,startAt,appropriate}=loaded.exports;
const status={manual:false,paused:false,muted:false,available:true,level:3};
const verified={stage:"verified",attempts:1,completed:1,suggestion:{mode:"hint",goal:"discovery"}};
test("discovery stays silent when unavailable; prepared suggestions require an explicit request",()=>{
  assert.equal(appropriate(verified,status),"offer");
  const prepared={...verified,suggestion:{mode:"prepare"}};
  assert.equal(appropriate(prepared,status),"none");
  assert.equal(appropriate(prepared,{...status,manual:true}),"offer");
  for(const patch of [{level:0},{level:1},{level:2},{available:false},{paused:true},{muted:true}]){
    assert.equal(appropriate(verified,{...status,...patch}),"none");
  }
  assert.equal(appropriate(verified,{...status,manual:true,paused:true}),"none");
  assert.equal(appropriate({...verified,stage:"editing"},{...status,manual:true}),"guide");
  assert.equal(appropriate({...verified,stage:"editing"},status),"none");
});
test("help progresses with need and participation, never executes or saves a module",()=>{
  assert.equal(appropriate({stage:"ready",mode:"guide"},status),"guide");
  assert.equal(appropriate({stage:"blocked",attempts:1},status),"hint");
  assert.equal(appropriate({stage:"blocked",attempts:2},status),"guide");
  assert.equal(appropriate({stage:"blocked",attempts:2},{...status,level:2}),"hint");
  assert.equal(appropriate({stage:"verified",completed:2},{...status,level:4}),"reuse");
  assert.equal(appropriate({stage:"verified",completed:3},{...status,level:4}),"none");
});
test("a new field and arbitrary connected operations generate their own guide without inspecting materials",()=>{
  const design={repeat:true,fields:[{id:"a",label:"代号",type:"text"},{id:"b",label:"局部数量",type:"number",required:true}],
    steps:[{id:"m",label:"连接输入",op:"extension.a",from:["a","b"]},
      {id:"n",label:"交叉检查",op:"extension.b",from:["m"]}],
    views:[{label:"检查记录",from:"m",type:"text"},{label:"最终记录",from:"n",type:"text"}]};
  const before=structuredClone(design),guide=buildGuide(design,true);
  assert.deepEqual(design,before);
  assert.equal(guide[startAt(guide,"blocked","b")].title,"填写「局部数量」");
  assert.equal(guide[startAt(guide,"blocked","pending-row")].target,"row");
  assert.equal(guide[startAt(guide,"verified")].key,"m");
  assert.match(guide.find(p=>p.key==="n").text,/连接输入/);
  assert.deepEqual(guide.filter(p=>p.target==="result").map(p=>p.key),["0","1"]);
  assert.equal(buildGuide(design,false).at(-1).target,"run");
});
