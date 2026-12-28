"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const path=require("node:path");
const read=name=>{
  const result=buildSync({entryPoints:[path.resolve(__dirname,"../src/platform/generated",name+".ts")],
    platform:"node",format:"cjs",bundle:true,write:false});
  const module={exports:{}};
  Function("module","exports","require",result.outputFiles[0].text)(module,module.exports,require);
  return module.exports;
};
const {moduleIntent,moduleFollowup}=read("intent");
const {problem,transfer,retained,grid,safeCSV}=read("model");
const text=(id,label)=>({type:"text",required:true,id,label});
const base={title:"记录",summary:"本次",version:1,repeat:true,fields:[text("a","项目"),text("b","标记")],
  steps:[{id:"m",op:"one",label:"甲",from:["a"]},{id:"n",op:"two",label:"乙",from:["m"]},{id:"p",op:"two",label:"丙",from:["b"]}],
  views:[{id:"v",from:"n",label:"结果",type:"text"}]};
const sample={inputs:{a:"蓝",b:"否"},rows:[{a:"绿",b:"是"}]};
const result={outputs:{m:"1",n:"2",p:"3"},verified:true,checks:[{id:"n",label:"乙",verified:true}]};
test("arbitrary acquisition goals go to the local read-only probe",()=>{
  for(const text of ["归拢这批记载","串起视频标记、字幕和表格图","导入文件再看总体趋势","想要一张新的观测卡"])
    assert.equal(moduleIntent(text),"probe");
  for(const text of ["不要做工作模块","为什么会有趋势图？","如何分析数据","取消工作台",""])
    assert.equal(moduleIntent(text),undefined);
  assert.equal(moduleIntent("打开我的工作模块"),"library");
});
test("a local follow-up can revise the current module without a new plan",()=>{
  for(const text of ["去掉刚才的排序","再改成列表","再加上编号","请帮我调整输入","不要再排序","取消刚才的排序"])assert.equal(moduleFollowup(text),true);
  for(const text of ["怎么改成列表？","不要添加","不要再打扰","不要再做这个模块","取消刚才的操作","取消刚才的排序吗？","解释一下排序","再告诉我为什么会变成列表"])assert.equal(moduleFollowup(text),false);
});
test("a replan maps unique semantics, never positional identities",()=>{
  const shifted={...base,fields:[text("a","标记"),text("b","类别"),text("c","项目")]};
  assert.deepEqual(transfer(base,shifted,sample),{inputs:{a:"否",b:"",c:"蓝"},rows:[{a:"是",b:"",c:"绿"}]});
  const duplicate={...base,fields:[text("a","项目"),text("b","项目")]};
  assert.deepEqual(transfer(base,duplicate,sample).inputs,{a:"",b:""});
  const rename={...base,fields:[text("a","名称")]};
  assert.equal(transfer(base,rename,sample).inputs.a,"");
  assert.equal(transfer(base,rename,sample,true).inputs.a,"蓝");
  assert.equal(transfer(base,{...base,fields:[text("c","名称")]},sample,true).inputs.c,"");
  assert.equal(transfer(base,{...base,fields:[{...text("a","项目"),type:"date"}]},sample,true).inputs.a,"");
});
test("an edit invalidates just its dependency cone, including column changes",()=>{
  assert.equal(problem(base),undefined);
  assert.deepEqual(retained(base,base,result,["a"]),{outputs:{p:"3"},verified:false,checks:[]});
  const altered=structuredClone(base);altered.steps[1].columns=["数量"];
  assert.deepEqual(retained(base,altered,result).outputs,{m:"1",p:"3"});
  const circular=structuredClone(base);circular.steps[0].from=["n"];
  assert.ok(problem(circular));
  for(const id of ["x y","constructor","__proto__","v"])assert.ok(problem({...base,fields:[text(id,"名称")]}));
});
test("a changed view cannot display or export incompatible results from an older run",()=>{
  const split={...base,fields:[text("a","原文")],repeat:false,
    steps:[{id:"n",op:"local.split",from:["a"],label:"按行拆分"}]};
  for(const [type,value] of [["chart","甲\n乙"],["chart","项,值\n甲,错"],["table","甲,乙\n丙"],["metrics","名称 不是数字"]]){
    const next={...split,version:2,views:[{...split.views[0],type}]};
    assert.equal(retained(split,next,{...result,outputs:{n:value}}),undefined,type);
  }
  const chart={...split,version:2,views:[{...split.views[0],type:"chart"}]};
  const rows={...result,outputs:{n:"项目,数量\n甲,2"}};
  assert.deepEqual(retained(split,chart,rows),{...rows,verified:false});
  assert.deepEqual(retained(split,split,rows),rows);
});

test("an invalid view drops the shared output and check but preserves other branches",()=>{
  const other={id:"w",from:"p",label:"另一项",type:"text"};
  const previous={...base,views:[...base.views,other]};
  const next={...previous,version:2,views:[...previous.views,{id:"x",label:"图",from:"n",type:"chart"}]};
  const check={id:"p",label:"丙",verified:true};
  const old={...result,checks:[...result.checks,check]};
  assert.deepEqual(retained(previous,next,old),{outputs:{m:"1",p:"3"},verified:false,checks:[check]});
  assert.deepEqual(old.outputs,result.outputs);
  assert.equal(old.checks.length,2);
});

test("an ambiguous remap invalidates dependents, and partial output cannot gain a new release",()=>{
  const duplicate={...base,version:2,fields:[text("a","项目"),text("b","项目")]};
  assert.equal(transfer(base,duplicate,sample).inputs.a,"");
  assert.equal(retained(base,duplicate,result),undefined);
  const partial={...result,verified:false,partial:true,outputs:{n:"项目,数量\n甲,2"}};
  const chart={...base,version:2,views:[{...base.views[0],type:"chart"}]};
  assert.equal(retained(base,chart,partial),undefined);
  assert.equal(retained(base,base,{...partial,checks:[]}),undefined);
  assert.deepEqual(retained(base,base,partial),partial);
});

test("exports keep quoted cells and shield spreadsheet formula prefixes",()=>{
  assert.deepEqual(grid('a,b\n"first,second","two\nlines"\n"x""y",z'),[["a","b"],["first,second","two\nlines"],['x"y',"z"]]);
  assert.deepEqual(grid("x\ty\n一\t1"),[["x","y"],["一","1"]]);
  const rows=grid(safeCSV([["=1+1"," @a","＋3","-x","原文"]]).slice(1));
  assert.deepEqual(rows,[["'=1+1","' @a","'＋3","'-x","原文"]]);
});
