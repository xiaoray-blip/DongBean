"use strict";
// Run a real offline toolchain in separate temporary directories. No installation
// is selected by a test, and no previously published executable is trusted.
const {test,before,after}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),child=require("node:child_process");
const {createHash}=require("node:crypto"),{compile}=require("./compile-engine.cjs");
const {synthesize}=require("../electron/synthesisV6.cjs");
const root=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(root,"dongbean-build-test-"));
const seconds=require("./fixtures/seconds-v2.json");
const sha=b=>createHash("sha256").update(b).digest("hex");
const host=require("../electron/nativeBuildV7.cjs").describeNative();
const native=(title,fn)=>test(title,{skip:!host.available&&host.reason},fn);
let api,intercept;
before(async()=>{
  await compile(dir);
  // The test-only hook substitutes one *answer* after the real process exits.
  // The production builder is unmodified and has no testing switch.
  const spawn=child.spawn;
  child.spawn=(...args)=>{
    const result=spawn(...args);
    if(intercept&&path.basename(args[0])==="tool.exe"&&args[1][0]==="--json")intercept(result);
    return result;
  };
  try{api=require(path.join(dir,"nativeBuildV7.cjs"))}finally{child.spawn=spawn}
});
after(()=>{
  assert.equal(fs.realpathSync.native(dir),dir);assert.equal(path.dirname(dir),root);
  assert.match(path.basename(dir),/^dongbean-build-test-[\w-]{6}$/);
  fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:150});
});
const app=(steps,tests,stateful=false)=>({v:1,version:1,name:"已验收工具",stateful,
  steps:steps.map(k=>typeof k==="string"?{kind:k}:k),tests});
