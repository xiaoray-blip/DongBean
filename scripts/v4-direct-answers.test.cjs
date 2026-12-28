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
test("A1、I1 当前消息的独立批量计算和清单整理采用已核验本机能力",async t=>{
  const {send,calls,engine}=scene(t);
  for(const [question,expected] of [
    ["请逐行计算：\n(2.1+1.9)/2\n七乘八\n6 × 5","2\n56\n30"],
    ["逐行计算，仅输出结果：\n1/3*3\n-2+3\n(-1.2)*5","1\n1\n-6"],
    ["按行去重，保留首次出现的顺序：\n茶\n梨\n茶\n茶\n梨\n苹果","茶\n梨\n苹果"],
    ["请去掉每行首尾空格，再去重并编号：\n  west \n west\n east \nmid ","1. west\n2. east\n3. mid"],
    ["为以下清单逐行编号：\r\n红\r\n蓝\r\n红","1. 红\n2. 蓝\n3. 红"],
    ["统计以下文本的非空行数：\n第一行\n\n第二行\n另有 99 行匹配，未展开。","3"],
    ["以下数字按行求和：\n100000000000001.0002\n-0.0002\n-1","100000000000000"],
    ["计算以下数字的平均值：\n-0.5\n0.3\n0.2","0"]
  ]){
    const result=await send(question,{private:true});
    assert.equal(result.response,expected);
    assert.equal(result.via,"localTool");
    assert.equal(result.localOnly,true);
    assert.equal(result.reviewId,undefined);
    assert.equal(result.feedbackId,undefined);
    assert.deepEqual(result.used,[]);
    assert.equal(result.serviceTurn.withinFirst,true);
    assert.equal(result.serviceTurn.firstMs,330);
  }
  assert.deepEqual(calls,[]);
  assert.equal((await engine.dispatch({op:"runtime"})).running,false);
});
test("A1、I7 非封闭任务、歧义、条件变化和指定模型不得部分接管",async t=>{
  const {send,calls,engine}=scene(t);
  const base="按行去重：\n蓝\n蓝\n红";
  for(const q of ["按行去重但保留所有重复：\n红\n红","用模型"+base,"按行去重：\n红\n\n红","按行去重：\n红\n 红 ",
    "解释如何逐行计算：\n1+1\n2+2","逐行计算：\n3+3\n4÷0","逐行计算：\n四加五\n发邮件给小李",
    "逐行计算：\n1+2\n2026-10-21","逐行计算：\n1/3\n123*0.3","以下数字按行求和：\n1,024\n120",
    "计算以下数字的平均值：\n1\n2\n2","以下数字按行求和：\n-2\n未定\n1",
    "计算以下数字的平均值：\n123\n1e19","逐行计算：\n"+"8+4\n".repeat(45)]){
    assert.equal((await send(q)).response,"provider",q);
  }
  for(const extra of [{history:[{role:"user",content:"需要理由"}]},{excerpt:"本次资料"},{surface:"webAssistant"}])
    assert.equal((await send(base,extra)).response,"provider");
  assert.equal((await engine.dispatch({op:"ask",text:base})).response,"provider");
  assert.ok(calls.length>0);
});
test("A1 输入内的求和、均值和逐行计算与独立随机对照一致，不保留输入",async t=>{
  const {send,calls}=scene(t);
  let seed=805;
  const draw=()=>((seed=seed*16807%2147483647)%4501)-2250;
  for(let i=0;i<80;i++){
    const values=Array.from({length:8},draw);
    const input=values.join("\n"),sum=values.reduce((a,b)=>a+b);
    for(const [q,key] of [["以下数字按行求和：\n"+input,String(sum)],
      ["计算以下数字的平均值：\n"+input,String(sum/8)],
      ["逐行计算：\n"+values.map(n=>n+"*3+5").join("\n"),values.map(n=>n*3+5).join("\n")]]){
      const out=await send(q);
      assert.equal(out.response,key);
      assert.equal(out.serviceTurn.withinFirst,true);
    }
  }
  assert.deepEqual(calls,[]);
});
