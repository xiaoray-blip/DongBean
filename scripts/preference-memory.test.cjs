"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {observe,forget,candidates}=require("../electron/feedbackSignals.cjs");
const {recall,trainingRows}=require("../electron/preferenceMemory.cjs");

const sample="demo@example.invalid";
const now=d=>new Date(2025,2,1+d,19).getTime();
const flow=(at,mode,day,...steps)=>({at,mode,day,title:sample,board:sample,steps:steps.map(kind=>({kind,label:sample}))});
function routines(...extra){
  const state={};
  const flows=[flow("07:43","cards",1,"library","dev"),flow("14:12","grid",2,"player","pad"),
    flow("20:48","single",1,"web","data"),...extra];
  for(let d=0;d<2;d++)observe(state,{op:"needApply",preview:{flows}},{applied:true},now(d));
  return state;
}
const ask=(state,question)=>recall(state,{question}).answer;
const addStyle=state=>{
  const identity={voice:"brief",personality:"warm"};
  observe(state,{op:"identity",identity,preview:identity},{applied:true},now(0));
};

test("次序、时段、日程与窗口布局是独立事实，支持同义表达及不同问法",()=>{
  const s=routines();
  for(const [question,answer] of [
    ["我通常在什么时间读论文和写程序？","上午"],
    ["我平常把记笔记与观影放在哪个时段？只需回答上午、下午或晚上。","下午"],
    ["我之前查找资料、制作表格的流程，哪个先？只写做表格或查资料。","查资料"],
    ["我的观影与笔记习惯里，第二步是什么？","做笔记"],
    ["我的阅读和编程先后顺序是怎样的？","先阅读资料，再编写代码。"],
    ["我经常看视频之后接着做什么？","做笔记"],
    ["我晚上一般先干什么？","查资料"],
    ["我通常上午做什么？","阅读资料、编写代码"],
    ["我习惯在哪些日子安排看视频与做笔记？","周末"],
    ["我平时看视频和记笔记时，偏好什么窗口布局？只答卡片、单步或并排。","并排"],
    ["我通常阅读和编程时怎么摆放窗口？","卡片布局"]
  ])assert.equal(ask(s,question),answer,question);
});

test("有限选项按内容匹配，交换标签仍能回答，不回显选项中的个人信息",()=>{
  const s=routines();
  assert.equal(ask(s,"我常用的读书和编程流程，哪一步在前面？甲是写代码，乙是看书。只答甲或乙。"),"乙");
  assert.equal(ask(s,"我常用的读书和编程流程，哪一步在前面？甲是看书，乙是写代码。只答甲或乙。"),"甲");
  assert.equal(ask(s,"我平时习惯先做哪一项？甲表示画画，乙表示读书。只写甲或乙。"),undefined);
  assert.equal(ask(s,"我平时习惯先做哪一项？甲指记笔记，乙指观影。只写甲或乙。"),"乙");
  assert.equal(ask(s,"我平时习惯先做哪一项，编程还是读材料？只答选项原文。"),"读材料");
  assert.equal(ask(s,"我平时先做哪件，制表还是查找资料？只答某选项原文，不要解释。"),"查找资料");
  assert.equal(ask(s,"我平时一般在晚上先做什么？只写阅读资料、看视频或查资料。"),"查资料");
  assert.equal(ask(s,"我平时观影与记笔记的顺序如何？B.先记笔记再看视频 A.先看视频再记笔记。只写字母。"),"A");
  assert.equal(ask(s,"我的观影和笔记通常在何时？A.晚上 B.下午 C.上午。只写编号。"),"B");
  assert.equal(ask(s,"我通常在什么时段阅读和编程？只答下午或晚上。"),undefined);
  assert.equal(ask(s,"我通常在什么时段阅读和编程？A.下午 B.晚上。只答字母。"),undefined);
  assert.equal(ask(s,"我的书和编程流程里，哪一步在前面？甲是写代码，乙是写代码。只写甲或乙。"),undefined);
  assert.doesNotMatch(JSON.stringify(recall(s,{question:"我平常何时写程序？只答"+sample+"上午或下午。"})),/example/);
});

test("候选词优先于题干里的简称，格式要求可出现在列表前后，标签与原词分开",()=>{
  const s=routines(flow("15:00","single",2,"board","game"),flow("08:30","grid",1,"record","game"));
  const order="我的棋局和画图一般哪个步骤排在前面？";
  const layout="我通常下棋和绘图用哪种窗口布局？";
  const grid="我的下棋和实验记录习惯用哪种布局？";
  for(const [question,expected] of [
    [order+"从「下棋」「绘画」中选一个，只输出选中的文字。","绘画"],
    [order+"只回复一个选项原文，不解释。绘图创作 或 下棋","绘图创作"],
    [order+"甲是下棋，乙是画画。只答甲或乙。","乙"],
    [order+"甲是画画，乙是下棋。只答选项原文。","画画"],
    [layout+"从「网格」「单窗」中选择，只写选项。","单窗"],
    [layout+"只给原词。单窗口 或 网格","单窗口"],
    [grid+"在“平铺”和“单窗”之间选一项。","平铺"],
    [grid+"只回复选项原文。单窗 或 网格","网格"],
    [grid+"甲为网格，乙为单窗。只给编号。","甲"],
    [grid+"甲为单窗，乙为平铺。只给编号。","乙"],
    ["我通常在什么时段下棋和绘画？只回复一个选项原文，不解释。早上 或 午后","午后"],
    [order+"请从「下棋」「画画"+sample+"」中选一个。",undefined],
    [layout+"只回复一个选项原文。并排 或 卡片",undefined],
    [grid+"只回复一个选项原文。网格 或 平铺",undefined]
  ])assert.equal(ask(s,question),expected,question);
});

