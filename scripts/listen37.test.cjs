"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const bundle=require("esbuild").buildSync({
  entryPoints:[path.resolve(__dirname,"../src/lib/listen37.ts")],
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",bundle)(mod,require);
const {listen37}=mod.exports;
const events=s=>listen37(s).events;
const kinds=s=>events(s).map(x=>x.kind);
const none=s=>assert.deepEqual(events(s),[],s);
test("保留用户说出的动词、软件和课题名称，去除引导语",()=>{
  for(const [s,label,kind] of [
    ["我一般先阅读论文","阅读论文","library"],
    ["我做的第一件事情是看论文","看论文","library"],
    ["我一般用VSCode写代码","用VSCode写代码","dev"],
    ["先阅读生态论文","阅读生态论文","library"],
    ["一份表格","一份表格","data"],["一篇文章","一篇文章","library"],
    ["一段视频","一段视频","player"],["写点东西","写点东西","pad"]
  ])assert.deepEqual(events(s),[{label,kind}],s);
});
test("不把拒绝、不确定、结束回答、否定或改时间识别为新行动",()=>{
  for(const s of ["没有","就这一件","没有别的了","就这些","我不怎么玩游戏","我不想再打游戏了","我想换时间","想把写代码改到下午两点","不要给我安排读书","先跳过","不固定"])none(s);
  for(const s of ["记不太清了","还是想不起来","暂时想不起来","我没想好","想不好","不太确定"]){
    none(s);assert.equal(listen37(s).uncertain,true,s);
  }
  for(const s of ["以后再聊","不想说","别问了","跳过"]){
    none(s);assert.equal(listen37(s).decline,true,s);
  }
  assert.deepEqual(events("晚上写代码，周末不打游戏"),[{kind:"dev",label:"写代码",at:"20:00",approx:true}]);
});
test("仅给出时间时，没有虚构的步骤或未说明的日期",()=>{
  for(const [s,day,at,approx] of [
    ["工作日",1],["工作日上午九点",1,"09:00"],["每天下午",0,"14:00",true],
    ["一般在晚上，晚饭后",undefined,"20:00",true],["午休时",undefined,"12:00",true],
    ["周末，下午两点半",2,"14:30"],["今天晚上八点",3,"20:00"],["假期上午九点三十分",4,"09:30"],
    ["改成晚上七点半",undefined,"19:30"],["中午12:45",undefined,"12:45"],
    ["想换时间"],["不固定"],["安静一点"],["主动一点"],["晚上25:30"]
  ]){
    const r=listen37(s);none(s);
    assert.deepEqual([r.day,r.at,r.approx],[day,at,approx],s);
  }
  for(const s of ["时间不固定","看情况","有空再说","每天都不一样"])assert.ok(listen37(s).loose,s);
});
test("连写动词可组成步骤，切换日期会清除上一组的时间",()=>{
  assert.deepEqual(kinds("写代码查文献记笔记"),["dev","library","pad"]);
  assert.deepEqual(events("下午两点写代码，周末下棋。"),[
    {kind:"dev",label:"写代码",at:"14:00"},{kind:"game",label:"下棋",day:2,separate:true}
  ]);
  const r=listen37("工作日上午十点看文章写代码，下午三点做笔记；周末听歌");
  assert.equal(r.at,undefined);assert.equal(r.day,undefined);
  assert.deepEqual(r.events.map(e=>[e.label,e.day,e.at,e.separate]),[
    ["看文章",1,"10:00",undefined],["写代码",1,"10:00",undefined],
    ["做笔记",1,"15:00",true],["听歌",2,undefined,true]
  ]);
  assert.deepEqual(events("看书，一般在晚上"),[{label:"看书",kind:"library",at:"20:00",approx:true}]);
  assert.equal(events("开会，另外我还看电影")[1].separate,true);
});
test("行业、居家、娱乐的回答都能保留，不把编程当成默认用途",()=>{
  assert.deepEqual(kinds("上班先看邮件，然后和客户沟通，再处理表格"),["talk","talk","data"]);
  assert.deepEqual(kinds("备课、做PPT、批改作业"),["pad","pad","pad"]);
  assert.deepEqual(kinds("接待客户，录入订单、盘点库存、最后对账"),["talk","records","records","data"]);
  assert.deepEqual(kinds("追剧、听歌、剪视频、打游戏、画画和记账"),["player","player","board","game","board","records"]);
  assert.deepEqual(kinds("看网课、查资料、写笔记、列待办"),["library","web","pad","todo"]);
  assert.deepEqual(events("练习速记"),[{label:"练习速记",kind:""}]);
});
test("抱怨、桌面偏好和陪伴偏好独立提取",()=>{
  for(const [s,friction] of [["经常来回切窗口","switch"],["总在找资料","find"],["我老是忘记回邮件","forget"],["容易忘了下一步","forget"],["重复录入订单","repeat"],["总被弹窗打断","interrupt"],["目前挺顺手","none"]]){
    none(s);assert.equal(listen37(s).friction,friction,s);
  }
  for(const [s,layout] of [["一次只看一件事","focus"],["需要的东西并排放","side"],["下次接着上次","last"],["希望按时间自动切换","timed"],["一张张卡片","cards"]]){
    none(s);assert.equal(listen37(s).layout,layout,s);
  }
  assert.equal(listen37("上午九点左右").layout,undefined);
  assert.equal(listen37("跟随时间自动切换").loose,false);
  assert.equal(listen37("不要主动提醒").quiet,true);
  assert.equal(listen37("主动一点").quiet,false);
  assert.equal(listen37("请隐藏角色").hidden,true);
  assert.equal(listen37("显示头像").hidden,false);
});
test("含敏感信息的整段输入不返回任何原文或安排",()=>{
  for(const secret of ["我的家庭住址是测试路","账号是测试号","密码是测试数据","我住在测试街","我的电话是13800138000","test@example.org","这是秘密","API key = demo"]){
    const r=listen37("上午写代码，"+secret);
    assert.deepEqual(r,{events:[],loose:false,uncertain:false,decline:false,sensitive:true},secret);
  }
});
test("范围按起点安排，否定不污染前一组，职业介绍与操作分开处理",()=>{
  assert.deepEqual(events("每天下午两点半到四点查资料"),[{kind:"web",label:"查资料",day:0,at:"14:30"}]);
  assert.deepEqual(events("只在晚上七点至九点写代码"),[{kind:"dev",label:"写代码",at:"19:00"}]);
  assert.deepEqual(events("工作日早上八点看文章下午两点写代码"),[
    {kind:"library",label:"看文章",day:1,at:"08:00"},{kind:"dev",label:"写代码",day:1,at:"14:00",separate:true}
  ]);
  assert.deepEqual(events("不写代码而是做表格"),[{kind:"data",label:"做表格"}]);
  assert.deepEqual(kinds("我是做房产销售的，平时给客户发消息，登记订单"),["talk","records"]);
  assert.equal(listen37("工作日上午九点左右").approx,true);
  assert.equal(listen37("阅读论文的时候不希望被打扰").quiet,true);
  assert.deepEqual(events("写代码时不要提醒我"),[{kind:"dev",label:"写代码",quiet:true}]);
});
test("分时陪伴只作用于对应活动，无标点也能分别设置主动和安静",()=>{
  const r=listen37("工作日上午九点写代码，晚上看视频时不要打扰我");
  assert.equal(r.quiet,true);
  assert.deepEqual(r.events,[
    {day:1,at:"09:00",label:"写代码",kind:"dev"},
    {day:1,at:"20:00",approx:true,separate:true,label:"看视频",kind:"player",quiet:true}
  ]);
  for(const text of [
    "上午写代码可以提醒，晚上看视频别打扰",
    "上午写代码可以提醒晚上看视频别打扰",
    "上午写代码时主动一点，晚上看视频时安静一点",
    "上午写代码，晚上看视频，晚上别打扰我，上午可以提醒"
  ]){
    assert.deepEqual(events(text).map(e=>[e.label,e.at,e.quiet]),[
      ["写代码","09:00",false],["看视频","20:00",true]
    ],text);
  }
  assert.deepEqual(events("上午看文献，晚上别打扰我"),[{kind:"library",label:"看文献",at:"09:00",approx:true}]);
});
test("单独偏好保留时间，不创建动作，不把局部偏好延伸到其他时段",()=>{
  for(const [s,at,quiet] of [
    ["安静一点",undefined,true],["主动一点",undefined,false],
    ["晚上别打扰我","20:00",true],["工作日上午不要提醒我","09:00",true],
    ["晚上7点半可以提醒我","19:30",false],["睡前勿扰","22:00",true],
    ["周末晚上不想被打扰","20:00",true],["下午恢复提醒","14:00",false]
  ]){
    const result=listen37(s);
    assert.deepEqual([result.events,result.at,result.quiet],[[],at,quiet],s);
  }
  assert.equal(listen37("周末晚上不想被打扰").day,2);
  assert.deepEqual(events("晚上别打扰我，读论文，周末下棋").map(e=>[e.label,e.quiet]),[
    ["读论文",true],["下棋",undefined]
  ]);
});
