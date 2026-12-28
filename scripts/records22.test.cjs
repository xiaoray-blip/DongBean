const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const path=require("node:path");
const {outputFiles}=buildSync({entryPoints:[path.resolve(__dirname,"../src/lib/records22.ts")],platform:"node",bundle:true,write:false});
const mod={exports:{}};
new Function("module",outputFiles[0].text)(mod);
const {cleanRecords22,parseRecords22,seedRecords22,modelSchema22,groupRecords22,migrateRecords22,recordsCsv22,importCsv22,csvCandidate22,serializeRecords22}=mod.exports;
const sample=goal=>parseRecords22(seedRecords22(goal));

test("natural-language seeds, explicit fields, candidate model schema with no model actions",()=>{
  assert.equal(sample("整理学术论文").name,"论文库");
  assert.equal(sample("帮我管理工具库存").name,"库存清单");
  assert.equal(sample("记录家中的书籍").name,"书架");
  assert.deepEqual(sample("表格字段包括：姓名、分类、日期、金额").fields.map(x=>x.type),["text","tag","date","money"]);
  const generated=modelSchema22('内容 {"name":"任务","fields":[{"name":"项目","type":"text","cmd":"untrusted"}],"rows":[["fake"]]}');
  assert.deepEqual(generated,{name:"任务",fields:[{name:"项目",type:"text"}]});
  assert.throws(()=>modelSchema22('{"name":"无效","fields":[{"name":"恶意","type":"html"}]}'));
});
test("grouped accounting adds integer cents exactly, including negative values",()=>{
  const t=csvCandidate22(sample("记账"),"收入,支出,分类\n0.10,-0.20,水果\n0.20,0.15,水果\n7,5,蔬菜",false);
  assert.deepEqual(groupRecords22(t,t.rows,1)[0].totals.map(x=>x.value),["0.30","-0.05","0.35"]);
  assert.equal(groupRecords22(t,t.rows)[0].totals[2].value,"2.35");
  assert.equal(groupRecords22(t,t.rows.slice(0,1))[0].totals[2].value,"0.30");
});
test("CSV BOM, quoted delimiters, multiline fields, escaped quotes, empty cells, robust errors",()=>{
  const t=csvCandidate22(sample("书库"),'\ufeff主题,描述,编号\r\n"甲,乙","A""B\nC",003\r\n丙,,004',true);
  assert.deepEqual(importCsv22(recordsCsv22(t)).slice(1),[["甲,乙",'A"B\nC',"003"],["丙","","004"]]);
  assert.equal(t.fields[2].type,"text");
  for(const csv of ['A,B\n1','A,A\n1,2','A\n"hello','A\n"x"y','A,B\n1,2,3','A,B'])assert.throws(()=>importCsv22(csv));
});
test("formula-like exports are neutralized, numeric negatives preserved",()=>{
  const t=csvCandidate22(sample("清单"),"字段,注解\n=1+2, -text\n-2,@bad\n +cmd,＝bad",true);
  const out=importCsv22(recordsCsv22(t));
  assert.deepEqual(out.slice(1),[["'=1+2","' -text"],["-2","'@bad"],["' +cmd","'＝bad"]]);
});
test("schema migration preserves source by index, rejects invalid date, money, unknown columns and oversize",()=>{
  const t=csvCandidate22(sample("记账"),"金额,日期\n1.45,2024-02-29",true);
  const next=migrateRecords22(t,{name:"表",fields:[{name:"新日期",type:"date"},{name:"备注",type:"memo"}]},[1,-1]);
  assert.deepEqual(next.rows,[["2024-02-29",""]]);
  assert.throws(()=>csvCandidate22(t,"金额\n4.333",false));
  assert.throws(()=>csvCandidate22(t,"日期\n2025-02-29",false));
  assert.throws(()=>csvCandidate22(t,"其他\ntext",false));
  assert.throws(()=>serializeRecords22({...t,rows:Array(2501).fill(t.rows[0])}));
  assert.throws(()=>cleanRecords22(" ".repeat(200001)));
});
test("unknown metadata never survives persistence, repeated migration is stable",()=>{
  const t=sample("开支");
  const safe=cleanRecords22(JSON.stringify({...t,script:"forbidden"}));
  assert.doesNotMatch(safe,/forbidden/);assert.equal(cleanRecords22(safe),safe);
});
