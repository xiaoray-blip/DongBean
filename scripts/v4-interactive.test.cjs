"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {openEngine}=require("../release/engine/engine.cjs");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

function scene(t){
  const service=createServiceAgent(),calls=[];
  const engine=openEngine({routeModel:async payload=>{calls.push(payload.engine);return "provider"}});
  t.after(()=>{service.reset();engine.close()});
  const send=(text,args={})=>service.answer(signal=>engine.interactive({op:"ask",text,...args},signal),()=>{},!!args.private);
  return {engine,calls,send};
}
test("I1、D3、A1 冷启动可独立核验的精确表达式由本机计算，保留模型对照入口",async t=>{
  const {send,calls,engine}=scene(t);
  for(const [q,key] of [
    ["请计算（37 + 13.5）× 2 - 1。","100"],
    ["十七减八乘二等于多少？","1"],
    ["只输出数字：四百零三加上九十八等于几？","501"],
    ["计算 0.1 + 0.2","0.3"],
    ["计算 1/3*6","2"],
    ["请问 7÷16 = ?","0.4375"],
    ["12×(-3.5)","-42"],
    ["100000000000001 - 0.0125","100000000000000.9875"]
  ]){
    const result=await send(q);
    assert.equal(result.response,key,q);
    assert.equal(result.via,"calculation");
    assert.equal(result.reviewId,undefined);
    assert.deepEqual(result.used,[]);
    assert.equal(result.serviceTurn.withinFirst,true);
    assert.equal(result.serviceTurn.firstMs,330);
  }
  assert.equal((await send("计算 9-8",{private:true})).response,"1");
  assert.equal((await engine.dispatch({op:"runtime"})).running,false);
  assert.deepEqual(calls,[]);
  const contrast=await engine.dispatch({op:"ask",text:"计算 9-8"});
  assert.equal(contrast.response,"provider");
  assert.deepEqual(calls,["companion"]);
});

test("C1、I7 有上下文、不完整和含糊的请求不会被当成精确表达式，授权入口不可串用",async t=>{
  const {engine,send,calls}=scene(t);
  for(const text of ["计算 12/0","1/3","解释这条式子 9+7","我的年龄是 8+9 吗？","2026-12-28","1 + 2元","计算 12 34+3","2+3="+"0".repeat(200),
    "3×3≈10","12/08","12-5","2027-02","计算 123^2","Math.max(3,5)","请用模型回答 8+9","十百加一","二十零三加五","1+2=5","计算1+2\n还需整理表格"]){
    assert.equal((await send(text)).response,"provider",text);
  }
  for(const extra of [{history:[{role:"user",content:"说明步骤"}]},{excerpt:"参考材料"},{surface:"webAssistant"}])
    assert.equal((await send("计算 1+2",extra)).response,"provider");
  assert.equal(calls.at(-1),"webAssistant");
  await assert.rejects(engine.interactive({op:"train"}));
  await assert.rejects(engine.interactive({op:"ask",text:"3+2"},AbortSignal.abort()));
});

test("I7、H1 随机组合计算与独立整数对照一致，私密内容不进入网络",async t=>{
  const {send,calls}=scene(t);
  let seed=520;
  const draw=()=>{seed=seed*16807%2147483647;return seed%499+1};
  for(let i=0;i<128;i++){
    const a=draw(),b=draw(),c=draw(),d=draw();
    const result=await send("计算 ("+a+"-"+b+")*"+c+"+"+d,{private:true});
    assert.equal(result.response,String((a-b)*c+d));
    assert.equal(result.via,"calculation");
  }
  assert.equal(calls.length,0);
});

test("TP0 在途提供方无视取消也不能占用本地入口或签出迟到的回执",async t=>{
  for(const surface of [undefined,"webAssistant"]){
    const started=Promise.withResolvers(),delayed=Promise.withResolvers();
    const engine=openEngine({routeModel:async(payload,signal)=>{
      started.resolve({kind:payload.engine,signal});return delayed.promise;
    }});
    t.after(()=>engine.close());
    const ctrl=new AbortController();
    const ask=engine.interactive({op:"ask",text:"空闲",...(surface?{surface}:{})},ctrl.signal);
    const observed=await started.promise;
    assert.equal(observed.kind,surface??"companion");
    ctrl.abort();
    try{
      await assert.rejects(ask,/abort|取消|停止/i);
      assert.equal(observed.signal.aborted,true);
      const next=await engine.interactive({op:"ask",text:"3+8"});
      assert.equal(next.response,"11");
    }finally{delayed.resolve("late")}
  }
});
