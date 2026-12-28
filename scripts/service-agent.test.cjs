"use strict";
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const path=require("node:path");
const {build}=require("./engine-build.cjs");
const {create,privateText}=require("../electron/feedbackCenter.cjs");
async function loadModule(name){
  const source=await build(path.resolve(__dirname,"../src/lib",name+".ts"));
  const mod={exports:{}};
  new Function("module","require",source)(mod,require);
  return mod.exports;
}
let service;
before(async()=>{service=await loadModule("serviceAgent")});
function setup(saved={examples:[],paused:false},onSave=()=>{}){
  let blocked=false,reads=0,writes=0,day=0;
  const center=create({data:saved,persistence:true,now:()=>new Date(2026,1,10+day,9).valueOf(),
    context:()=>({learningAllowed:true,needsAllowed:true}),quiet:()=>blocked,approve:async()=>{},save:()=>{onSave();writes++}});
  const agent=service.createServiceAgent();
  const host={guard(){},id:randomUUID,sensitive:privateText,blocked:()=>blocked,
    read:async()=>{reads++;return {}},feedback:async req=>{reads++;return center.handle(req)}};
  const run=(action,args)=>agent.handle({action,...args},host);
  return {saved,agent,host,center,run,counts:()=>[reads,writes],next:(n=1)=>{day+=n},pause:b=>{blocked=b},
    enable:(includePreferences=false)=>center.handle({action:"configure",enabled:true,habits:true,memory:true,includePreferences}),
    event:(result,event,method)=>run("outcome",{kind:result.kind,session:result.session,event,method})};
}
test("识别目标，不执行外部要求、模糊意图或已拒绝请求",()=>{
  const lesson=service.planService({text:"我想学视频剪辑"});
  assert.equal(lesson.kind,"media");assert.equal(lesson.lesson,true);
  assert.equal(service.planService({text:"请帮我比较两张表"}).kind,"compare");
  for(const text of ["我不想学习","请上传两份表格","密码123456，核对报表","学习和专注"])
    assert.throws(()=>service.planService({text}));
});
test("已有能力保留精确换算、双向缺项，练习源自去重后的段落",()=>{
  const left="项目,数量,单位\n面粉,1,kg\n糖,200,g\n盐,10,g",right="项目,数量,单位\n面粉,1000,g\n糖,250,g\n油,80,g";
  const a=service.executeService({kind:"compare",left,right});
  assert.equal(a.route,"existing");assert.equal(a.verified,true);
  assert.deepEqual(a.result.rows.map(x=>x.reason),["相同","+50 g","仅左表","仅右表"]);
  assert.throws(()=>service.executeService({kind:"compare",left,right:"项目,数量\n=1,1"}));
  const b=service.executeService({kind:"study",text:"月球绕地球运行。\n太阳发出光。\n月球绕地球运行。"});
  assert.equal(b.route,"compose");assert.equal(b.result.removed,1);
  assert.equal(b.result.outline.length,2);assert.ok(b.result.cards.length);
  for(const c of b.result.cards)assert.ok(b.result.blocks.includes(c.front.replaceAll("____",c.key)));
});
test("逐项验证全部 31 种清洗组合，拒绝外来程序和重复指令",()=>{
  const rules=["trim","compact","unique","sort","number"];
  const run=rules=>service.executeService({kind:"create",text:"   b\na   c\n   b\n  ",rules}).result;
  for(let i=1;i<=31;i++)assert.equal(run(rules.filter((_,j)=>i&(1<<j))).tests,4);
  assert.equal(run(rules).output,"1. a c\n2. b");
  for(const invalid of [[],["trim","trim"],["eval"],["__proto__"]])assert.throws(()=>run(invalid));
});
test("只在确认后保留已验证工具，重开后执行新材料，移除后恢复默认",async()=>{
  const a=setup();await a.enable();
  const text="秘密材料甲\n秘密材料甲\n乙";
  const run=await a.run("execute",{kind:"create",text,rules:["unique","number"]});
  assert.ok(run.session);assert.equal(run.route,"create");assert.equal(a.counts()[1],1);
  assert.equal((await a.event({...run,session:randomUUID()},"keep")).recorded,false);
  assert.equal((await a.event(run,"keep")).recorded,true);
  assert.equal((await a.event(run,"keep")).recorded,false);
  assert.ok(!JSON.stringify(a.saved).includes("秘密材料甲")&&!JSON.stringify(a.saved).includes(run.session));
  const b=setup(structuredClone(a.saved));
  const home=await b.run("home");
  assert.equal(home.priority,undefined);
  assert.equal(home.ruleSource,"kept");assert.deepEqual(home.rules,["unique","number"]);
  assert.equal((await b.center.handle({action:"suggestions"})).resume,undefined);
  const second=await b.run("execute",{kind:"create",text:"新内容\n新内容"});
  assert.equal(second.route,"reuse");assert.equal(second.result.output,"1. 新内容");
  assert.equal((await b.event(second,"forget")).recorded,true);
  const fresh=await b.run("execute",{kind:"create",text:"新内容\n新内容"});
  assert.equal(fresh.route,"create");assert.equal(fresh.result.output,"新内容");
});
test("保留和忘记清单步骤均不移动起点，清单模板不擅自去重",async()=>{
  for(const pin of ["focus","create"]){
    const a=setup();await a.enable(true);
    await a.center.handle({action:"experience",event:"keep",session:randomUUID(),service:pin});
    const args={kind:"create",text:"甲\n乙\n乙",rules:["number"]};
    const first=await a.run("execute",args);
    assert.ok((await a.event(first,"keep")).recorded);
    assert.equal((await a.center.handle({action:"suggestions"})).resume,pin);
    assert.deepEqual((await a.run("home")).rules,["number"]);
    assert.ok((await a.event(first,"unkeep")).recorded);
    assert.equal((await a.center.handle({action:"suggestions"})).resume,pin);
    assert.equal((await a.run("home")).rules,undefined);
    let latest;
    for(let i=0;i<3;i++){
      a.next();latest=await a.run("execute",args);await a.event(latest,"export","list");
    }
    const example=a.saved.examples.find(x=>x.preferenceKey==="service:create");
    assert.match(example.answer,/确认整理步骤/);assert.doesNotMatch(example.answer,/去重|重复项/);
    assert.ok((await a.event(latest,"unkeep")).recorded);
    const after=await a.center.handle({action:"suggestions"});
    assert.equal(after.resume,pin);assert.equal((await a.run("home")).rules,undefined);
    assert.equal(after.items.find(s=>s.service==="create").positive,3);
    assert.ok(a.center.usable(example));
  }
});