function learn(pairs){
  const tests=pairs.map(([input,expected])=>({input,expected}));
  return app(synthesize(tests).steps,tests);
}
native("已发布版本的摘要须在启动程序前匹配",async()=>{
  let started=0;intercept=()=>{started++};
  try{
    await assert.rejects(api.buildNative(app(["upper"],[{input:"hi",expected:"HI"}]),undefined,
      {inputs:["new data"],expectedSha256:"0".repeat(64)}),/程序摘要不一致/);
    assert.equal(started,0);
  }finally{intercept=null}
});
const affine=()=>learn([["0.120","120"],["0.75","750"],["1.25","1250"]]);
function binary(result){
  const bytes=Buffer.from(result.base64,"base64");
  assert.equal(sha(bytes),result.sha256);
  assert.equal(bytes.length,result.bytes);
  assert.equal(bytes.readUInt16LE(0),0x5a4d);
  assert.equal(bytes.readUInt16LE(bytes.readUInt32LE(60)+4),0x8664);
  assert.match(result.license,/Bellard/);
  assert.equal(result.fingerprint,host.fingerprint);
  assert(result.checks.includes("reproducible-build"));
  return bytes;
}
test("拒绝动态命令、编译选项、路径、自定义权限、状态注入、异常数组与无效代理属性",async()=>{
  let accesses=0;
  for(const args of [{compiler:"cl.exe"},{args:[]},{binary:"tool.exe"},{output:"."},
    {inputs:[{input:"abc",state:"private"}]},{inputs:["x".repeat(4001)]},{inputs:["柚\n梨\n\u0000"]},{trials:[{input:"xyz",expected:"x",file:"."}]},
    {inputs:new Array(3)},{get inputs(){accesses++;return []}}]){
    await assert.rejects(api.buildNative(seconds,undefined,args));
  }
  assert.equal(accesses,0);
  for(const code of ["return require('fs')","return process.env","return globalThis","return eval(input)"])
    await assert.rejects(api.buildNative({...seconds,steps:[{kind:"js",code}]}));
  await assert.rejects(api.buildNative({...seconds,capabilities:["network"]}));
  const controller=new AbortController();controller.abort();
  await assert.rejects(api.buildNative(seconds,controller.signal),{name:"AbortError"});
});
native("模板校验失败立即停用，重新复制未改动的模板后可重新检查",async()=>{
  const file=path.join(dir,"nativeToolV7.c"),original=fs.readFileSync(file);
  try{
    fs.appendFileSync(file,"\n/* changed */");
    assert.equal(api.describeNative().available,false);
    await assert.rejects(api.buildNative(seconds),/变化/);
  }finally{fs.writeFileSync(file,original)}
  assert.equal(api.describeNative().fingerprint,host.fingerprint);
});
native("主验收与附加验收都在编译前运行，出错、超时、停止均不发布",async()=>{
  await assert.rejects(api.buildNative({...seconds,tests:[{input:"1",expected:"1111"}]}),/原定义/);
  await assert.rejects(api.buildNative(seconds,undefined,{trials:[{input:"1",expected:"1111"}]}),/附加/);
  await assert.rejects(api.buildNative(app([{kind:"js",code:"while(true){}return input;"}],[{input:"a",expected:"a"}])),/原定义/);
  const stop=new AbortController(),call=api.buildNative(seconds,stop.signal);
  stop.abort();await assert.rejects(call,{name:"AbortError"});
});
native("直接编译学习到的换算、聚合和百分比规则，独立结果与参考环境一致",async()=>{
  const fixtures=[
    [affine(),["2.51","1e307","3.12e-3","3x",""],["2510","输入无效","3.12","输入无效","输入无效"]],
    [learn([["1,9,3","3"],["5,4,9","5"],["6,8,1,9","7"]]),["1,2,3,4","93,101,88","2, ,1"],["2.5","93","输入无效"]],
    [learn([["8,10","25.00%"],["4,2","-50.00%"],["12,15","25.00%"]]),["16,18","13,3","0,1"],["12.50%","-76.92%","输入无效"]]
  ];
  for(const [tool,inputs,expected] of fixtures){
    const value=await api.buildNative(tool,undefined,{inputs});
    binary(value);assert.equal(value.nativeSteps,1);assert.equal(value.guestSteps,0);
    assert.deepEqual(value.outputs,expected);assert.match(value.source,/if\(!numeric\(RULE_/);
  }
});
native("真实 Windows EXE 的 UTF-8 管道、换行、许可、越界拒绝与跨次编译一致性",async()=>{
  const tool=app(["clean","unique","sort","reverse"],[{input:"  a\nb\na\n",expected:"b\na"}]);
  const result=await api.buildNative(tool,undefined,{trials:[{input:" \r\n  中文乙\r 中文甲 ",expected:"中文甲\n中文乙"}],
    inputs:["😀\n甲\n😀","\t\r","柚\n梨\n🍬"]});
  const file=path.join(dir,"test-tool.exe");
  const exe=binary(result);
  assert.equal(result.nativeSteps,4);assert.equal(result.passed,2);
  fs.writeFileSync(file,exe,{flag:"wx"});
  const run=(args,input)=>child.spawnSync(file,args,{env:{SystemRoot:"C:\\Windows"},cwd:dir,windowsHide:true,
    timeout:6000,encoding:"utf8",input});
  assert.equal(run(["--line"]," alice\nbob\r\n").stdout,"bob\nalice");
  assert.equal(run(["--license"],"").stdout,result.license);
  assert.equal(run([],"🍬\n🍬\n").stdout,"🍬");
  for(const [args,input] of [[["--other"],"a"],[[],"a".repeat(4001)],[[],Buffer.from([0xfe,0xfe])],[["--json"],"bad"]]){
    const r=run(args,input);assert.equal(r.status,2);assert.equal(r.stdout,"");
  }
  const second=await api.runNative(tool,"z\n b \n z");
  assert.equal(second.text,"z\nb");assert.equal(second.sha256,result.sha256);
});
native("自定义函数只作为字节常量，原生运行隔离状态，不携带示范与调用内容",async()=>{
  const trap='/*\n#include "not-a-header.h"\n*/\nreturn input.toUpperCase();';
  const tool=app(["append",{kind:"js",code:trap}],[{input:"uniqueCase703",state:"prior456",
    expected:"PRIOR456\nUNIQUECASE703",expectedState:"prior456\nuniqueCase703"}],true);
  const built=await api.buildNative(tool,undefined,{inputs:[{input:"new346",state:"ctx951"},"after"]});
  const bytes=binary(built);
  assert.deepEqual(built.outputs,["CTX951\nNEW346","AFTER"]);
  assert.deepEqual(built.states,["ctx951\nnew346","after"]);
  assert.equal(built.guestSteps,1);assert.equal(built.nativeSteps,1);
  assert.doesNotMatch(built.source,/not-a-header|uniqueCase703|prior456|new346|ctx951/);
  for(const text of ["uniqueCase703","prior456","new346","ctx951"])assert(!bytes.includes(text));
  const add=app(["accumulate"],[{input:"3",state:"4",expected:"7",expectedState:"7"}],true);
  const value=await api.runNative(add,"0.5",undefined,"1.25");assert.equal(value.text,"1.75");assert.equal(value.state,"1.75");
});
native("只对固定验收题的语义差异重新编译，实时输入的差异绝不更换程序",async()=>{
  const tool=affine();
  let counter=0;
  function inject(index){
    counter=0;
    intercept=proc=>{
      if(++counter!==index)return;
      const emit=proc.stdout.emit.bind(proc.stdout);
      proc.stdout.emit=(event,...args)=>event==="data"?emit(event,Buffer.from('{"text":"DIFFERENT","state":""}')):emit(event,...args);
    };
  }
  try{
    inject(1);
    const repaired=await api.buildNative(tool,undefined,{inputs:["2.3"]});
    assert.equal(repaired.nativeSteps,0);assert.equal(repaired.guestSteps,1);
    assert(repaired.checks.includes("reference-rebuild"));assert.equal(repaired.outputs[0],"2300");
    inject(4);
    await assert.rejects(api.buildNative(tool,undefined,{inputs:["2.3"]}),/原生结果/);
    assert.equal(counter,4);
  }finally{intercept=null}
});
