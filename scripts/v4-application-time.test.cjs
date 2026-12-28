"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],
  platform:"node",bundle:true,format:"cjs",external:["*?worker&inline"],write:false}).outputFiles[0].text;
function setup(t) {
  const mod={exports:{}};
  new Function("module","require",bundle)(mod,require);
  const service=mod.exports.createServiceAgent();
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,changed:true,items:[]})};
  return {host,service,send:request=>service.handle(request,host)};
}
const list={action:"execute",kind:"create",text:"a\nb\na",rules:["unique"]};
async function by(ms,work){
  const cancel=new AbortController();
  try{return await Promise.race([work,delay(ms,0,{signal:cancel.signal}).then(()=>assert.fail("等待超过用例截止时间"))])}
  finally{cancel.abort()}
}

const guard=()=>{},live=()=>false;
test("TP1 本机读取逾期时直接释放并废止本次信号，不接受同步晚到结果",async t=>{
  const {service}=setup(t);
  let now=0;
  t.mock.method(performance,"now",()=>now);
  for(const family of ["native","readFiles","pickFolder","voice"]){
    let signal,calls=0;
    await assert.rejects(service.application(family,async token=>{
      signal=token;calls++;now+=family==="voice"?83_000:18_001;return "late";
    },guard,live),/超时|等待|到期/);
    assert.equal(signal.aborted,true);
    assert.equal(calls,1);
    assert.equal(service.canStartBackground(),true);
  }
  assert.equal(service.activity().length,0);
});

test("I10 原生项目的两次确认分别受限，确认以外的工作共用原计算预算",async t=>{
  const {service}=setup(t);
  let now=0;
  t.mock.method(performance,"now",()=>now);
  const run=async(_signal,prompt)=>{
    assert.equal(typeof prompt,"function");
    await prompt(async()=>{now+=85_000});
    now+=9_000;
    await prompt(async()=>{now+=70_000});
    now+=8_999;
    return "checked";
  };
  assert.equal(await service.application("native",run,guard,live),"checked");
  await assert.rejects(service.application("native",async(signal,prompt)=>{
    const result=await run(signal,prompt);
    now+=2;
    return result;
  },guard,live),/超时|等待|到期/);
  await assert.rejects(service.application("readFiles",async(_signal,prompt)=>prompt(async()=>1),guard,live),/失效/);
  await assert.rejects(service.application("pickFolder",async(_signal,prompt)=>{
    await prompt(async()=>{});
    await prompt(async()=>{});
  },guard,live),/失效/);
});

test("P0 取消先于失联的原生选择器，迟到的确认不恢复任务或生成目录凭据",async t=>{
  const {service}=setup(t);
  const late=Promise.withResolvers(),entered=Promise.withResolvers();
  let called=0;
  const pending=service.application("pickFolder",async(signal,prompt)=>{
    const result=await prompt(()=>{entered.resolve(signal);return late.promise});
    called++;return result;
  },guard,live);
  const rejected=assert.rejects(pending);
  const token=await by(100,entered.promise);
  service.reset();
  await by(180,rejected);
  assert.equal(token.aborted,true);
  assert.equal(service.canStartBackground(),true);
  late.resolve("ignored");
  await delay(4);
  assert.equal(called,0);
  assert.equal(service.activity().length,0);
});
test("T7 确认超过上限时不读取选中的目录，不再发起下次检查",async t=>{
  const {service}=setup(t);
  let now=0,calls=0;
  t.mock.method(performance,"now",()=>now);
  await assert.rejects(service.application("native",async(signal,prompt)=>{
    await prompt(async()=>{now+=120_001});
    calls++;
    signal.throwIfAborted();
    return "ignored";
  },guard,live),/超时|等待|到期/);
  assert.equal(calls,0);
});
