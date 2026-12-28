"use strict";
// Pure renderer contracts. All inputs and results are synthetic and in memory.
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");

const code=buildSync({stdin:{
  contents:[
    'export * from "./platform/world/intent";',
    'export * from "./platform/world/recipe";',
    'export {buildBoard} from "./lib/service/adaptive/geometry";',
    'export {isAllocation,isCandidateId} from "./platform/adaptive/evidence";',
    'export {cottageDetails} from "../tools/island-scene/Cottage.js";'
  ].join("\n"),resolveDir:path.join(__dirname,"../src")
},bundle:true,format:"cjs",platform:"node",write:false,define:{"import.meta.env":"{}"}}).outputFiles[0].text;
const fixture={exports:{}};
new Function("module","exports","require",code)(fixture,fixture.exports,require);
const {compile,change,parseScene,presets,buildBoard,isAllocation,cottageDetails,sceneRequest,maxFile}=fixture.exports;
const start=spec=>compile({version:1,spec,seed:buildBoard(spec),steps:[]});

test("route explicit construction only, not other requests or compound operations",()=>{
  assert.equal(sceneRequest("帮我建一座3D小屋"),"house");
  assert.equal(sceneRequest("在小岛上放一棵树"),"tree");
  assert.equal(sceneRequest("把火箭模型的照片按日期排序"),undefined);
  for(const text of ["我想画小屋","找三维小屋教程","帮我建一座3D小屋并联网","3D模型.json","我想休息"])
    assert.equal(sceneRequest(text),undefined);
});

test("each preset and non-template assembly round-trips independently of model access",()=>{
  const specs=Object.keys(presets).map(preset=>({preset}));
  for(const style of ["stack","row","ring"])
    specs.push({preset:"custom",recipe:{style,shapes:["box","sphere","cone","cylinder"]}});
  for(const spec of specs){
    const scene=start(spec);
    assert.deepEqual(parseScene(JSON.stringify(scene.recipe)),scene);
    assert.ok(scene.parts.length>=2);
    assert.ok(!("allocation" in scene.recipe));
  }
});

test("edits are reversible and real geometry responds to layout, height and spacing",()=>{
  const initial=start({preset:"house"});
  const operation={op:"repeat",count:3,layout:"row",gap:.5,rise:.3};
  const row=change(initial,operation);
  assert.equal(row.parts.length,6);
  assert.ok(row.parts[4].size[1]>row.parts[0].size[1]);
  for(const setting of [{layout:"ring"},{gap:1.2},{rise:-.2},{count:4}]){
    assert.notDeepEqual(change(initial,{...operation,...setting}).parts,row.parts);
  }
  const painted=change(initial,{op:"paint",index:0,color:"#aabbcc"});
  const more=change(painted,{op:"attach",shape:"sphere",index:1,width:.5,height:.5,offset:0,color:"#abcdef"});
  assert.equal(more.parts.length,3);
  assert.notEqual(initial.parts[0].color,painted.parts[0].color);
  assert.deepEqual(compile({...more.recipe,steps:more.recipe.steps.slice(0,-1)}),painted);
  const turned=change(change(more,{op:"turn"}),{op:"mirror"});
  assert.deepEqual(parseScene(JSON.stringify(turned.recipe)).parts,turned.parts);
});

test("malformed or unbounded recipes fail before they can be applied",()=>{
  const {recipe}=start({preset:"house"});
  for(const override of [{version:2},{extra:1},{spec:{preset:"custom"}},{steps:[{op:"unknown"}]},
      {steps:[{op:"turn",extra:1}]},{steps:Array(25).fill({op:"turn"})},
      {steps:[{op:"paint",index:0,color:"invalid"}]},
      {steps:[{op:"repeat",layout:"ring",count:64,gap:.5,rise:0}]},
      {steps:[{op:"attach",index:0,shape:"box",width:1,height:1,color:"#eeeeee",offset:0}]},
      {seed:recipe.seed.map(p=>({...p,position:[0,-4,0]}))}]){
    assert.throws(()=>parseScene(JSON.stringify({...recipe,...override})));
  }
  assert.throws(()=>parseScene(" ".repeat(maxFile+1)));
  assert.throws(()=>parseScene('{"__proto__":{}}'));
  assert.throws(()=>change(start({preset:"tree"}),{op:"repeat",layout:"row",count:2,gap:NaN,rise:0}));
});

test("cold start stays unknown and invalid or partial evidence is hidden",()=>{
  const step={name:"shape",mode:"tool",passed:0,total:0,ms:0,verified:true};
  const report={mode:"tool",source:"none",reason:"offline",steps:[step],calls:0,budget:0,reused:false};
  assert.ok(isAllocation(report));
  assert.equal(step.total,0);
  for(const bad of [undefined,{}, {...report,steps:[]},{...report,steps:[{...step,passed:2}]},
    {...report,steps:[{...step,observed:{accepted:-1,rejected:1}}]}])assert.equal(isAllocation(bad),false);
});

test("cottage trim follows edits without affecting solids, other presets or replay",()=>{
  const house=start({preset:"house"});
  const render=({parts,recipe})=>cottageDetails(parts,recipe);
  const before=JSON.stringify(house);
  const trim=render(house);
  assert.ok(trim.length>10&&trim.length<64);
  for(const p of trim){
    assert.ok(p.size.every(n=>Number.isFinite(n)&&n>0));
    assert.ok(p.position.every(Number.isFinite));
    assert.ok(p.position[1]>=p.size[1]/2-1e-6);
  }
  assert.equal(JSON.stringify(house),before);
  const copy=change(house,{op:"repeat",count:3,layout:"row",gap:.3,rise:.2});
  assert.equal(render(copy).length,trim.length*3);
  const turned=change(change(copy,{op:"turn"}),{op:"mirror"});
  assert.deepEqual(render(turned),render(parseScene(JSON.stringify(turned.recipe))));
  const latch=parts=>render(parts).find(p=>p.shape==="sphere").position;
  const [x,y,z]=latch(house);
  assert.deepEqual(latch(change(house,{op:"turn"})),[z,y,-x]);
  assert.deepEqual(latch(change(house,{op:"mirror"})),[-x,y,z]);
  assert.deepEqual(render(start({preset:"custom",recipe:{style:"stack",shapes:["box","cone"]}})),[]);
  assert.deepEqual(render(start({preset:"tree"})),[]);
});

test("candidate withdrawal is bound to the exact report and never issued for a missing or malformed id",async()=>{
  const reports={exports:{}};
  const calls=[];
  const input=require("node:fs").readFileSync(path.join(__dirname,"../src/platform/adaptive/reports.ts"),"utf8");
  const source=require("esbuild").transformSync(input,{loader:"ts",format:"cjs"}).code;
  const deps={
    "./evidence":fixture.exports,
    "../../lib/unifiedFeedback":{feedbackHost:()=>true},
    "../engineGateway":{invokeBackendEngine:async(op,body)=>{calls.push({op,body});return {ok:true,discarded:true}}}
  };
  new Function("module","exports","require",source)(reports,reports.exports,id=>deps[id]);
  const id=require("node:crypto").randomUUID(),signal=new AbortController().signal;
  for(const value of [undefined,null,"",id+"!",id.slice(0,-1),"public"]){
    assert.equal(await reports.exports.discardCandidate("board",value,signal),false);
  }
  assert.equal(await reports.exports.discardCandidate("board",id,signal),true);
  assert.deepEqual(calls,[{op:"serviceAgent",body:{action:"discardCandidate",kind:"board",candidateId:id}}]);
});
