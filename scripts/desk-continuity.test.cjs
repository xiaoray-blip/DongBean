"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {outputFiles}=require("esbuild").buildSync({
  entryPoints:["src/lib/deskContinuity.ts"],define:{"import.meta.env":"{}"},platform:"node",bundle:true,format:"cjs",write:false
});
const mod={exports:{}};
new Function("module","require",outputFiles[0].text)(mod,require);
const {sealDesk,unsealDesk,validateDesk,mediaSignature,lastDesk,saveDesk,restoreDesk,forgetDesk}=mod.exports;
const sheet={mode:"compare",values:["item,cost\ntea,2","item,cost\ntea,3"],sample:false,filter:true,calculated:true};
const media={mode:"media",sample:true,signature:"",position:3.2,start:"0",end:"6",note:"wave"};
const note={mode:"study",paragraphs:["开头","月亮绕着地球转。"],index:1,notes:"测试笔记",shortened:false,word:"月亮",
  cards:[{key:"月亮",excerpt:"月亮绕着地球转。",front:"____绕着地球转。"}]};
const tool={mode:"create",card:{v:1,recipe:"list",name:"清单",numbered:false,params:[]},input:"A\nA\nB",result:"A\nB"};

test("local checkpoints round-trip all four desks without file identities or execution authority",async()=>{
  for(const draft of [sheet,note,media,tool]){
    const saved=await sealDesk({...draft,path:"synthetic",fileName:"synthetic",autoRun:true});
    assert.deepEqual(Object.keys(saved).sort(),["cipher","iv","key","mode","version"]);
    assert.equal(saved.key.extractable,false);
    const roundtrip=await unsealDesk(structuredClone(saved),draft.mode);
    assert.deepEqual(roundtrip,draft);
  }
});
test("a wrong desk, unsupported schema or damaged checkpoint fails closed",async()=>{
  const saved=await sealDesk(sheet);
  await assert.rejects(unsealDesk(saved,"media"));
  await assert.rejects(unsealDesk({...saved,version:7},"compare"));
  new Uint8Array(saved.cipher)[0]^=1;
  await assert.rejects(unsealDesk(saved,"compare"));
});
test("only bounded data, validated tool recipes and a real current paragraph can be restored",()=>{
  for(const invalid of [{...note,index:9},{...note,notes:"a".repeat(64001)},
    {...tool,card:{...tool.card,recipe:"custom-code"}},{...tool,card:{...tool.card,script:"untrusted"}},
    {...media,position:Infinity},{...media,sample:false},{...sheet,values:["one"]},null,{},[]])
    assert.throws(()=>validateDesk(invalid));
});
test("media matching ignores filenames and distinguishes different selected content",async()=>{
  const a=await mediaSignature(new File(["demo"],"a.webm"));
  assert.equal(a,await mediaSignature(new File(["demo"],"b.webm")));
  assert.notEqual(a,await mediaSignature(new File(["diff"],"a.webm")));
});
test("no storage or private mode denies access before opening the store",async()=>{
  const saved=Object.getOwnPropertyDescriptors(globalThis);
  try{
    Object.defineProperty(globalThis,"indexedDB",{configurable:true,value:{open(){assert.fail("private storage access")}}});
    Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem:()=>JSON.stringify({privacyMode:true})}});
    assert.equal(await lastDesk(),undefined);
    await assert.rejects(saveDesk(sheet),/私密/);
    await assert.rejects(restoreDesk("study"),/私密/);
    await assert.rejects(forgetDesk(),/私密/);
  } finally{
    for(const key of ["localStorage","indexedDB"]){
      if(saved[key])Object.defineProperty(globalThis,key,saved[key]);
      else delete globalThis[key];
    }
  }
});
