const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {compile}=require("./compile-engine.cjs");
let open,folder;
before(async()=>{
  folder=fs.mkdtempSync(path.join(os.tmpdir(),"dongbean-engine-"));
  await compile(folder);
  open=require(path.join(folder,"engine.cjs")).openEngine;
});
after(()=>{
  for(const f of ["engine.py","prefill.py","worker.py","read_doc.py","tune.py","calc_v2.py","vision_v2.py","exchange_v3.py"])
    if(fs.existsSync(path.join(folder,"companion",f)))fs.unlinkSync(path.join(folder,"companion",f));
  fs.rmdirSync(path.join(folder,"companion"));
  for(const file of fs.readdirSync(folder))
    if(/^[\w-]+\.cjs$/.test(file)||["windowsV5.exe","windowsV5.sha256","wpsV5.ps1","nativeToolV7.c","nativeGuiV8.c"].includes(file))
      fs.unlinkSync(path.join(folder,file));
  fs.rmdirSync(folder);
});
function setup(t){
  const e=open();
  t.after(()=>e.close());
  const run=(op,options={})=>e.dispatch({op,...options});
  const apply=(p,extra)=>run("confirm",{token:p.token,...extra});
  return {run,apply};
}
const rule=(op,options)=>({op,actor:"app",gate:"always",match:"",repeat:1,trigger:"now",seconds:3,at:0,from:"previous",prompt:"",...options});
test("未授权不记录，拒绝追问，提议互斥，内存撤销，清除记忆不会被撤销恢复",async t=>{
  const {run,apply}=setup(t);
  assert.equal((await run("visit",{app:"code"})).recorded,false);
  assert.equal((await run("guide",{text:"不想说工作"})).paused,true);
  const old=await run("guide",{text:"读论文"});
  const day=await run("guide",{text:"早上读书，中午画画，晚上听音乐"});
  assert.equal((await run("status")).boards.length,0);
  await assert.rejects(apply(old));
  await apply(day);
  assert.equal((await run("status")).boards.length,3);
  await assert.rejects(apply(day));
  assert.equal((await run("undo")).boards.length,0);
  assert.equal((await run("redo")).boards.length,3);
  await assert.rejects(run("remember",{text:"偏好短句"}));
  await apply(await run("settings",{memory:true,learn:true,level:0}));
  assert.equal((await run("visit",{app:"code",private:true})).recorded,false);
  assert.equal((await run("visit",{app:"code"})).recorded,true);
  assert.deepEqual((await run("status")).frequent,[]);
  await assert.rejects(run("remember",{text:"密码 0000"}));
  await apply(await run("remember",{text:"我喜欢用短句。"}));
  const [m]=await run("recall",{text:"短句"});
  await apply(await run("forget",{id:m.id}));
  await assert.rejects(run("undo"));
  assert.deepEqual(await run("recall",{text:"短句"}),[]);
});
test("个性规则重组后三选一，版本恢复，交换环境无原文与网页地址",async t=>{
  const {run,apply}=setup(t);
  await apply(await run("preference",{text:"以后写代码时右边放数据表"}));
  const proposal=await run("design",{text:"我觉得写代码不方便，重新设计工作空间。"});
  assert.equal(proposal.preview.options.length,3);
  const {board}=await apply(proposal,{index:2});
  const first=await run("board",{board});
  assert.deepEqual(first.design.cells.slice(0,2).map(c=>c.kind),["dev","data"]);
  const change=await run("design",{board,text:"增加游戏和手记"});
  await apply(change);
  assert((await run("board",{board})).design.cells.some(c=>c.kind==="game"));
  await apply(await run("revision",{board}));
  assert.deepEqual((await run("board",{board})).design,first.design);
  const {json}=await run("template",{board});
  assert.doesNotMatch(json,/不方便|https?:|main\.js/);
  await apply(await run("loadTemplate",{json}));
  assert.equal((await run("status")).boards.length,2);
});
test("输入事件、本人核对与发布三次暂停，不重放步骤，取消不残留产物",async t=>{
  const {run,apply}=setup(t);
  const {board}=await apply(await run("design",{text:"做个写作空间，使用手记"}));
  const req={board,steps:["trim","unique","publish"],rules:[rule("trim",{actor:"human",trigger:"event"}),rule("unique"),rule("publish")]};
  const paused=await apply(await run("flow",req));
  assert.equal(paused.kind,"decision");assert.equal(paused.preview.kind,"event");
  await run("stop");
  await assert.rejects(apply(paused,{text:"不应保存"}));
  assert.equal((await run("status")).resources.length,0);
  const event=await apply(await run("flow",req));
  const review=await apply(event,{text:"初稿"});
  assert.equal(review.preview.input,"初稿");
  const result=await apply(review,{text:" 草稿 \n  核准 \n草稿\n"});
  assert.equal(result.preview.text,"草稿\n核准");
  assert.equal((await run("status")).resources.length,0);
  await apply(result);
  assert.equal((await run("status")).resources.length,1);
  assert.equal((await run("board",{board})).logs.length,1);
  const release=await run("flow",{board,steps:["trim"],rules:[rule("trim",{trigger:"delay",seconds:10})],text:"等一下"});
  const waiting=apply(release);
  await run("stop");await assert.rejects(waiting);
  assert.equal((await run("board",{board})).logs.length,1);
});
test("工坊绑定完整字段至确认请求，拒绝冲突输入，并保留单文本调用",async t=>{
  const {run,apply}=setup(t);
  const tool={name:"时间换算",description:"换算秒",code:'return String(Number(input)*(fields[1]==="ms"?1000:1))+" "+fields[1]',
    fields:[{kind:"number",label:"秒",value:"1"},{kind:"text",label:"目标",value:"s"}],tests:[{input:"1",expected:"1 s"}]};
  const gate=await apply(await run("loadTool",{json:JSON.stringify({format:"dongbean.tool/1",tool})}));
  await apply(gate);
  const skill=gate.preview.skill,fields=["0.025","ms"];
  const draft=await run("use",{skill,fields});
  assert.deepEqual(draft.preview.fields,fields);
  fields[0]="42";
  const output=await apply(draft);
  assert.equal(output.preview.text,"25 ms");
  await apply(output);
  for(const bad of [{fields:["1"]},{fields:[null,"s"]},{fields:["NaN","s"]},{fields,text:"2"},{fields,resource:"abc"}])
    await assert.rejects(run("use",{skill,...bad}));
  const original=await apply(await run("use",{skill,text:"2"}));
  assert.equal(original.preview.text,"2 s");
});
test("隔离工具先测试再安装，失败版本不替换，绑定后可复用，迁移后没有继承授权",async t=>{
  const {run,apply}=setup(t);
  const tool={name:"三倍",description:"样例",code:"return String(Number(input)*3)",fields:[{kind:"lines",label:"数字",value:"4"}],tests:[{input:"4",expected:"12"}]};
  const bundle=t=>JSON.stringify({format:"dongbean.tool/1",tool:t});
  const check=await run("loadTool",{json:bundle(tool)});
  assert.equal((await run("status")).skills.length,0);
  const gate=await apply(check);assert.equal(gate.kind,"install");
  assert.equal((await run("status")).skills.length,0);
  await apply(gate);
  const skill=gate.preview.skill;
  const fail=await apply(await run("loadTool",{json:bundle({...tool,code:"return 7"}),skill}));
  assert.equal(fail.kind,"failed");assert.equal((await run("review",{skill})).tool.code,tool.code);
  const {board}=await apply(await run("design",{text:"创建编程工作区，包含资料、数据表、实验记录、工具和网页"}));
  await apply(await run("bind",{board,skill}));
  const output=await apply(await run("flow",{board,steps:["forge","record","publish"],text:"1234"}));
  assert.equal(output.preview.text,"3702");
  await apply(output);
  const found=await run("search",{text:"3702"});assert(found.results[0].exact);
  await apply(await run("settings",{learn:true,memory:true}));
  const password="synthetic-demo-password";
  const {base64}=await run("export",{password});
  const second=setup(t);
  await assert.rejects(second.run("import",{base64,password:"not-the-password"}));
  assert.equal((await second.run("status")).boards.length,0);
  const preview=await second.run("import",{base64,password});
  await second.apply(preview);
  const restored=await second.run("status");
  assert.equal(restored.learn,false);assert.equal(restored.memory,false);assert.equal(restored.skills.length,1);
  const next=await second.apply(await second.run("use",{skill,text:"5"}));
  assert.equal(next.preview.text,"15");
  assert.equal((await second.run("undo")).resources.length,0);
});
test("手动和习惯组合共用可中断计划，日程与数据在同一空间协作",async t=>{
  const {run,apply}=setup(t);
  await assert.rejects(run("plan"));
  await apply(await run("plan",{name:"整理资料",apps:[{id:"study",goal:"查参数"},"code","lab"]}));
  const plan=(await run("status")).plans[0];
  assert.equal(plan.next.goal,"查参数");
  await apply(await run("finish",{plan:plan.id,key:plan.next.key}));
  assert.equal((await run("status")).plans[0].next.app.id,"code");
  await apply(await run("guide",{text:"我喜欢写日记"}));
  const board=(await run("status")).boards[0].id;
  const agenda=await run("agenda",{board,title:"核对记录",when:"2027-01-01T13:30"});
  await apply(agenda);
  const table=await run("table",{board,text:"类别,金额\n材料,2.50\n材料,3.50",replace:true,by:"类别"});
  assert.equal(table.preview.groups[0].totals[0].value,"6.00");
  await apply(table);
  assert.match(JSON.stringify(await run("board",{board})),/核对记录/);
  const data=await run("bench",{input:{kind:"fit",data:"1,5;2,8;3,11",x:4}});
  assert.deepEqual(data.prediction,{x:4,y:14,outside:true});
});
test("无前端运行本机计算、显式仿真示例、棋局、绘图和 MIDI，拒绝读取任意路径",async t=>{
  const {run,apply}=setup(t);
  const exp=await run("experiment",{mode:"rtl"});
  assert.match(exp.preview.text,/65088/);
  if(fs.existsSync(process.env.DONGBEAN_PYTHON||path.resolve(__dirname,"..",".venv",process.platform==="win32"?"Scripts/python.exe":"bin/python"))){
    const values=await run("resource",{text:"14 15 16",name:"三轮实验"});await apply(values);
    assert.equal(Number((await run("calculate",{resource:values.preview.id,code:"mean(data)"})).preview.text),15);
    await assert.rejects(run("calculate",{code:"import os"}));
  }
  assert.equal((await run("play",{moves:[1,2,1,2,1,3],action:"partner"})).winner,"X");
  const c=await run("compose",{text:"底色 #153858\n圆 320 188 96 #fbb975\n速度 112\n旋律 D4 F#4 A4 - B4 A4 F#4 E4 D4 -"});
  assert.match(c.svg,/<svg/);assert.equal(Buffer.from(c.midiBase64,"base64").toString("ascii",0,4),"MThd");
  await assert.rejects(run("document",{path:"C:/",name:"x.md",base64:"cQ=="}));
  await assert.rejects(run("vision",{width:1025,height:0}));
  await assert.rejects(run("train",{samples:[]}));
  for(const op of ["backup","restore","exec","openFile","shell","fetch","launch","__proto__"])
    await assert.rejects(run(op));
});
