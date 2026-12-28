"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],
  platform:"node",bundle:true,format:"cjs",external:["*?worker&inline"],write:false}).outputFiles[0].text;
function setup(t) {
  const mod={exports:{}};
  new Function("module","require",bundle)(mod,require);
  const service=mod.exports.createServiceAgent();
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,changed:true,items:[]})};
  return {host,service,send:request=>service.handle(request,host)};
}

async function moduleFor(t,goal){
  const {send}=setup(t),taskId=randomUUID();
  const request=(event,data)=>send({action:"platform",event,taskId,...data});
  const {design}=await request("design",{goal});
  assert.ok(design?.fields.length);
  return async(...values)=>{
    assert.equal(values.length,design.fields.length);
    const inputs=Object.fromEntries(design.fields.map(({id},i)=>[id,values[i]]));
    return request("run",{version:design.version,inputs});
  };
}
test("I7、A3 统计只使用真实输入行，正文中的预览尾注没有额外计数权",async t=>{
  const run=await moduleFor(t,"统计字数");
  for(const n of ["30","0","9".repeat(320)]){
    const source="甲\n另有 "+n+" 行匹配，未展开。";
    const reply=await run(source);
    assert.equal(reply.verified,true);
    assert.deepEqual(Object.values(reply.outputs),["非空行 2\n字符数 "+Array.from(source).length]);
  }
});
test("检索结果供下游计算时保留匹配行全文，资料中的非匹配行和展示提示不计入",async t=>{
  const run=await moduleFor(t,"原文检索，再统计字数");
  const rows=Array.from({length:60},(_,i)=>"事件 "+i+" "+("甲".repeat(256))+" 测量完成");
  const expected=rows.map((s,i)=>"第 "+(i+2)+" 行 · "+s).join("\n");
  const result=await run(["备忘",...rows].join("\n"),"测量完成");
  assert.equal(result.verified,true);
  assert.equal(Object.values(result.outputs)[0].length,expected.length);
  assert.equal(Object.values(result.outputs)[0],expected);
  assert.equal(Object.values(result.outputs).at(-1),"非空行 60\n字符数 "+Array.from(expected).length);
});
test("超过展示条数的待办仍须逐行核对，已完成的条目不进入工作结果",async t=>{
  const run=await moduleFor(t,"把我刚选中的内容变成待办清单，统计有多少条。");
  const rows=Array.from({length:79},(_,i)=>"- [ ] 任务 "+i+" "+(i===1?"详情".repeat(190):"核对"));
  const res=await run([...rows,"- [x] 结束"].join("\n"));
  const expected=rows.map((row,i)=>"第 "+(i+1)+" 行 · "+row).join("\n");
  assert.equal(res.verified,true);
  assert.equal(Object.values(res.outputs)[0].length,expected.length);
  assert.equal(Object.values(res.outputs)[0],expected);
  assert.equal(Object.values(res.outputs).at(-1),"非空行 79\n字符数 "+Array.from(expected).length);
});

test("下游不接收过长的截断匹配、零命中或概要文字",async t=>{
  const run=await moduleFor(t,"原文检索，再统计字数");
  for(const [s,q] of [["A\nB","概览"],["说明书\n引用","说明 书"],["A\n".repeat(16_000),"A"]]){
    const reply=await run(s,q);
    assert.equal(reply.ok,false);
    assert.equal(reply.outputs,undefined);
  }
  const next=await run("one\nTWO\nThree","tWo");
  assert.equal(next.verified,true);
  assert.equal(Object.values(next.outputs)[0],"第 2 行 · TWO");
});
