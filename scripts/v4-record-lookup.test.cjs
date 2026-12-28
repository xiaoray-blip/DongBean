"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {openEngine}=require("../release/engine/engine.cjs");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

function fixture(t,options={}){
  const service=createServiceAgent(),calls=[];
  const engine=openEngine({...options,routeModel:async p=>{calls.push(p.engine);return "provider"}});
  t.after(()=>{service.reset();engine.close()});
  const ask=(text,args={})=>service.answer(signal=>engine.interactive({op:"ask",text,...args},signal),()=>{},!!args.private);
  return {engine,calls,ask};
}

test("I1、I7 明确的记录查找只交付唯一原值，顺序变化及多列选择不依赖模型",async t=>{
  const {engine,ask,calls}=fixture(t);
  for(const [text,value] of [
    ["甲组的负责人是小庄，乙组的负责人是小米。甲组的负责人是谁？只写原文。","小庄"],
    ["小青的项目是手绘；小秋的项目是拼贴；小林的项目是速写。谁的项目是拼贴？只写姓名。","小秋"],
    ["西仓库的台灯为白色，东仓库的台灯为灰色。哪个仓库的台灯为白色？只写方位。","西"],
    ["旧址的编号为131，新址的编号为308。新址的编号是多少？只写编号。","308"],
    ["A区内的设备是待修的，B区内的设备是可用的。哪个区内有可用设备？只写编号。","B"],
    ["班次\t站台\t去向\nD10\t01\t北站\nD22\t03\t南站\n查询：班次=D10，只写站台","01"]
  ]){
    const row=await ask(text);
    assert.equal(row.response,value,text);
    assert.equal(row.via,"localTool");assert.equal(row.localOnly,true);
    assert.equal(row.serviceTurn.withinFirst,true);
    assert.equal(row.reviewId,undefined);
  }
  assert.deepEqual(calls,[]);assert.equal((await engine.dispatch({op:"runtime"})).running,false);
});

test("I4 交叉属性按原记录投影，交换对象、值、数量和顺序均不复用上一答",async t=>{
  const {ask,calls}=fixture(t);
  const colors=["紫","绿","黄","黑","棕","红","蓝","橙"];
  const categories=["文件夹","货架","展柜","信封","书包","纸箱","收纳袋"];
  const contents=["资料卡","插图","纪念章","笔记本","会员证","文件","标签"];
  for(let i=0;i<192;i++){
    const count=2+(i%7),kind=categories[i%7],item=contents[(i*3)%7];
    const pairs=Array.from({length:count},(_,j)=>[colors[(i+3*j)%8],colors[(5*j+1+i)%8]+"色"]);
    const [key,value]=pairs[(i*17+1)%count];
    if(i%2)pairs.reverse();
    const records=pairs.map(([a,b])=>a+kind+"中的"+item+"是"+b+"的").join("，");
    const text=records+"。哪个"+kind+"中有"+value+item+"？只写颜色。";
    const row=await ask(text);
    assert.equal(row.response,key);assert.equal(row.via,"localTool");
    assert.equal(row.serviceTurn.withinFirst,true);
  }
  assert.equal(calls.length,0);
});

test("I8 省略、冲突、否定、自由解释、已有上下文以及非唯一查找一律交还正常问答",async t=>{
  const {ask,calls}=fixture(t);
  const q="A组的班次是早班，B组的班次是晚班。哪个组的班次是早班？只写编号。";
  for(const text of [q.replace("B组","A组"),q.replace("晚班","早班"),q.replace("B组","其中"),
    q.replace("班次是晚班","人数为5"),q.replace("是早班","不是早班"),q.replace("B组","该组"),
    q.replace("早班？","午班？"),q.replace("编号","颜色"),q+"解释你的推理。","用模型回答："+q,
    "班次\t班次\t站台\nD1\tD2\t01\nD2\tD3\t02\n查询：班次=D1，只写站台",
    "班次\t站台\nD1\t北\nD1\t西\n查询：班次=D1，只写站台",
    "班次\t站台\nD1\t北\nD2\t西\n查询：班次=D9，只写站台"]){
    assert.equal((await ask(text)).response,"provider",text);
  }
  for(const ctx of [{excerpt:"补充内容"},{history:[{role:"user",content:"沿用上文"}]}])
    assert.equal((await ask(q,ctx)).response,"provider");
  assert.equal(calls.length,15);
  const model=fixture(t,{answerTools:false});
  assert.equal((await model.ask(q)).response,"provider");
  assert.equal((await model.ask("1+2")).response,"provider");
  assert.equal(model.calls.length,2);
});
