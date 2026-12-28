"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const source=buildSync({stdin:{contents:
  'export * from "./src/lib/advisor39";export * from "./src/lib/capabilities39";',
  resolveDir:path.resolve(__dirname,"..")},bundle:true,platform:"node",format:"cjs",write:false});
const stub={exports:{}};
new Function("module",source.outputFiles[0].text)(stub);
const {advise39,parseAdvice39,capabilities39}=stub.exports;
const options=Object.entries(capabilities39).map(([op,m])=>({op,...m}));
const actions=options.filter(o=>o.kind==="action");
const byOp=op=>options.find(item=>item.op===op);
const advise=(goal,input={})=>advise39({goal,available:actions,recent:[],...input});

test("current intent and order take precedence over an old workflow",()=>{
  const plan={preferred:["agenda","flow","play"],recent:["agenda","play","agenda","play","agenda"].map(byOp)};
  assert.deepEqual(advise("先阅读资料并总结，然后写代码跑实验，最后整理数据表",plan).ops,["read","study","experiment","table"]);
  assert.deepEqual(advise("继续",plan).ops,["flow","play"]);
  assert.deepEqual(advise("今天只想玩游戏",plan).ops,["play"]);
  assert.deepEqual(advise("今天只想看论文",plan).ops,["read"]);
  assert.deepEqual(advise("搜索论文，然后阅读并总结",plan).ops,["search","read","study"]);
  assert.deepEqual(advise("阅读资料，不要同步",plan).ops,["read"]);
  assert.deepEqual(advise("先阅读资料并总结，接下来一起讨论，最后编程",plan).ops,["read","study","ask","experiment"]);
});

test("quiet takes precedence and handles negation, interruptions and durations",()=>{
  for(const [text,minutes] of [["请安静十分钟",10],["勿扰半个小时",30],["我要休息25分钟",25],["别打扰我两小时",120],["今晚别催我",undefined],["我只想放松",undefined],["安静999分钟",undefined]]){
    const r=advise(text,{preferred:["flow"]});
    assert.equal(r.aim,"rest",text);assert.equal(r.quiet,true,text);
    assert.deepEqual(r.ops,[]);assert.equal(r.minutes,minutes,text);
  }
  assert.equal(advise("现在不需要休息，先读论文").aim,undefined);
  assert.deepEqual(advise("不想安静了，陪我玩游戏").ops,["play"]);
  assert.equal(advise("继续写代码",{feedback:"总被打断"}).quiet,true);
  assert.equal(advise("读完后提醒我开会").quiet,undefined);
});

test("explicit refusal never accepts, no carry-over of rejected work or inference from silence",()=>{
  const old={preferred:["study","play"],recent:["study","play","study","play","study"].map(byOp)};
  for(const msg of ["","先不做了","不用了","不要继续","不要读论文也不要玩游戏","保持原样","下次再说","不合适","没有帮助","failed","dismiss","reject"]){
    assert.deepEqual(advise(msg,old).ops,[],msg);
    if(msg)assert.deepEqual(advise("继续论文",{...old,feedback:msg}).ops,[],msg);
  }
  assert.deepEqual(advise("继续读论文",{...old,feedback:"不想看论文，换成下棋"}).ops,["play"]);
  assert.deepEqual(advise("不要继续编程，只看资料",old).ops,["read"]);
});

test("use scoped transitions only on request and when repeated, never as a grant",()=>{
  const recent=["read","study","read","study","read"].map(byOp);
  const evidence={recent};
  assert.deepEqual(advise("接下来怎么办",evidence).ops,["study"]);
  assert.deepEqual(advise("",evidence).ops,["study"]);
  assert.deepEqual(advise("",{recent:recent.slice(2)}).ops,[]);
  assert.deepEqual(advise("",{recent:["read","syncNow","read","syncNow","read"].map(byOp)}).ops,[]);
  assert.deepEqual(advise("接下来怎么办",{recent:recent.slice(2)}).ops,[]);
  assert.deepEqual(advise("下一步",{recent,available:[byOp("read")]}).ops,[]);
  assert.deepEqual(advise("继续",{recent,preferred:["read","table"]}).ops,["table"]);
  assert.deepEqual(advise("继续阅读资料",{preferred:["read","table","ask"]}).ops,["read","table","ask"]);
  assert.deepEqual(advise("只阅读资料",{preferred:["read","table","ask"]}).ops,["read"]);
  assert.deepEqual(advise("继续",{recent,preferred:["read"]}).ops,[]);
  assert.deepEqual(advise("继续下棋",{recent,available:[byOp("read"),byOp("study")]}).ops,[]);
});

