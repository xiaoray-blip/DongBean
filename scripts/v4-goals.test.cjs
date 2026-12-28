"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {buildSync}=require("esbuild"),{resolve}=require("node:path"),{randomUUID}=require("node:crypto");
const path=resolve(__dirname,"../src/lib/service");
const src=buildSync({stdin:{resolveDir:path,contents:[
    'export {createServiceAgent} from "../serviceAgent";',
  ].join("\n")},bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",src)(mod,require);
const {createServiceAgent}=mod.exports;
function launch(){
 const service=createServiceAgent(),taskId=randomUUID(),calls=[];
 const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,read:async()=>({}),feedback:async req=>{calls.push(req.event);return {enabled:true,items:[],platform:{persistent:false,research:false,paused:false,level:3,actions:{}}}}};
 const send=(event,args={})=>service.handle({action:"platform",event,taskId,...args},host);
 return {service,send,host}
}

async function using(fn){
  const fixture=launch();
  try{return await fn(fixture)}
  finally{fixture.service.reset()}
}
test("一个输入的字数和独立数值目标都进入 D、CMD 与 E1",async()=>{
  for(const goal of ["统计字数，同时计算平均值","统计字数，并求和","统计字数，再求和",
    "统计字数和平均值","统计字数，同时统计数值","统计字数，同时汇总数值","统计字数，同时计算平均值和总和"]){
    await using(async({send})=>{
      const {design}=await send("design",{goal});
      assert.deepEqual(design?.steps.map(step=>[step.op,step.from]),[["local.count",["f1"]],["local.describe",["f1"]]],goal);
      const r=await send("run",{version:design.version,inputs:{f1:"1\n2\n3"}});
      assert.equal(r.verified,true);
      assert.match(r.outputs.s1,/字符数 5/);
      assert.match(r.outputs.s2,/合计 6[\s\S]+均值 2/);
      assert.equal(r.cycle.evaluation.expectedViews,2);
      assert.equal(r.cycle.evaluation.deliveredViews,2);
    });
  }
});
test("明确的材料序号和分别处理建立不同输入，保留各自操作和提交依据",async()=>{
  for(const [goal,ops,outputs] of [
    ["第一份转为大写，第二份转为小写",["local.upper","local.lower"],["ABC","xyz"]],
    ["对第一份材料转大写，另将第二份材料统计字数",["local.upper","local.count"],["ABC","非空行 1\n字符数 3"]],
    ["两份材料分别统计字数",["local.count","local.count"],["非空行 1\n字符数 3","非空行 1\n字符数 3"]],
    ["第1份文本先按行拆分再去重，第2份文本转小写",["local.split","local.unique","local.lower"],["abc","abc","xyz"]]
  ]){
    await using(async({send})=>{
      const {design:d}=await send("design",{goal});
      assert.equal(d?.fields.length,2,goal);
      assert.notEqual(d.fields[0].label,d.fields[1].label);
      assert.deepEqual(d.steps.map(step=>step.op),ops);
      assert.deepEqual(d.steps.map(step=>step.from),ops.length===2?[["f1"],["f2"]]:[["f1"],["s1"],["f2"]]);
      const r=await send("run",{version:d.version,inputs:{f1:"abc",f2:"XYZ"}});
      assert.equal(r.verified,true);
      assert.deepEqual(d.views.map(v=>r.outputs[v.from]),outputs);
      assert.equal(r.cycle.evaluation.deliveredViews,ops.length);
      assert.equal(r.cycle.evaluation.expectedViews,ops.length);
    });
  }
});
test("夹杂未知、无法绑定或不唯一的要求时整轮澄清，不能由模型凑足一部分",async()=>{
  for(const goal of ["按行拆分，再去重，然后转成拼音","按行拆分然后翻译成英文","按行拆分，然后用微信发送",
    "先翻译，再编号","按行拆分并压缩成文件","第一份转大写，第三份转小写","第一份转大写，第二份输出拼音",
    "两份材料分别转为大写和小写","两份材料分别转为大写、转为小写","两份材料转为大写",
    "统计字数，然后用外部程序处理，再翻译成英文","按行拆分，求平均值和中位数",
    "按行拆分，再求平均值，再去重，再求和","字段为类别、金额，然后压缩为文件","按行拆分并做拼音工具"]){
    await using(async({send,host})=>{
      let proposals=0;
      host.platform={propose:async()=>{proposals++;return undefined}};
      const r=await send("design",{goal,allowLocalModel:true});
      assert.equal(r.design,undefined,goal);
      assert.ok(r.clarify,goal);
      assert.equal(r.selection?.gap,"ambiguous",goal);
      assert.equal(proposals,0);
    });
  }
});
test("带未知要求的修订不替换、变更前一版本或其操作",()=>using(async({send})=>{
  const {design}=await send("design",{goal:"按行拆分"});
  const r=await send("revise",{goal:"再去重，然后翻译成英文",version:design.version});
  assert.ok(r.clarify);
  assert.equal(r.design,undefined);
  const retry=await send("run",{version:design.version,inputs:{f1:"x\nx"}});
  assert.equal(retry.verified,true);
  assert.deepEqual(Object.values(retry.outputs),["x\nx"]);
}));
test("否定、表单、多个同类指标及已声明的转交仍分别有效",async()=>{
  for(const [goal,ops] of [
    ["统计字数，不要计算平均值",["local.count"]],
    ["充分比较，逐行去重",["local.unique"]],
    ["去掉重复的测量值，计算均值和极差，再绘制趋势图",["local.unique","local.describe","local.chart"]],
    ["计算均值、最大值和总和",["local.describe"]],
    ["合并两份文本，再统计字数",["local.join","local.count"]],
    ["核对两份数据",["local.compare"]],
    ["按行拆分，不要翻译",["local.split"]],
    ["按行拆分，再去重，同时求平均值",["local.split","local.unique","local.describe"]],
    ["把多次测量的数据去重后，画出趋势，再给出均值、极差和总和。",["local.unique","local.chart","local.describe"]],
    ["字段为类别、金额，按类别汇总金额",["local.record","local.group"]],
    ["统计每段字数后用外部程序处理。",["local.lengths"]]
  ]){
    await using(async({send})=>{
      const r=await send("design",{goal});
      assert.deepEqual(r.design?.steps.map(s=>s.op),ops,goal);
      if(goal.includes("外部程序"))assert.ok(r.handoff.some(h=>h.op==="program"));
    });
  }
});
test("按材料自动整理也要覆盖整句，不能跳过第二项",()=>using(async({send})=>{
  const opts={source:"a\nb\nc"};
  const partial=await send("design",{goal:"整理，然后转成拼音",...opts});
  assert.equal(partial.design,undefined);
  assert.equal(partial.selection.gap,"ambiguous");
  const ok=await send("design",{goal:"整理",...opts});
  assert.deepEqual(ok.design.steps.map(s=>s.op),["local.trim"]);
}));
test("表单创建语句与实际字段分开，表单标题不能形成多余字段或拦截汇总",async()=>{
  for(const [goal,names,steps] of [
    ["建立一份植物观测单，记录品种、株高、日期、备注并汇总","品种 株高 日期 备注","record describe"],
    ["请建一个器材登记簿，记录名称、数量、日期并汇总","名称 数量 日期","record describe"],
    ["我想做一个观测表，字段为品种、株高、日期和备注，汇总株高","品种 株高 日期 备注","record describe"],
    ["生成一张读书记录卡，记录标题、页数和备注","标题 页数 备注","record"],
    ["请建立一份实验记录单，记录项目、读数和日期，最后求和","项目 读数 日期","record describe"],
    ["创建度量清单，字段为仪器、读数，统计平均值","仪器 读数","record describe"],
    ["新建一张观测单，字段为平均温度、记录员、日期，再按日期降序","平均温度 记录员 日期","record orderDesc"],
    ["创建测量单，字段为记录人、记录日期、平均温度","记录人 记录日期 平均温度","record"],
    ["创建一份学习进度表，记录课程、练习次数、平均分数，再按平均分数排序","课程 练习次数 平均分数","record order"],
    ["生成温度记录卡，记录地点、平均温度和备注，再求平均值","地点 平均温度 备注","record describe"],
    ["请创建植物统计表，记录品种和株高，求平均值","品种 株高","record describe"],
    ["创建记录单，录入品种，株高，日期，备注并汇总","品种 株高 日期 备注","record describe"]
  ]){
    await using(async({send})=>{
      assert.equal((await send("probe",{goal})).accepted,true,goal);
      const {design:d}=await send("design",{goal});
      assert.deepEqual(d?.fields.map(f=>f.label),names.split(" "),goal);
      assert.deepEqual(d.steps.map(s=>s.op),steps.split(" ").map(s=>"local."+s),goal);
      const values=Object.fromEntries(d.fields.map(f=>[f.id,
        f.type==="date"?"2026-01-01":f.type==="number"?"12":f.required?"样本一":""]));
      const r=await send("run",{version:d.version,rows:[values]});
      assert.equal(r.verified,true,goal);
      assert.match(r.outputs.s1,/样本一/);
      if(steps.includes("describe"))assert.match(r.outputs.s2,/均值 12/);
    });
  }
});
test("表单标题必须带实际的字段声明，不能吞下未匹配操作",async()=>{
  for(const goal of ["建立一份植物观测单，记录品种、株高、日期、备注并汇总，然后上传",
    "先把资料翻译成英文，建立一份植物观测单，记录品种、株高并汇总",
    "建立一份植物观测单，按行拆分，再转成拼音",
    "建立一份植物观测单，记录品种、株高并计算中位数",
    "建立一份植物观测单，记录品种、株高，然后生成图片，再汇总",
    "建立一份植物观测单，记录品种、株高，折算为英寸",
    "建立一份植物观测单，记录品种、株高，随机抽取一条并汇总",
    "建立一份植物观测单，记录品种、株高，写首诗",
    "建立一份植物观测单，记录品种和株高，折算为英寸",
    "建立一份植物观测单，记录品种，株高和备注，写首诗"]){
    await using(async({send})=>{
      const r=await send("design",{goal});
      assert.ok(!r.design&&r.clarify,goal);
    });
  }
});
