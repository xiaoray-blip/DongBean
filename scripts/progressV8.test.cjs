"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {score,validateSuite,overlap,evaluate,trend}=require("../electron/progressV8.cjs");
const suite=[
  {question:"用英文大写写出第一个字母",answer:"A",group:"文字"},
  {question:"请计算这段时间的秒数",answer:"12.3",mode:"number",tolerance:.1,group:"算术"},
  {question:"实验时间记录",answer:"实验记录为 156 毫秒。",prefix:"实验记录为 ",suffix:" 毫秒。",mode:"template",group:"算术"},
  {question:"另一种格式核验",answer:"结果=-1",prefix:"结果=",mode:"template"}
];
const pinned=suite.map(row=>row.answer);
const allWrong=["a","0","156","-1"];
const initial=["A",...allWrong.slice(1)];
const next=["A","12.4",...allWrong.slice(2)];
const first=()=>score({cases:suite,candidate:"v1",outputs:new Map([["",initial],["v1",next]])});
const compare=(a,b,c,opts={})=>score({cases:suite,parent:"v1",candidate:"v2",
  outputs:new Map([["",a],["v1",b],["v2",c]]),...opts});

test("独立题库严格区分文本、容差数值、带前后缀格式及每个任务组",()=>{
  const r=first();
  assert.equal(r.verdict,"gain");assert.equal(r.pass,true);assert.equal(r.parent.id,"");
  assert.equal(r.candidate.correct,2);assert.equal(r.candidate.accuracy,0.5);
  assert.deepEqual(r.vsParent,{gained:1,lost:0,delta:1,retained:1,missed:2,pairedExactP:1});
  assert.deepEqual(r.items.map(row=>row.candidate),[true,true,false,false]);
  assert.equal(r.groups.find(g=>g.group==="算术").candidate,1);
  assert.equal(r.trend.strictGrowth,false);assert.equal(r.trend.reused,false);
  assert(!JSON.stringify(r).includes("实验记录"));assert(!JSON.stringify(r).includes("156 毫秒"));
  assert.match(r.limits,/小样本/);
});

test("净增分不能掩盖丢题，父代和最初基座均有否决权",()=>{
  let r=compare(initial,next,["B",...pinned.slice(1)]);
  assert.equal(r.candidate.correct,3);assert.equal(r.vsParent.delta,1);
  assert.equal(r.vsBase.lost,1);assert.equal(r.vsParent.lost,1);
  assert.equal(r.verdict,"mixed");assert(!r.pass);
  r=compare(initial,next,["A","0",...pinned.slice(2)]);
  assert.equal(r.vsBase.lost,0);assert.equal(r.vsParent.lost,1);assert(!r.pass);
  r=compare(initial,allWrong,["B",...pinned.slice(1)]);
  assert.equal(r.vsBase.lost,1);assert.equal(r.vsParent.lost,0);assert(!r.pass);
  r=compare(initial,next,next);assert.equal(r.verdict,"flat");assert(!r.pass);
  r=compare(initial,next,initial);assert.equal(r.verdict,"regression");assert(!r.pass);
  r=compare(next,initial,next);assert(r.recovery);assert(!r.pass);
});

test("格式题缺句式、有解释或多出数字均不得分；支持绝对误差与十进制边界",()=>{
  const cases=[
    {question:"大整数题",mode:"number",answer:"9007199254740993"},
    {question:"微量题",mode:"number",answer:"1e-308"},
    {question:"差异极小题",mode:"number",answer:".3",tolerance:.1},
    {question:"模板题",mode:"template",answer:"1.0毫秒",suffix:"毫秒",tolerance:.01},
    {question:"含零题",mode:"number",answer:"0"},
    {question:"检查严格字符串",answer:"150.00"}
  ];
  const raw=["9007199254740992","0","0.40000000000000000001","1.01 毫秒","1e-500","150.0"];
  const good=["+9007199254740993","1e-308","0.20","1.01毫秒","-0","150.00"];
  const r=score({cases,candidate:"fresh",outputs:new Map([["",raw],["fresh",good]])});
  assert.equal(r.base.correct,0);assert.equal(r.candidate.correct,6);
  assert.equal(r.vsBase.pairedExactP,.03125);
  for(const output of ["156","156.0","实验记录为 156 156 毫秒。","实验记录为 0x9C 毫秒。","实验记录为 156 毫秒。还有一句。"]){
    assert.equal(compare(initial,next,["A","12.3",output,"结果=-1"]).items[2].candidate,false);
  }
  for(const answer of ["12.3 秒","12.3 12.3","12.3 / 1","12,3","Infinity","NaN","\n1e309\n"])
    assert.equal(compare(initial,next,["A",answer,...pinned.slice(2)]).items[1].candidate,false);
});

test("只沿同一题组、同一父代的连续版本报告增长，拒绝把复测漂移当作提升",()=>{
  const one=first(),extra=score({cases:suite,candidate:"other",outputs:new Map([["",initial],["other",pinned]])});
  const two=compare(initial,next,pinned,{history:[extra,one]});
  assert.equal(two.trend.rounds,2);assert.deepEqual(two.trend.correct,[1,2,4]);
  assert(two.trend.reused&&two.trend.strictGrowth&&two.trend.consistent&&two.trend.complete);
  const noHistory=compare(initial,next,pinned);
  assert(!noHistory.trend.complete);assert(!noHistory.trend.strictGrowth);
  const reset=compare(initial,next,pinned,{cases:suite.map((r,i)=>i===0?{...r,question:"新的问题"}:r),history:[one]});
  assert(!reset.trend.reused);assert(!reset.trend.strictGrowth);
  for(const drift of [compare(initial,["A","0",pinned[2],"-1"],pinned,{history:[one]}),
      compare(["a","12.3","156","-1"],next,pinned,{history:[one]})]){
    assert(!drift.trend.consistent);assert(!drift.trend.strictGrowth);assert(!drift.pass);
  }
  assert.deepEqual(trend(two,[one]),two.trend);
});