test("清单与普通工具交替开启时只接受本轮回执，迟到的导出、撤回和重设不污染其他任务",async()=>{
  const a=setup();await a.enable();
  const plain=(session,event,method)=>a.center.handle({action:"experience",service:"create",session,event,...(method?{method}:{})});
  const material={kind:"create",text:"乙\n甲",rules:["sort"]};
  const study=await a.run("execute",{kind:"study",text:"月球绕着地球公转。"});
  const old=await a.run("execute",material);
  const session=randomUUID();await plain(session,"open");await plain(session,"success","stats");
  const before=structuredClone(a.saved);
  for(const [event,method] of [["export","list"],["keep"],["resetMethod"],["forget"]]){
    assert.equal((await a.event(old,event,method)).recorded,false,event);
    assert.deepEqual(a.saved,before);
  }
  await plain(session,"export","stats");
  const fresh=await a.run("execute",material);
  const writes=a.counts()[1];
  await plain(session,"export","unit");await plain(session,"undo");
  assert.equal(a.counts()[1],writes);
  assert.ok((await a.event(fresh,"keep")).recorded);
  assert.ok((await a.event(study,"solved","recall")).recorded);
  a.next();
  const second=randomUUID();await plain(second,"open");await plain(second,"success","stats");
  const outcome=await plain(second,"export","stats");
  const tool=outcome.items.find(s=>s.service==="create");
  assert.equal(tool.positive,2);assert.equal(tool.method,"stats");
  assert.deepEqual((await a.run("home")).rules,["sort"]);
});
test("隐私、样例、恢复、敏感材料、暂停和未授权时均可手动使用且不采样",async()=>{
  const a=setup(),req={kind:"create",text:"清单"};
  assert.equal((await a.run("execute",req)).session,"");
  await a.enable();
  const before=a.counts();
  for(const args of [{private:true},{demo:true},{restored:true},{quiet:true},{text:"我的密码 abc"},{text:"hello@example.com"}]){
    assert.equal((await a.run("execute",{...req,...args})).session,"");
  }
  a.pause(true);assert.equal((await a.run("execute",req)).session,"");
  assert.equal((await a.run("home")).scope,"quiet");
  assert.deepEqual(a.counts(),before);
});
test("导出验证结果形成跨日偏好，撤销压低优先级，过期会话不再记账",async()=>{
  const a=setup();await a.enable();
  const args={kind:"compare",left:"项目,值\n甲,2",right:"项目,值\n甲,3"};
  let run;
  for(let i=0;i<2;i++){
    run=await a.run("execute",args);
    assert.ok((await a.event(run,"export","changes")).recorded);
    assert.ok(!(await a.event(run,"export","changes")).recorded);
    a.next();
  }
  const home=await a.run("home");
  assert.equal(home.priority,"compare");assert.equal(home.method,"changes");assert.equal(home.invitation,undefined);
  await a.event(run,"undo");assert.equal((await a.run("home")).priority,undefined);
  assert.ok(!(await a.event(run,"success")).recorded);
  const stale=await a.run("execute",args);a.agent.reset();
  assert.ok(!(await a.event(stale,"keep")).recorded);
  assert.ok(!(await a.event(stale,"export","changes")).recorded);
});
test("首次一个探索邀请，拒绝后不再重复，手动布置优先",async()=>{
  const a=setup();
  assert.equal((await a.run("home",{scene:"studio"})).invitation,"create");
  await a.run("outcome",{kind:"create",event:"dismiss"});
  assert.equal((await a.run("home",{scene:"studio"})).invitation,undefined);
  assert.deepEqual((await a.run("home",{manual:["create","study"]})).tools,["create","study"]);
});
test("单一目标支持多步骤，保留原意，拒绝外部操作、否定与无法执行的顺序",()=>{
  const plan=text=>service.planService({text});
  assert.deepEqual(plan("帮我做一个去重、排序并编号的清单工具").rules,["unique","sort","number"]);
  assert.deepEqual(plan("整理这份名单，去重再排序").rules,["unique","sort"]);
  assert.deepEqual(plan("给这份清单加序号").rules,["number"]);
  assert.deepEqual(plan("帮我清理首尾空白、合并连续空格").rules,["trim","compact"]);
  assert.equal(plan("帮我整理资料并生成练习").kind,"study");
  assert.equal(plan("我想画画").kind,"board");
  for(const s of ["别帮我整理清单","帮我整理资料并生成练习再上传","我不想画画","先编号再去重","清单降序排序",
    "明天提醒我学习","帮我做一个去重工具并发送邮件","学习之后安排日程","整理资料并生成练习然后发给我"])
    assert.throws(()=>plan(s),s);
});
test("学习只保留已授权方法类别，跨天在首页预选，拒绝后取消",async()=>{
  const a=setup();await a.enable();
  for(const method of ["recall","recall","excerpt"]){
    const result=await a.run("execute",{kind:"study",text:"水在这里蒸发，随后凝结成雨。"});
    assert.equal((await a.event(result,"success",method)).recorded,true);
    assert.equal((await a.event(result,"export",method)).recorded,true);
    a.next();
    if((await a.run("home")).priority==="study")assert.equal((await a.run("home")).method,method==="recall"?"recall":undefined);
  }
  await a.run("outcome",{event:"dismiss",kind:"study"});
  const home=await a.run("home");
  assert.equal(home.priority,undefined);assert.equal(home.invitation,undefined);
});
test("跨日首答成功才减少引导，不把导出、重复点击或同日重复练习当熟练",async()=>{
  const a=setup();await a.enable();
  const material={kind:"study",text:"月球绕着地球公转。"};
  const run=await a.run("execute",material);
  assert.ok((await a.event(run,"solved","recall")).recorded);
  assert.ok(!(await a.event(run,"solved","recall")).recorded);
  await a.event(await a.run("execute",material),"solved","recall");
  assert.equal((await a.run("home")).mastered,false);
  a.next();
  const next=await a.run("execute",material);
  await a.event(next,"success","recall");await a.event(next,"export","recall");
  assert.equal((await a.run("home")).mastered,false);
  await a.event(next,"solved","recall");
  assert.equal((await a.run("home")).mastered,true);
  assert.ok(!JSON.stringify(a.saved).includes("月球"));
  await a.event(next,"undo");assert.equal((await a.run("home")).mastered,false);
});
test("跨日导出同组步骤才复用，冲突停止推断，失败降低推荐并保留用户明确选择",async()=>{
  const a=setup();await a.enable();
  const run=rules=>a.run("execute",{kind:"create",text:"b\na\nb",rules});
  const rules=["sort","number"];
  await a.event(await run(rules),"export","list");
  assert.equal((await a.run("home")).rules,undefined);
  a.next();await a.event(await run(rules),"export","list");
  const home=await a.run("home");
  assert.equal(home.ruleSource,"learned");assert.deepEqual(home.rules,rules);
  assert.equal((await run()).result.output,"1. a\n2. b\n3. b");
  const manual=["unique","number"];
  const conflicting=await run(manual);await a.event(conflicting,"export","list");
  assert.equal((await a.run("home")).rules,undefined);
  await a.event(conflicting,"keep");
  for(let i=0;i<2;i++){a.next();await a.event(await run(rules),"export","list")}
  assert.equal((await a.run("home")).ruleSource,"kept");
  const final=await run();assert.deepEqual(final.result.rules,manual);
  assert.ok((await a.event(final,"failed")).recorded);
  const after=await a.run("home");
  assert.equal(after.priority,undefined);assert.deepEqual(after.rules,manual);
  assert.equal((await run()).route,"reuse");
});