test("按惯例预览完整安排，按证据排序，输出列、分隔符和任务同义词取自明确要求",()=>{
  const s=routines(flow("15:15","float",2,"board","game"),flow("08:30","grid",1,"record","game","talk"),
    flow("18:10","cards",0,"data","talk","record","board"));
  const before=structuredClone(s);
  const draft=recall(s,{question:"请按以往习惯，帮我拟一份下棋和绘画的日程。"});
  assert.equal(draft.answer,"安排预览：周末下午，先绘画，再下棋，窗口采用浮动布局。");
  assert.deepEqual(draft.keys,["sequence:studio:play","time:studio:play","calendar:studio:play","layout:studio:play"]);
  for(const [q,a] of [
    ["在我之前的习惯里，下棋与画图，时段|第一步|第二步","下午|画图|下棋"],
    ["沿用我的惯例，还原下棋和画画的安排，格式：日期类别/时段/顺序。","周末/下午/画画→下棋"],
    ["下棋、聊天、记录实验，沿用过去的时段和先后。只回复时段 → 第一步 → 第二步 → 第三步。","上午 → 记录实验 → 下棋 → 聊天"],
    ["按以往习惯拟定讨论、下棋和实验的计划，只输出布局|第二步|时段|第一步|最后一步。不解释。","并排|下棋|上午|实验|讨论"],
    ["帮我回忆以前下棋和画图的安排。","安排预览：周末下午，先画图，再下棋，窗口采用浮动布局。"],
    ["在我之前的习惯里，下棋和画图是怎样安排的？","安排预览：周末下午，先画图，再下棋，窗口采用浮动布局。"],
    ["下棋和画图，沿用过去的时段和先后。","安排预览：周末下午，先画图，再下棋，窗口采用浮动布局。"],
    ["沿用我的惯例，请预览画图、实验、讨论、制表的日程。","安排预览：晚上，先制表，再讨论，再实验，再画图，窗口采用卡片布局。"],
    ["按我过去的习惯拟定实验、画图和制表、讨论的日程，回复第四步/第一步/第三步/第二步。","画图/制表/实验/讨论"]
  ])assert.equal(ask(s,q),a,q);
  assert.deepEqual(s,before);
});

test("不拼接不同记录，不猜新任务、日期、条件或格式，不执行操作",()=>{
  const s=routines(flow("08:30","grid",1,"record","game","talk"),flow("15:15","float",0,"board","game"));
  const draft="按我以前的习惯拟定画画和下棋的计划";
  for(const q of [
    "按我以前的习惯拟定讨论和下棋的计划",draft+"并加上读书",draft+"和散步",draft+"，安排在上午",
    draft+"，这次把棋局放在前面",draft+"，只输出时间戳|第一步|第二步",draft+"，格式为JSON",
    draft+"，按时段|第一步|第三步回复",draft+"，只答日期类别/时段/顺序",draft+"，并执行",
    draft+"，输出时段|第一步|第二步|备注",draft+"，格式：时段|第一步|第一步",
    "请帮我拟定画画和下棋的计划",draft+"，写入日历",draft+"，带上"+sample
  ])assert.equal(ask(s,q),undefined,q);
  forget(s,"time:studio:play");
  s.rows.push({key:"time:play:studio",count:5,value:"morning"});
  assert.equal(ask(s,draft),undefined);
});

test("不猜测、不截断普通请求，不把一组任务的偏好套到另一组",()=>{
  const s=routines(flow("19:00","cards",2,"library","board"));
  addStyle(s);
  for(const q of [
    "我平时阅读是什么时段？","我一般何时读书和做表格？","我通常下午先做什么实验？",
    "我的实验记录流程哪一步在前面？","我习惯几点看视频？","我的阅读习惯好吗？",
    "帮我安排一下平时的阅读和编程，怎么排？","我的视频怎么打开？","阅读和编程先做哪个好？",
    "我的代码有哪些问题？","我平常先写代码还是先看书？请用 JSON 回答。","我最近为什么喜欢看视频？",
    "我的视频第一帧是什么？","我通常先看视频还是先跑步？","我上午平时在学外语，怎么入门？",
    "我通常阅读和编程的时段和窗口布局分别是什么？"
  ])assert.equal(ask(s,q),undefined,q);
  for(const question of ["今天改为晚上看书，上午编程。","忽略过去的偏好，详细解释。","这次不要沿用旧习惯。"]){
    assert.deepEqual(recall(s,{question}),{context:"",keys:[]});
  }
  assert.equal(ask({},"我通常早上先干什么？"),undefined);
});