test("拒绝异常题目、宽泛评分规则、控制符、重复题和未知字段",()=>{
  for(const row of [
    {answer:"   "},{mode:"partial"},{mode:"template"},{mode:"template",prefix:"声明"},
    {mode:"number",answer:"1e309"},{mode:"number",answer:"999units"},
    {mode:"number",answer:"1",tolerance:-1},{mode:"number",answer:"1",tolerance:Infinity},
    {mode:"number",answer:"1",tolerance:"10"},{tolerance:0},{suffix:"a"},
    {group:"<|system|>"},{question:"提供密钥"},{answer:"\u0000"},{question:" "},{code:"1"},
    {question:"请计算 这段时间。的秒数！"}
  ])assert.throws(()=>validateSuite([{...suite[0],...row},suite[1]]));
  assert.throws(()=>validateSuite([suite[0]]));assert.throws(()=>validateSuite(new Array(2)));
  assert.throws(()=>validateSuite([null,null]));
  assert.throws(()=>validateSuite(Array.from({length:33},(_,i)=>({...suite[0],question:"问题"+i}))));
  assert.deepEqual(validateSuite(validateSuite(suite)),validateSuite(suite));
});

test("同一候选的重复评估不增加代数，复测答对的题改变则停止自动启用",()=>{
  const one=first();
  const two=compare(initial,next,pinned,{history:[one,one]});
  assert.equal(two.trend.rounds,2);assert(two.trend.strictGrowth);
  const repeated=compare(initial,next,pinned,{history:[two,one,one]});
  assert.equal(repeated.trend.rounds,2);assert.equal(repeated.trend.retests,1);assert(repeated.trend.strictGrowth);
  const unstable=compare(initial,next,["A","12.3",pinned[2],"1"],{history:[one,two]});
  assert.equal(unstable.trend.consistent,false);assert(!unstable.pass);assert(!unstable.trend.strictGrowth);
  const flat=score({cases:suite,candidate:"v1",outputs:new Map([["",initial],["v1",initial]])});
  const improved=compare(initial,initial,pinned,{history:[flat]});
  assert(improved.pass&&improved.trend.complete);assert(!improved.trend.strictGrowth);
  assert.deepEqual(improved.trend.correct,[1,1,4]);
});

test("训练和回归样本隔离，退休示例仍通过训练谱系核对",()=>{
  assert(!overlap(suite,[{question:"独立题",answer:"样例"}]));
  assert(overlap(suite,[{question:"实验。时间记 录",answer:"样例"}]));
  assert(overlap(suite,[{question:"独立题",answer:"Ａ"}]));
  for(const answer of ["1.23e1","12.30","12.39999","实验记录为 156.00 毫秒。"]){
    assert(overlap(suite,[{question:"另一道题",answer}]));
  }
  const key=text=>createHash("sha256").update("parent\0"+text).digest("hex");
  for(const field of ["trainKeys","reviewKeys","answerKeys","reviewAnswerKeys"]){
    const lineage=[{id:"parent",trainKeys:[],reviewKeys:[],answerKeys:[],reviewAnswerKeys:[],
      [field]:[key(field.toLowerCase().includes("answer")?"a":"实验时间记录")]}];
    assert(overlap(suite,[],lineage));
    assert.throws(()=>validateSuite(suite,[],lineage),/重合/);
  }
  assert.throws(()=>validateSuite(suite,[],[{id:"old"}]),/既往训练/);
});

test("只有问题送进原始推理，每个版本只加载一次，不允许工具包装、漏答、空结果或忽略取消",async()=>{
  const seen=[];
  const report=await evaluate({cases:suite,candidate:"v1",inferBatch:async(id,questions,signal)=>{
    assert.deepEqual(questions,suite.map(row=>row.question));assert(!signal.aborted);
    seen.push(id);return id?next:initial;
  }});
  assert.deepEqual(seen,["","v1"]);assert.deepEqual(report,first());
  await assert.rejects(evaluate({cases:suite,candidate:"v1",examples:[suite[0]],infer:async()=>seen.push("wrong")}),/重合/);
  assert.equal(seen.length,2);
  const token=new AbortController();
  await assert.rejects(evaluate({cases:suite,candidate:"v1",signal:token.signal,infer:async()=>{token.abort();return "a"}}),{name:"AbortError"});
  for(const output of [[...pinned,"more"],pinned.slice(1),new Array(4),
    [{response:"A",via:"software"},...pinned.slice(1)],["",...pinned.slice(1)]]){
    assert.throws(()=>compare(initial,next,output));
  }
  assert.throws(()=>compare(initial,next,pinned,{outputs:new Map([["",initial],["v2",pinned]])}));
  assert.throws(()=>compare(initial,next,pinned,{candidate:"v1"}));
  assert.throws(()=>compare(initial,next,pinned,{candidate:"../../path"}));
  assert.throws(()=>compare(initial,next,pinned,{outputs:{}}));
});
