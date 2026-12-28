"use strict";
// Real opt-in model test. Uses only generated data, no desktop or files from the user.
const path=require("node:path"),assert=require("node:assert/strict");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const eng=openEngine();
const q=(op,req={})=>eng.dispatch({op,...req});
const confirm=(p,req={})=>q("confirm",{token:p.token,...req});
async function main(){
  const p=await q("guide",{text:"工作日上午阅读资料，下午绘画，晚上写代码。周末听音乐。",model:true});
  assert.equal(p.preview.personal.moments.length,4);
  console.log("guide",p.preview.source,p.preview.question,await q("runtime"));
  await confirm(p);
  const layout=await q("design",{text:"创建编程工作区，包含资料、数据表、实验记录、工具和网页，用于目标与实测对比",model:true});
  console.log("proposals",layout.preview.options.map(x=>x.cells.map(c=>c.kind)),layout.preview.reason);
  const b=await confirm(layout);
  const project={version:1,entry:"main.js",files:[{name:"main.js",text:"module.exports = input.split(\",\").map(Number).reduce((a,b)=>a+b,0)"}],data:"12,8",params:"1",history:[]};
  const total=await q("experiment",{board:b.board,project});
  assert.equal(Number(total.preview.text),20);
  await confirm(total);
  const ids=[];
  for(const [name,text] of [["测试 A","14 15 16"],["测试 B","20 20 20"]]){
    const raw=await q("resource",{name,text});
    await confirm(raw);
    const values=await q("calculate",{resource:raw.preview.id,code:"mean(data)"});
    console.log(name,values.preview.text);
    assert.equal(Number(values.preview.text),name==="测试 A"?15:20);
    await confirm(values);
    const doc=await q("resource",{name,text:name+" 耗时为 "+text+" 毫秒。三次耗时的均值为 "+values.preview.text+" 毫秒，同一台机器、同一组参数。"});
    ids.push(doc.preview.id);await confirm(doc);
  }
  const study=await q("study",{ids,text:"比较测试 A 和 B 的三次平均耗时，哪组更快？材料能否说明功耗？"});
  console.log("draft",study.preview.draft.slice(0,480),"review",study.preview.review.slice(0,420));
  assert.match(study.preview.draft,/15/);assert.match(study.preview.draft,/20/);
  assert.match(study.preview.draft,/\[S[12]\]/);
  const note=await confirm(study,{note:"均值已用受限 Python 数值计算核对，未测量功耗。"});
  assert.match((await q("read",note)).text,/三次耗时的均值/);
  const tests=[{input:"15,20",expected:"25.00%"},{input:"1,2",expected:"50.00%"},{input:"20,10",expected:"-100.00%"}];
  let tool=await q("tool",{text:"输入逗号分隔的两个正数 a,b，计算相对耗时节省率 (b-a)/b*100。返回保留两位小数的百分比字符串。15,20 返回 25.00%。",tests});
  console.log("new tool",JSON.stringify(tool.preview));
  assert.equal(tool.kind,"check");
  let gate=await confirm(tool);
  if(gate.kind==="repair"){
    console.log("needs repair",gate.preview.after);
    tool=await confirm(gate);
    console.log("revision",tool.preview.code);
    gate=await confirm(tool);
  }
  console.log("test",gate.preview?.after||gate.after);
  assert.equal(gate.kind,"install");
  await confirm(gate);
  const job=await q("use",{skill:gate.preview.skill,text:"3,4"});
  const out=await confirm(job);
  assert.equal(out.preview.text,"25.00%");
  await confirm(out);
  console.log("new input",out.preview.text,"resources",(await q("status")).resources.length);
  const link=await q("bind",{board:b.board,skill:gate.preview.skill});
  await confirm(link);
  const rules=["trim","forge","record","publish"].map((op,i)=>({op,actor:i===0?"pair":"app",gate:"always",match:"",repeat:1,
    trigger:"now",seconds:3,at:0,from:"previous",prompt:i===0?"核对输入数值是否齐全，原样输出两个数。":""}));
  const flow=await q("flow",{board:b.board,steps:rules.map(r=>r.op),rules,text:"15,20"});
  const wait=await confirm(flow);
  assert.equal(wait.kind,"decision");assert(wait.preview.hint.trim());
  console.log("partner suggestion",wait.preview.hint.slice(0,80));
  const report=await confirm(wait,{text:"16,20"});
  assert.equal(report.preview.text,"20.00%");
  await confirm(report);
  assert.equal((await q("board",{board:b.board})).logs.length,1);
  console.log("reviewed and published",report.preview.text);
  console.log("PASS",await q("runtime"));
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>eng.close());
