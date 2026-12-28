const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const mod={exports:{}};
new Function("module",buildSync({stdin:{contents:'export * from "./workflow22";export * from "./livingRun";',resolveDir:path.resolve(__dirname,"../src/lib")},platform:"node",bundle:true,write:false,format:"cjs",external:["*?worker&inline"]}).outputFiles[0].text)(mod);
const {runSteps,defaultRule22,packAutomation22,cleanAutomation22,accepts22,sleep22,verifyRun22}=mod.exports;
const rule=(op,options)=>({...defaultRule22(op),...options});
const board=rules=>({design:{steps:rules.map(r=>r.op),automation:packAutomation22(rules),cells:[{kind:"pad",id:"m"},{kind:"data",id:"sheet"}]},values:{m:"笔记",sheet:"1,2,3"}});
const run=(b,opts={})=>runSteps(b,"a\na\nb",true,new AbortController().signal,()=>{},opts);

test("自动化条件分支、跨面板和有限循环使用同一个事务内的值",async()=>{
  const b=board([rule("unique"),rule("data"),rule("pad",{repeat:2,gate:"contains",match:"b"}),rule("numbers",{gate:"missing",match:"b"}),rule("publish",{from:"sheet"})]);
  const trace=[];
  const out=await run(b,{authorized:true,trace:t=>trace.push(t)});
  assert.equal(out.values.m,"笔记\na\nb\na\nb");
  assert.deepEqual(out.outputs,["a\nb"]);
  assert(trace.some(x=>x.includes("跳过")));
  assert.equal(b.values.sheet,"1,2,3");
});
test("等待本次输入事件后要求本人核准，处理编辑后的结果",async()=>{
  const b=board([rule("trim",{actor:"human",trigger:"event"}),rule("publish")]);
  await assert.rejects(run(b),/核对并授权/);
  await assert.rejects(run(b,{authorized:true}),/流程窗口/);
  const steps=[];
  const out=await run(b,{authorized:true,decide:async d=>{steps.push(d.kind);return d.kind==="event"?" x ":d.input+"确认"}});
  assert.deepEqual(steps,["event","review"]);
  assert.equal(out.text,"x 确认");
});
test("停止等待后不再继续，撤销全部中间结果",async()=>{
  const b=board([rule("data"),rule("publish",{trigger:"delay",seconds:15})]);
  const c=new AbortController();
  const job=runSteps(b,"new",true,c.signal,()=>{},{authorized:true});
  c.abort();
  await assert.rejects(job,/停止/);
  assert.equal(b.values.sheet,"1,2,3");
  await sleep22(5,new AbortController().signal);
});
test("拒绝注入未知动作、错误次数和超长等待",()=>{
  for(const options of [{op:"exec"},{actor:"shell"},{from:"../"},{repeat:9},{seconds:3601},{gate:"eval"}])
    assert.throws(()=>packAutomation22([rule("data",options)]));
  const saved=packAutomation22([rule("data")]);
  assert.equal(saved,cleanAutomation22(saved));
  assert.equal(cleanAutomation22(""),"");
  assert.throws(()=>verifyRun22([rule("trim",{trigger:"time",at:1})],{authorized:true}),/24/);
  assert.throws(()=>verifyRun22(Array(6).fill(rule("trim",{repeat:8})),{authorized:true}),/40/);
  assert.throws(()=>verifyRun22(Array(9).fill(rule("summarize")),{authorized:true}),/8/);
  assert.equal(accepts22(rule("pad",{gate:"less",match:"0"}),"功耗 -22"),true);
});
test("配置错位后不执行，模型和沙箱必需本轮授权",async()=>{
  const b=board([rule("data")]);b.design.steps=["publish"];await assert.rejects(run(b),/设置不一致/);
  for(const r of [rule("dev"),rule("forge"),rule("summarize"),rule("trim",{actor:"pair"})])
    await assert.rejects(run(board([r])),/授权/);
});