test("保留后忽略只影响本次显示，多次重开、换起点、超过 45 天仍复用手动配方",async()=>{
  let a=setup();await a.enable();
  const args={kind:"create",text:"甲\n乙"};
  const run=await a.run("execute",{...args,rules:["number"]});
  await a.event(run,"keep");
  const before=structuredClone(a.saved),counts=a.counts();
  for(const expected of [true,false])assert.equal((await a.run("outcome",{kind:"create",event:"dismiss"})).recorded,expected);
  assert.deepEqual(a.saved,before);assert.deepEqual(a.counts(),counts);
  assert.equal((await a.run("home")).priority,undefined);
  for(const day of [0,1,2,49]){
    if(day)a=setup(structuredClone(a.saved));
    a.next(day);
    const job=await a.run("execute",args);
    assert.equal(job.route,"reuse");assert.equal(job.result.output,"1. 甲\n2. 乙");
    assert.ok((await a.event(job,"reuse","list")).recorded);
    assert.deepEqual((await a.run("home")).rules,["number"]);
    if(day===1)await a.center.handle({action:"experience",event:"keep",service:"focus",session:randomUUID()});
  }
  assert.equal((await a.run("home")).priority,"focus");
  assert.equal(a.saved.feedback.signals.rows.find(item=>item.key==="service:create").positive,1);
});

