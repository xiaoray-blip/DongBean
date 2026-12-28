"use strict";
// Simulate only model replies. Every plan is checked in the real QuickJS workers.
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {build}=require("./engine-build.cjs");
let api;
before(async()=>{
  const code=await build(path.resolve(__dirname,"../src/lib/softwareV4.ts"));
  const mod={exports:{}};
  new Function("module","require",code)(mod,require);
  api=mod.exports;
});
function model(...replies){
  const calls=[];
  async function ask(system,question,local,signal){
    assert.equal(local,true);
    signal.throwIfAborted();
    calls.push({system,question});
    assert.ok(replies.length,"意外的额外模型调用");
    return replies.shift();
  }
  return {ask,calls};
}
const steps=(...items)=>JSON.stringify({steps:items});
const job={name:"节省率",text:"输入逗号分隔的两个正数 a,b，计算 (b-a)/b*100，保留两位小数加百分号。",
  tests:[{input:"77,250",expected:"69.20%"},{input:"122,80",expected:"-52.50%"}]};
const rate="function transform(input){const [a,b]=input.split(',').map(Number);return ((b-a)/b*100).toFixed(2)+'%';}";
const basic={v:1,version:1,name:"简表",stateful:false,steps:[{kind:"clean"},{kind:"upper"}],
  tests:[{input:" xyz ",expected:"XYZ"}]};
const withScript=code=>({...basic,steps:[{kind:"js",code}]});
test("a malformed native plan recovers from the requested operations without revealing examples",async()=>{
  const {ask,calls}=model("{}",steps("lower"));
  const inOut={name:"整理",text:"删除首尾空白，转为大写，按行去重",tests:[
    {input:"  mix51\nMix51 ",expected:"MIX51"},{input:"a  b\nc",expected:"A  B\nC"}]};
  const made=await api.create(inOut,null,ask,undefined,{textRecovery:true,attempts:2});
  assert.equal(made.verification.strategy,"composition");
  assert.deepEqual(made.app.steps.map(s=>s.kind),["trim","upper","unique"]);
  assert.equal(calls.length,1);
  assert(!JSON.stringify(calls).includes("mix51"));
  const bad=model("{}");
  await assert.rejects(api.create({...inOut,tests:[...inOut.tests,{input:"x",expected:"wrong"}]},null,bad.ask,
    undefined,{textRecovery:true,attempts:1}),/未通过/);
});

