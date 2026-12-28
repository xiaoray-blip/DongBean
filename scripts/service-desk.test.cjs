"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const source=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceDesk.ts")],
  write:false,bundle:true,platform:"node",format:"cjs"}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",source)(mod,require);
const desk=mod.exports;

test("local comparison aligns rows, converts exact units, leaves ambiguous items for review",()=>{
  const result=desk.compareTables(...desk.demoTables);
  assert.deepEqual([result.changed,result.equal,result.review,result.converted],[2,1,2,1]);
  assert.deepEqual(result.rows.map(r=>r.reason),["相同","+50 g","仅左表","-30 g","仅右表"]);
  const sheet=desk.comparisonFile(result,true);
  assert.ok(sheet.startsWith("\uFEFF"));
  assert.ok(!sheet.includes("面粉"));
  assert.ok(sheet.includes('"\'-30 g"'));
  assert.ok(sheet.includes('"糖","200 g","250 g","\'+50 g"'));
  assert.equal(sheet.split("\r\n").length,5);
});
test("table comparison leaves no apparent match where units or keys disagree",()=>{
  const result=desk.compareTables("项目,值,单位\n甲,1,g\n甲,2,g\n乙,20,kg\n丙,3,kg",
    "项目\t值\t单位\n甲\t1\tg\n乙\t20\ts\n丙\t3\t");
  assert.deepEqual(result.rows.map(r=>r.reason),["重名项目","单位不兼容","缺少单位"]);
  assert.equal(result.rows[0].linesA,"2、3");
  assert.equal(result.review,3);
  assert.throws(()=>desk.compareTables("项目,值\n甲,=foo()",desk.demoTables[1]));
});
test("two-column local lists use literal equality with escaped quotes on export",()=>{
  const left='项目,值\n"苹果,梨",2\n核桃,"红""色"\n桃子,3';
  const result=desk.compareTables(left,'项目\t值\n桃子\t3\n核桃\t白色\n苹果,梨\t02');
  assert.equal(result.literal,true);
  assert.equal(result.changed,2);
  assert.equal(result.equal,1);
  assert.match(desk.comparisonFile(result,false),/"苹果,梨","2","02","原值不同","2","4"/);
  assert.match(desk.comparisonFile(result,false),/"红""色"/);
});
test("reading preserves Unicode and rejects blank or binary files",()=>{
  const article="🌳".repeat(772);
  assert.equal(desk.readPassages(article).join(""),article);
  assert.deepEqual(desk.readPassages("\uFEFF段落一\r\n\r段落二 \n"),["段落一","段落二"]);
  assert.throws(()=>desk.readPassages(" \t"));
  assert.throws(()=>desk.readPassages("abc\0"));
});
test("practice cards mask every answer and export only selected notes, questions and key",()=>{
  const card=desk.makeCard("月球绕地球运行。月球会反射阳光。","月球");
  assert.equal(card.front,"____绕地球运行。____会反射阳光。");
  assert.throws(()=>desk.makeCard("月球","月球"));
  assert.throws(()=>desk.makeCard("月球与地球","太阳"));
  assert.equal(desk.correctRecall(" 月球 ","月球"),true);
  assert.equal(desk.correctRecall(" 月 ","月球"),false);
  assert.equal(desk.correctRecall(" Ａ１ ","A1"),true);
  const output=desk.exportReading("要点",[card]);
  assert.equal(output,"阅读笔记\n\n要点\n\n练习 1\n____绕地球运行。____会反射阳光。\n\n参考答案\n1. 月球");
});
test("time annotations use the original position and cannot inject extra cues",()=>{
  assert.equal(desk.toClock(59.9998),"00:01:00.000");
  assert.equal(desk.validSelection(.2,.3),true);
  assert.equal(desk.clipNotes(0.25,3601.54,"<i>重点</i>\n\n -->"),
    "WEBVTT\n\n00:00:00.250 --> 01:00:01.540\n&lt;i&gt;重点&lt;/i&gt;  --&gt;\n");
  for(const pair of [[1,1],[2,1],[-1,2],[0,Infinity],[NaN,2]])assert.throws(()=>desk.clipNotes(...pair,""));
});
test("tool cards round-trip only known recipes, names and bounded settings",()=>{
  const tool={v:1,recipe:"unit",params:["kg","g"],name:"烘焙换算",numbered:false};
  const load=patch=>desk.decodeCard(JSON.stringify({...tool,...patch}));
  assert.deepEqual(load({}),tool);
  for(const change of [{recipe:"constructor"},{recipe:"__proto__"},{recipe:"list"},{name:"<script>"},
      {params:["g"]},{params:["kg","file:///"]},{input:"私有内容"},{code:"return 1"},{numbered:1}]){
    assert.throws(()=>load(change));
  }
  assert.equal(desk.presentOutput("甲\n乙",true),"1. 甲\n2. 乙");
  assert.throws(()=>desk.presentOutput(" "));
  assert.throws(()=>desk.presentOutput("x".repeat(5000)));
});
test("stable methods stay within their task and never replace an imported tool",()=>{
  const known={create:Object.keys(desk.recipes),compare:["changes","all"],study:["excerpt","recall"],media:[]};
  for(const [mode,choices] of Object.entries(known)){
    for(const value of [...Object.values(known).flat(),"constructor","__proto__","文件名字","https://invalid.test",undefined]){
      assert.equal(desk.preferredMethod(mode,value),choices.includes(value)?value:undefined);
    }
  }
  assert.equal(desk.preferredMethod("create","stats",true),undefined);
  assert.equal(desk.preferredMethod("compare","changes",true),"changes");
  assert.equal(desk.preferredMethod("study","recall",true),"recall");
});