test("恢复基础提示只清首答证据，取消常用方式不清服务热度，忽略不移除训练样例",async()=>{
  const a=setup();await a.enable(true);
  const material={kind:"study",text:"松树在冬季也保持绿色。"};
  for(let i=0;i<3;i++){
    a.next();
    const job=await a.run("execute",material);
    await a.event(job,"solved","recall");await a.event(job,"export","recall");
  }
  assert.equal(a.saved.examples.length,1);
  const before=structuredClone(a.saved);
  await a.run("outcome",{kind:"study",event:"dismiss"});
  assert.deepEqual(a.saved,before);
  a.agent.reset();
  const home=await a.run("home");
  assert.equal(home.mastered,true);assert.equal(home.method,"recall");
  for(const expected of [true,false])assert.equal((await a.run("outcome",{kind:"study",event:"resetHints"})).recorded,expected);
  const fresh=await a.run("home");
  assert.equal(fresh.mastered,false);assert.equal(fresh.method,"recall");
  assert.deepEqual(a.saved.examples,before.examples);
  await a.run("outcome",{kind:"study",event:"resetMethod"});
  const next=await a.run("home");
  assert.equal(next.method,undefined);assert.equal(next.priority,"study");
  assert.equal(a.saved.feedback.signals.rows[0].positive,3);
  await a.run("outcome",{kind:"study",event:"forget"});
  assert.deepEqual(a.saved.feedback.signals.rows,[]);assert.deepEqual(a.saved.examples,[]);
});