test("本地规划多步管线并在隔离环境重复核对，移植后可处理新输入",async()=>{
  const {ask,calls}=model("\x60\x60\x60json\n"+steps("clean","upper","unique","sort")+"\n\x60\x60\x60");
  const result=await api.create({name:"名单",text:"每行去除首尾空白，删除空行、大写、去重、升序。",
    tests:[{input:" pear \nApple\npear\n\n",expected:"APPLE\nPEAR"}]},null,ask);
  assert.equal(calls.length,1);
  assert.equal(result.attempts,1);
  assert.equal(result.passed,1);
  assert.deepEqual(result.app.steps.map(s=>s.kind),["clean","upper","unique","sort"]);
  const portable=api.validate(JSON.parse(JSON.stringify(result.app)));
  assert.deepEqual(portable,result.app);
  assert.deepEqual(await api.check(portable),{pass:true,passed:1,total:1});
  assert.deepEqual(await api.run(portable,"z\r\nA\rZ\n\t\nb"),{text:"A\nB\nZ",state:""});
});
test("模型编写专用运算，首次失败后改写且验收输入、答案与异常不回传",async()=>{
  const {ask,calls}=model(steps("js"),"function transform(input){throw Error(input);return 'x'}",
    steps("js"),"\x60\x60\x60js\n"+rate+"\n\x60\x60\x60");
  const result=await api.create(job,null,ask);
  assert.equal(result.attempts,2);
  assert.equal(result.repairs.length,1);
  assert.equal(result.passed,2);
  assert.equal(calls.length,4);
  assert.match(result.app.steps[0].code,/toFixed/);
  for(const {input,expected} of job.tests){
    assert(!JSON.stringify(calls).includes(input));
    assert(!JSON.stringify(calls).includes(expected));
  }
  assert.equal((await api.run(result.app,"100,120")).text,"16.67%");
});
test("更新保留旧版验收，拒绝冲突、缺少用例、容量溢出和旧版退步",async()=>{
  const tasks={text:"增加去重",name:"新简表",tests:[{input:"xyz\nxyz",expected:"XYZ"}]};
  const before=JSON.stringify(basic);
  const {ask,calls}=model(steps("clean","unique","upper"));
  const result=await api.create(tasks,basic,ask);
  assert.equal(result.app.version,2);
  assert.equal(result.regressions,1);
  assert.equal(result.passed,2);
  assert.deepEqual(result.app.tests,[...basic.tests,...tasks.tests]);
  assert(!JSON.stringify(calls).includes("xyz"));
  const unavailable=()=>assert.fail("输入无效时不应调用模型");
  await assert.rejects(api.create({...tasks,tests:[]},null,unavailable));
  await assert.rejects(api.create({...tasks,tests:[{input:" xyz ",expected:"改变"}]},basic,unavailable),/冲突/);
  await assert.rejects(api.create({...tasks,tests:Array.from({length:api.maxCases},(_,i)=>({input:String(i),expected:""}))},basic,unavailable));
  const fixed=model(steps("upper","unique"));
  const repaired=await api.create(tasks,basic,fixed.ask);
  assert.equal(repaired.verification.strategy,"postprocess");
  assert.equal(repaired.verification.history[0].regressions,1);
  assert.equal(repaired.passed,2);
  const bad=model(steps("lower","unique"),steps("lower","unique"),"function transform(input){return input.toLowerCase()}");
  await assert.rejects(api.create(tasks,basic,bad.ask),/三轮/);
  assert.equal(JSON.stringify(basic),before);
});
test("外来升级只接受新版本，拒绝抹除本机验收题或扩大私有状态授权，安装前另行复测",async()=>{
  const test={input:"abc",expected:"ABC"};
  const update={...basic,version:2,tests:[test,...basic.tests]};
  assert.deepEqual(api.upgrade(update,basic),update);
  assert.throws(()=>api.upgrade(basic,basic),/版本号/);
  assert.throws(()=>api.upgrade(basic,update),/版本号/);
  assert.throws(()=>api.upgrade({...update,tests:[test]},basic),/用例/);
  assert.throws(()=>api.upgrade({...update,tests:[{...basic.tests[0],expected:"abc"}]},basic),/用例/);
  assert.throws(()=>api.upgrade({...update,stateful:true,steps:[{kind:"store"}],
    tests:[{...test,expectedState:"秘密"}]},basic),/授权/);
  const modified=api.upgrade({...update,steps:[{kind:"lower"}]},basic);
  assert.equal((await api.check(modified)).pass,false);
  const saved={...basic,stateful:true,steps:[{kind:"store"}],tests:[{...test,expectedState:"ABC"}]};
  assert.throws(()=>api.upgrade({...saved,version:2,tests:[{...test,expectedState:"abc"}]},saved),/用例/);
  assert.throws(()=>api.validate({...update,tests:[test,test]}),/重复/);
});
test("状态只通过已授权模块读写，状态和最终输出分别验收，脚本之间相互隔离",async()=>{
  const {ask,calls}=model(steps("clean","append","count"));
  const previous="PRIVATE-LINE";
  const {app}=await api.create({stateful:true,name:"随手记",text:"清理后追加到已有记录，只返回累计行数。",
    tests:[{input:" A  ",state:previous,expected:"2",expectedState:previous+"\nA"}]},null,ask);
  assert(!JSON.stringify(calls).includes(previous));
  const first=await api.run(app,"今日");
  assert.deepEqual(first,{text:"1",state:"今日"});
  assert.deepEqual(await api.run(app," 明日 ",first.state),{text:"2",state:"今日\n明日"});
  assert.equal((await api.check({...app,tests:[{input:"一",expected:"1",expectedState:"错误"}]})).pass,false);
  await assert.rejects(api.run(basic,"x","秘密"),/无状态/);
  const add={...app,steps:[{kind:"accumulate"}]};
  assert.deepEqual(await api.run(add,"-4","19"),{text:"15",state:"15"});
  await assert.rejects(api.run(add,"坏数据","19"),/计算失败/);
  const mixed={...app,steps:[{kind:"js",code:"String.prototype.toUpperCase=()=>'';return input;"},
    {kind:"upper"},{kind:"store"},{kind:"js",code:"return input.length;"}]};
  assert.deepEqual(await api.run(mixed,"ab","old"),{text:"2",state:"AB"});
});
test("拒绝未知模块、恶意权限、状态越权、伪数组、额外属性和取值器",async()=>{
  let read=false;
  for(const patch of [
    {v:2},{version:0},{version:1.5},{stateful:true},{state:"secret"},{grant:true},
    {steps:[{kind:"__proto__"}]},{steps:[{kind:"toString"}]},{steps:[{kind:"open",file:"x"}]},
    {steps:[{kind:"clean",code:"return input"}]},{steps:[{kind:"store"}]},
    {steps:[{kind:"js",code:"return fetch(input)"}]},
    {tests:[]},{tests:new Array(2)},{tests:[{input:"",expected:"",grant:true}]},
    {tests:[{get input(){read=true;return ""},expected:""}]},
    JSON.parse('{"__proto__":{"write":true}}')
  ])assert.throws(()=>api.validate({...basic,...patch}));
  assert.equal(read,false);
  const injected=model(steps("store"),JSON.stringify({steps:["js"],tests:[]}),"return process.env;");
  await assert.rejects(api.create(job,null,injected.ask),/三轮/);
  assert.equal(injected.calls.length,3);
});
test("恶意数据保持文本，来宾无宿主接口，禁止截断、无限循环与时间依赖",async()=>{
  const input='";throw Error(1);({"grant":true})';
  assert.deepEqual(await api.run(withScript("return input;"),input),{text:input,state:""});
  assert.equal((await api.run(withScript("return [typeof Buffer,typeof module,typeof exports,typeof Deno].join(',');"),"")).text,
    "undefined,undefined,undefined,undefined");
  for(const code of ["return input.repeat(5001);","while(true){}return '';","return Math['ran'+'dom']();","return {grant:true};"])
    await assert.rejects(api.run(withScript(code),"x"),/隔离计算/);
  await assert.rejects(api.run(basic,"a".repeat(4001)));
});
test("取消在规划和隔离执行中均生效，不能触发修正或发布",async()=>{
  const generation=new AbortController();
  let calls=0;
  await assert.rejects(api.create(job,null,async()=>{
    calls++;generation.abort();return steps("js");
  },generation.signal),{name:"AbortError"});
  assert.equal(calls,1);
  const execution=new AbortController();
  const pending=api.check(withScript("while(true){}return '';"),execution.signal);
  setTimeout(()=>execution.abort(),20);
  await assert.rejects(pending,{name:"AbortError"});
});