test("latest feedback changes the proposed method without learning from a refusal",()=>{
  for(const [last,feedback,op] of [
    ["useSoftware","结果不对","challengeChange"],
    ["experiment","结果不对","calculate"],
    ["ask","答案不对","checkAnswer"],
    ["desktopTransfer","每次都要重复操作","assistTransfer"],
    ["windowAction","每次都要重复操作","assistWindow"],
    ["useSoftware","缺少必要的功能","softwareBrief"],
    ["read","缺少必要的功能","tool"]
  ]){
    const r=advise("继续",{feedback,recent:[byOp(last)],preferred:[last]});
    assert.equal(r.ops[0],op,feedback);
  }
  assert.deepEqual(advise("读论文，算了").ops,[]);
  assert.deepEqual(advise("先写代码，还是取消吧").ops,[]);
  assert.deepEqual(advise("不知道怎么开始").ops,["needStart"]);
});

test("intent across local capabilities stays within the supplied menu without reordering it",()=>{
  const input=structuredClone(actions);
  for(const [goal,op] of [
    ["帮我记住这件事","remember"],["还记得上次的工作吗","recall"],["图片识别","vision"],
    ["提取文档内容","document"],["想做一个换算工具","tool"],["我想创建原生软件","inventNative"],
    ["这次验收失败，修复软件","trialChange"],["跨软件协作","assistTransfer"],["操作窗口","assistWindow"],
    ["第三方程序","program"],["微调模型","trainNext"],["跨设备同步","syncNow"],["拟合曲线","bench"],
    ["训练模型","progressCheck"],["输出文件","exchange"],["设计工作空间","design"],
    ["整理计划","plan"],["日历提醒","agenda"],["绘图","compose"],["检查项目代码","experiment"],
    ["重复操作","flow"],["演示步骤","showWork"],["生成工具教学样本","softwareLessons"]
  ]){
    const r=advise(goal,{available:input});
    assert.ok(r.ops.includes(op),JSON.stringify({goal,r}));
    assert.deepEqual(advise(goal,{available:[byOp(op)]}).ops,[op]);
  }
  assert.deepEqual(input,actions);
  const r=advise("阅读资料，论文研究，检查代码，写程序，整理表格，运行计算，玩游戏，跨设备同步");
  assert.equal(r.ops.length,5);
  assert.equal(new Set(r.ops).size,5);
});

test("concrete improvements can suggest a targeted trial without storing what was said",()=>{
  for(const [goal,aim,skill] of [
    ["试着比较两份资料","compare"],["想把两个窗口并排","layout"],
    ["练习百分比","learn","percent"],["教我算平均值","learn","average"],["复习比例","learn","ratio"]
  ]){
    const r=advise(goal);
    assert.equal(r.aim,aim);assert.equal(r.skill,skill);
  }
  const privateText="保密主题A1X9";
  const profile=JSON.stringify(advise(privateText+" 生态论文"));
  assert.equal(profile.includes(privateText),false);
  for(const s of ["我的密码是123，帮我记住","secret=abc，把它同步","记住我的电话是13800000000"]){
    assert.deepEqual(advise(s).ops,[]);
  }
});

test("models supply a strict subset of action names only, not confirmations or parameters",()=>{
  const available=options.map(o=>o.op).concat("bogus","constructor","__proto__");
  assert.deepEqual(parseAdvice39(' { "ops": ["read", "study"] } ',available),["read","study"]);
  for(const invalid of [
    '{"ops":["read"],"grant":true}','{"ops":["read"],"ops":["ask"]}',
    '{"ops":["read","read"]}','{"ops":["read","study","ask","play","compose","table"]}',
    '{"ops":[{"op":"read","id":"a"}]}','{"ops":["read"],"__proto__":{}}','{"ops":["read"],"token":"x"}',
    '[{"op":"read"}]','\n{"ops":["read"]} text','{"ops":["constructor"]}','{"ops":["bogus"]}',
    '{"ops":["__proto__"]}','{"ops":[null]}','{"ops":["\\u0072ead"]}','{"ops":null}','{}',''.padEnd(2000)
  ])assert.deepEqual(parseAdvice39(invalid,available),[],invalid);
  assert.deepEqual(parseAdvice39('{"ops":["read","study"]}',["study"]),[]);
  for(const item of options.filter(i=>i.kind!=="action")){
    assert.deepEqual(parseAdvice39(JSON.stringify({ops:[item.op]}),available),[]);
    const r=advise(item.label,{available:options});
    assert.equal(r.ops.includes(item.op),false,item.op);
  }
});