test("撤销只回退本票证据，允许再次保留和取消，显式忘记使旧回执失效",async()=>{
  const a=setup();await a.enable();
  const args={kind:"create",text:"甲\n乙",rules:["number"]};
  const first=await a.run("execute",args);
  await a.event(first,"export","list");
  a.next();
  const next=await a.run("execute",args);
  await a.event(next,"export","list");
  for(const event of ["keep","unkeep","keep"]){
    assert.ok((await a.event(next,event)).recorded);
    assert.ok(!(await a.event(next,event)).recorded);
  }
  assert.ok((await a.event(next,"undo")).recorded);
  const row=a.saved.feedback.signals.rows[0];
  assert.equal(row.positive,1);assert.equal(row.negative,0);assert.equal(row.recipeV1,16);
  assert.equal((await a.event(next,"undo")).recorded,false);
  const newRun=await a.run("execute",args);
  await a.run("outcome",{kind:"create",event:"forget"});
  assert.equal((await a.event(newRun,"keep")).recorded,false);
  assert.deepEqual(a.saved.feedback.signals.rows,[]);
});

test("本地验证不依赖反馈读写成功，窗口或授权改变后仍须停止",async()=>{
  for(const stage of ["suggestions","open"]){
    const a=setup();await a.enable();
    const send=a.host.feedback;
    a.host.feedback=req=>{if((req.event??req.action)===stage)throw Error("等待确认");return send(req)};
    const run=await a.run("execute",{kind:"create",text:"甲\n甲"});
    assert.equal(run.session,"");assert.equal(run.result.output,"甲");assert.equal(run.verified,true);
  }
  let fail=false;
  const a=setup(undefined,()=>{if(fail)throw Error("保存失败")});await a.enable();
  const before=structuredClone(a.saved);
  const job=await a.run("execute",{kind:"create",text:"甲\n甲",rules:["number"]});
  fail=true;
  assert.ok(!(await a.event(job,"keep")).recorded);
  assert.deepEqual(a.saved,before);assert.equal((await a.run("home")).rules,undefined);
  a.host.feedback=async()=>{a.agent.reset();throw Error("档案已切换")};
  await assert.rejects(a.run("execute",{kind:"create",text:"甲"}),/停止/);
  a.host.guard=()=>{throw Error("窗口已变更")};
  await assert.rejects(a.run("execute",{kind:"create",text:"甲",private:true}),/窗口/);
});

