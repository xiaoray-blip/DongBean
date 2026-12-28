"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const child=require("node:child_process");
const {compile}=require("./compile-engine.cjs");
const {synthesize}=require("../electron/synthesisV6.cjs");
const name="一键分析";
const fixture=(steps,tests,stateful=false)=>({v:1,version:1,name,stateful,steps,tests});
test("portable native tools run with only the verified in-package host and no installed C compiler or cargo registry",async t=>{
  const tmp=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(tmp,"m23-portable-")),dir=path.join(root,"engine");
  t.after(()=>{
    assert.equal(fs.realpathSync.native(root),root);assert.equal(path.dirname(root),tmp);
    assert.match(path.basename(root),/^m23-portable-[\w-]{6}$/);
    fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:120});
  });
  await compile(dir);
  const {packNative}=require("./pack-native23.cjs");
  await packNative(dir);
  const kit=path.join(dir,"native23");
  assert.deepEqual(fs.readdirSync(kit).sort(),["LICENSE.txt","app-cli.bin","app-gui.bin"]);
  const previous=child.spawn,home=os.homedir;
  os.homedir=()=>{throw Error("runtime looked for a private registry")};
  const launches=[];
  child.spawn=(file,...args)=>{launches.push(path.basename(file));assert.equal(path.basename(file),"tool.exe");return previous(file,...args)};
  t.after(()=>{child.spawn=previous;os.homedir=home});
  const api=require(path.join(dir,"nativeBuildV7.cjs"));
  const info=api.describeNative();
  assert(info.available);assert.match(info.compiler,/portable/i);
  const texts=fixture([{kind:"trim"},{kind:"upper"}],[{input:"  hello  ",expected:"HELLO"}]);
  const built=await api.buildNative(texts,undefined,{inputs:["  qpe56 "],trials:[{input:"ab t",expected:"AB T"}]});
  assert.equal(built.passed,2);assert.equal(built.outputs[0],"QPE56");assert.equal(built.nativeSteps,1);
  assert(!Buffer.from(built.base64,"base64").includes("qpe56"));
  const learn=[["0.120","120"],["0.75","750"],["1.25","1250"]].map(([input,expected])=>({input,expected}));
  const calc=await api.buildNative(fixture(synthesize(learn).steps,learn),undefined,{inputs:["0.093","x"]});
  assert.equal(calc.nativeSteps,1);assert.deepEqual(calc.outputs,["93","输入无效"]);
  const state=fixture([{kind:"append"},{kind:"js",code:"return input.split('\\n').join(' ');"}],
    [{input:"green",expected:"red green",state:"red",expectedState:"red\ngreen"}],true);
  const memory=await api.buildNative(state,undefined,{gui:{title:name,fields:[{label:"记录",kind:"multiline"}]},inputs:[{input:"月",state:"日"}]});
  assert.deepEqual(memory.outputs,["日 月"]);assert.deepEqual(memory.states,["日\n月"]);
  const gui={title:name,theme:"rose",separator:"|",layout:"columns",fields:[
    {label:"文本",kind:"text"},{label:"数量",kind:"number",min:0,max:500},
    {label:"分组",kind:"choice",options:["组一","组二"]},{label:"启用",kind:"check"}]};
  const form=fixture([{kind:"js",code:"return input.split('|').join(',');"}],[{input:"ABC|11|组二|1",expected:"ABC,11,组二,1"}]);
  const a=await api.buildNative(form,undefined,{gui}),opt={gui,expectedSha256:a.sha256};
  assert.equal(a.guiPassed,1);assert.equal(a.fingerprint,info.fingerprint);
  assert.equal((await api.buildNative(form,undefined,opt)).sha256,a.sha256);
  await assert.rejects(api.buildNative(form,undefined,{...opt,gui:{...gui,theme:"blue"}}),/程序摘要/);
  const target=path.join(root,"单独运行");fs.mkdirSync(target);
  const file=path.join(target,"program.exe");
  fs.writeFileSync(file,Buffer.from(a.base64,"base64"),{flag:"wx"});
  assert.deepEqual(fs.readdirSync(target),["program.exe"]);
  const run=fields=>child.spawnSync(file,["--fields"],{input:JSON.stringify({fields}),encoding:"utf8",
    env:{SystemRoot:"C:\\Windows"},cwd:target,windowsHide:true,timeout:6000});
  assert.deepEqual(JSON.parse(run(["☀","5","组一","0"]).stdout),{text:"☀,5,组一,0",state:""});
  assert.equal(run(["x","-1","组一","0"]).status,2);
  fs.appendFileSync(file,"invalid");
  assert.notEqual(run(["x","9","组一","0"]).status,0);
  const count=launches.length;
  fs.appendFileSync(path.join(kit,"app-gui.bin"),"corrupt");
  assert.equal(api.describeNative().available,false);
  await assert.rejects(api.buildNative(form,undefined,opt));
  assert.equal(launches.length,count);
  const signed=path.join(root,"signed");
  fs.mkdirSync(signed);
  for(const name of ["nativeBuildV7.cjs","vaultV3.cjs","nativeToolV7.c","nativeGuiV8.c"])
    fs.copyFileSync(path.join(dir,name),path.join(signed,name),fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(signed,"distribution23.json"),"{}",{flag:"wx"});
  os.homedir=home;
  assert.equal(require(path.join(signed,"nativeBuildV7.cjs")).describeNative().available,false);
});