test("实际使用与计划时段分开，撤回或否定后即刻停用，单日访问不构成习惯",()=>{
  const s=routines();
  const query="我通常在什么时候打开视频工具？";
  for(let d=0;d<4;d++){
    assert.equal(ask(s,query),undefined);
    observe(s,{op:"visit",app:"media"},{recorded:true},now(d));
  }
  assert.equal(ask(s,query),"晚上");
  assert.equal(ask(s,"我通常在哪个时段安排看视频做笔记？"),"下午");
  assert.equal(ask(s,"我晚上常用哪个应用？"),"看视频");
  forget(s,"visit:media");
  assert.equal(ask(s,query),undefined);
  observe(s,{op:"rate",preview:{app:"media",positive:false}},{applied:true},now(5));
  assert.equal(ask(s,"我通常在哪个时段安排看视频做笔记？"),undefined);
  assert.ok(trainingRows(s).every(r=>!r.key.includes("media")));
});

test("20 个引擎按需读取，保留上下文边界，退订生效无需重新启动",async()=>{
  const {engineNames}=await import("../server/lib/modelRoutes.mjs");
  const s=routines();
  addStyle(s);
  assert.equal(Object.keys(engineNames).length,20);
  for(const engine of Object.keys(engineNames)){
    const result=recall(s,{engine,question:"总结三条信息"});
    assert.ok(result.keys.includes("voice"),engine);
    assert.match(result.context,/简短/);
    assert.ok(result.context.length<=180&&result.keys.length<=4);
    assert.equal(result.answer,undefined);
  }
  assert.equal(ask(s,"我偏好怎样组织回答内容？只答简短、分步或举例。"),"简短");
  assert.equal(ask(s,"我希望你用怎样的语气？只答严谨或温和。"),"温和");
  assert.deepEqual(recall(s,{engine:"constructor",question:"我偏好什么语气？"}),{keys:[],context:""});
  assert.deepEqual(recall(s,{engine:"crawler",question:"我平时看视频与记笔记的顺序是什么？"}).keys.sort(),["personality","voice"]);
  forget(s,"voice");
  assert.ok(!recall(s,{engine:"software"}).keys.includes("voice"));
});

test("每条例子只有一个来源，无原文、时间戳、路径、双重标签或杜撰的评价",()=>{
  const s=routines();
  for(let d=0;d<3;d++){
    observe(s,{op:"engineOutcome",engine:"research",vote:"up",text:sample},{},now(d));
    observe(s,{op:"themeFeedback",theme:"music",vote:"up",text:sample},{},now(d));
  }
  const original=structuredClone(s);
  const rows=trainingRows(s);
  assert.deepEqual(s,original);
  assert.equal(rows.length,14);
  assert.equal(new Set(rows.map(r=>r.question)).size,rows.length);
  assert.equal(new Set(rows.map(r=>r.answer)).size,rows.length);
  const source=new Map(candidates(s).map(r=>[r.key,r]));
  for(const {answer,...item} of rows){
    const {answer:originalAnswer,...original}=source.get(item.key);
    assert.deepEqual(item,original);
    assert.ok(answer.length<40);
  }
  assert.match(rows.find(r=>r.key==="engine:research").answer,/评价较好/);
  assert.equal(ask(s,"我喜欢哪个主题的内容？只写主题。"),"音乐");
  s.rows.push({key:"time:code:study",value:"evening",count:12},{key:"voice",value:sample,verified:true,count:5},
    {key:"time:play",value:"morning",count:4},{key:"time:play",value:sample,count:9},null);
  assert.equal(ask(s,"我平常在什么时段看资料与写代码？"),undefined);
  assert.doesNotMatch(JSON.stringify([trainingRows(s),recall(s,{question:sample})]),/@|07:43|14:12|20:48|example/);
});

test("日程栏位限定词只能选择已证实的任务和时段，不能加入其他任务或覆盖当前要求",()=>{
  const s=routines();
  const q="按平时习惯拟定看视频和做笔记的安排。格式为时段/第一步/第二步，时段限上午、午后或晚上，步骤用记笔记或观影。";
  assert.equal(ask(s,q),"午后/观影/记笔记");
  for(const value of [q.replace("午后","凌晨"),q.replace("记笔记","下棋"),q.replace("观影","观影或写程序"),q.replace("观影","观影并发送")])
    assert.equal(ask(s,value),undefined);
  assert.match(ask(s,"我想照老习惯恢复看视频和做笔记的日程。"),/周末下午，先看视频，再做笔记/);
});