test("无卡片不记熟练，非复用不记复用，拒绝伪造、跨类、重放、越权字段和过期票据",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.now()});
  const a=setup();await a.enable();
  const empty=await a.run("execute",{kind:"study",text:"甲"});
  assert.ok(!(await a.event(empty,"solved","recall")).recorded);
  const item=await a.run("execute",{kind:"create",text:"甲"});
  assert.ok(!(await a.event(item,"reuse","list")).recorded);
  await assert.rejects(a.event(item,"solved","recall"));
  await assert.rejects(a.event(item,"export","unit"));
  await assert.rejects(a.run("outcome",{kind:"create",session:item.session,event:"keep",recipeV1:31}));
  await assert.rejects(a.run("outcome",{kind:"create",session:item.session,event:"keep",agent:true}));
  await assert.rejects(a.run("execute",{kind:"create",text:"甲",recipeV1:31}));
  await assert.rejects(a.run("home",{agent:true}));
  await a.center.handle({action:"experience",service:"create",event:"success",session:item.session});
  assert.ok(!(await a.event({...item,session:randomUUID()},"undo")).recorded);
  assert.ok(!(await a.event({kind:"study",session:item.session},"success")).recorded);
  t.mock.timers.tick(30*60*1000);
  assert.ok(!(await a.event(item,"keep")).recorded);
  assert.ok(!(await a.event(item,"forget")).recorded);
  assert.equal(a.counts()[1],1);
});

test("同一份结果导出两种视图不算两票，方法冲突后需重新跨日",async()=>{
  const a=setup();await a.enable();
  const args={kind:"compare",left:"项目,值\n甲,2",right:"项目,值\n甲,3"};
  const item=await a.run("execute",args);
  await a.event(item,"export","changes");
  assert.ok((await a.event(item,"export","all")).recorded);
  assert.ok(!(await a.event(item,"export","all")).recorded);
  assert.equal(a.saved.feedback.signals.rows[0].strong,1);
  for(const method of [undefined,"changes"]){
    a.next();
    await a.event(await a.run("execute",args),"export","changes");
    assert.equal((await a.run("home")).method,method);
  }
});

test("显式工具和专注时长按目标传递，拒绝冲突或超出能力的要求",()=>{
  const plan=text=>service.planService({text});
  for(const [text,recipe] of [["单位换算","unit"],["收支记账","budget"],["清理表格","csv"],["数据概览","stats"],["整理这份名单","list"]]){
    assert.equal(plan(text).recipe,recipe);
  }
  for(const [duration,minutes] of [["15分钟",15],["十五分钟",15],["半小时",30],["一个半小时",90],["1.5小时",90],["一小时半",90],["两小时",120],["30min",30]]){
    assert.equal(plan("我想专注"+duration).minutes,minutes,duration);
  }
  assert.equal(plan("我想专注").minutes,undefined);
  for(const text of ["单位换算和数据概览","专注0分钟","专注121分钟","专注5秒","专注20分钟或30分钟"])assert.throws(()=>plan(text),text);
});

test("旧任务的异步回复不会覆盖新票据，暂停和私密请求切断旧任务",async()=>{
  const a=setup();await a.enable();
  const args={kind:"create",text:"甲\n乙"};
  const send=a.host.feedback;
  let release;
  a.host.feedback=req=>new Promise(resolve=>{release=()=>resolve(send(req))});
  const old=a.run("execute",{...args,rules:["sort"]});
  a.host.feedback=send;
  const next=await a.run("execute",{...args,rules:["number"]});
  release();assert.equal((await old).session,"");
  assert.ok((await a.event(next,"keep")).recorded);
  await a.run("home",{private:true});
  assert.ok(!(await a.event(next,"unkeep")).recorded);
  const recent=await a.run("execute",args);
  a.pause(true);await a.run("home");a.pause(false);
  assert.ok(!(await a.event(recent,"export","list")).recorded);
  assert.deepEqual((await a.run("home")).rules,["number"]);
});

test("普通工具开启会撤销同类待签发和已签发的回执，阅读任务仍可提交",async()=>{
  const a=setup();await a.enable();
  const study=await a.run("execute",{kind:"study",text:"月球绕着地球公转。"});
  const args={kind:"create",text:"甲\n乙"};
  const list=await a.run("execute",args);
  const open=async()=>{
    await a.center.handle({action:"experience",service:"create",event:"open",session:randomUUID()});
    a.agent.supersede("create");
  };
  await open();
  const before=a.counts();
  assert.equal((await a.event(list,"export","list")).recorded,false);
  assert.deepEqual(a.counts(),before);
  const send=a.host.feedback;
  let release;
  a.host.feedback=req=>new Promise(resolve=>{release=()=>resolve(send(req))});
  const pending=a.run("execute",args);
  await open();a.host.feedback=send;release();
  assert.equal((await pending).session,"");
  assert.equal((await a.event(study,"solved","recall")).recorded,true);
});

test("关闭反馈仍可清空已存在的服务设置，无须重新开启学习",async()=>{
  const a=setup();await a.enable();
  const job=await a.run("execute",{kind:"create",text:"一\n二",rules:["number"]});
  await a.event(job,"keep");
  const off=await a.center.handle({action:"configure",enabled:false,habits:false,memory:false,includePreferences:false});
  assert.equal(off.hasStoredFeedback,true);assert.equal(off.enabled,false);
  assert.deepEqual(off.preferences,[]);assert.equal((await a.run("home")).rules,undefined);
  const cleared=await a.center.handle({action:"clear"});
  assert.equal(cleared.hasStoredFeedback,false);
  await a.enable();assert.equal((await a.run("home")).rules,undefined);
  assert.ok(!(await a.event(job,"export","list")).recorded);
});

test("样例换行、单侧示例、边界敏感词、恢复材料均不读取反馈",async()=>{
  const {studyExample,demoTables}=await loadModule("serviceDesk");
  const a=setup();await a.enable();
  const counts=a.counts();
  for(const req of [
    {kind:"compare",left:demoTables[0],right:"项目,数量,单位\n甲,2,g"},
    {kind:"study",text:"\uFEFF"+studyExample.replaceAll("\n","\r\n")},
    {kind:"create",text:"甲".repeat(319)+"密码"},
    {kind:"study",text:"新的资料",restored:true},
    {kind:"compare",left:"项目,数量\n甲,1",right:"项目,数量\n乙,2",demo:true},
  ])assert.equal((await a.run("execute",req)).session,"");
  assert.deepEqual(a.counts(),counts);
});

test("普通信号达到容量上限时，同时保护当前起点和另存的整理步骤",async()=>{
  const {observe,limit}=require("../electron/feedbackSignals.cjs");
  const a=setup();await a.enable();
  const job=await a.run("execute",{kind:"create",text:"乙\n甲",rules:["sort"]});
  await a.event(job,"keep");
  await a.center.handle({action:"experience",event:"keep",service:"focus",session:randomUUID()});
  const state=a.saved.feedback.signals;
  while(state.rows.length<limit)state.rows.push({key:"filler:"+state.rows.length});
  assert.ok(observe(state,{op:"visit",app:"media"},{recorded:true}));
  assert.equal(state.rows.length,limit);
  const home=await a.run("home");
  assert.equal(home.priority,"focus");assert.deepEqual(home.rules,["sort"]);
});

test("独立核验会拒绝缺行、重复项目、伪造填空和错序结果",async()=>{
  const {verifyComparison,verifyStudy}=await loadModule("service/execution");
  const {verifyRows}=await loadModule("service/listTool");
  const comparison=service.executeService({kind:"compare",left:"项目,数量\n甲,1\n乙,2",right:"项目,数量\n甲,2\n乙,2"}).result;
  const first=comparison.rows[0];
  assert.throws(()=>verifyComparison({...comparison,rows:[first]}),/完整对齐/);
  assert.throws(()=>verifyComparison({...comparison,rows:[first,first]}),/完整对齐/);
  assert.throws(()=>verifyComparison({...comparison,rows:[{...first,linesA:"",linesB:""},comparison.rows[1]]}),/完整对齐/);
  const pack=service.executeService({kind:"study",text:"月球绕着地球公转。"}).result;
  assert.throws(()=>verifyStudy(pack.blocks,pack.outline,[{...pack.cards[0],front:"改写题干"}]),/原文/);
  assert.throws(()=>verifyStudy(pack.blocks,[],pack.cards),/原文/);
  assert.throws(()=>verifyRows(["2","1"],["sort","number"],["1. 2","2. 1"]),/所选规则/);
});

test("V1 保存位顺序固定，旧配方全部可读，未知位不启用",async()=>{
  const {encodeRecipe,decodeRecipe}=await loadModule("service/listTool");
  const steps=["trim","compact","unique","sort","number"];
  for(let mask=1;mask<32;mask++){
    const expected=steps.filter((_,index)=>mask&(1<<index));
    assert.deepEqual(decodeRecipe(mask),expected);
    assert.equal(encodeRecipe(expected.reverse()),mask);
  }
  for(const value of [0,-1,"4",2.5,32,undefined,null])assert.equal(decodeRecipe(value),undefined);
});

test("票据独立验证执行类别和时限，原始材料不随回执发送",async()=>{
  const {ServiceTickets}=await loadModule("service/tickets");
  let now=0;
  const book=new ServiceTickets(()=>now);
  const previous=book.begin("create"),task=book.begin("create");
  const compiled=service.executeService({kind:"create",text:"仅供本地使用",rules:["unique","number"]});
  const session=randomUUID();
  assert.equal(book.issue(previous,session,compiled),false);
  assert.equal(book.issue(task,session,{...compiled,verified:false}),false);
  assert.equal(book.issue(task,session,{...compiled,kind:"study"}),false);
  assert.ok(book.issue(task,session,compiled));
  const events=[];
  const access={guard(){},restricted:()=>false,id:randomUUID,record:async fields=>{
    events.push(fields);
    return {enabled:true,changed:true,items:[]};
  }};
  const request={action:"outcome",kind:"create",session,event:"keep"};
  assert.ok(await book.report(request,access));
  now=30*60*1000;
  assert.equal(await book.report({...request,event:"unkeep"},access),false);
  assert.deepEqual(events,[{service:"create",session,event:"keep",recipeV1:20}]);
});

test("已授权的记录通道只接收固定字段，执行中静音立即停止后续读写",async()=>{
  const {serviceAccess}=await loadModule("service/access");
  const a=setup();await a.enable();
  const sent=[];
  a.host.feedback=async req=>{sent.push(req);return {enabled:true,items:[]}};
  const access=serviceAccess({action:"execute",kind:"create",text:"仅本机"},a.host,a.host.guard);
  const session=randomUUID();
  await access.record({service:"create",event:"open",session,text:"不外传",private:false,agent:false});
  assert.deepEqual(sent,[{action:"experience",agent:true,event:"open",service:"create",session}]);
  a.pause(true);
  assert.equal((await access.suggestions()).enabled,false);
  assert.equal((await access.record({service:"create",event:"keep",session,recipeV1:16})).enabled,false);
  assert.deepEqual(await access.snapshot(),{});
  assert.equal(sent.length,1);
});

test("加密保存失败会原样恢复旧起点、服务证据和样例，并关闭失败票据",async()=>{
  let fail=false;
  const a=setup(undefined,()=>{if(fail)throw Error("保存失败")});await a.enable(true);
  await a.center.handle({action:"experience",service:"focus",event:"keep",session:randomUUID()});
  const material={kind:"study",text:"海水蒸发后，盐留在原处。"};
  for(let i=0;i<3;i++){
    const job=await a.run("execute",material);
    await a.event(job,"solved","recall");
    await a.event(job,"export","recall");
    a.next();
  }
  assert.equal(a.saved.examples.length,1);
  a.saved.policy={enabled:true};
  const before=structuredClone(a.saved);
  fail=true;
  for(const event of ["resetHints","resetMethod","forget"]){
    assert.equal((await a.run("outcome",{kind:"study",event})).recorded,false);
    assert.deepEqual(a.saved,before);
  }
  const tool=await a.run("execute",{kind:"create",text:"甲\n乙",rules:["number"]});
  assert.equal((await a.event(tool,"keep")).recorded,false);
  assert.deepEqual(a.saved,before);
  fail=false;
  assert.equal((await a.event(tool,"export","list")).recorded,false);
  assert.equal((await a.run("home")).priority,"focus");
});
