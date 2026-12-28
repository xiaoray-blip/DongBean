"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const {resolve}=require("node:path");
const code=buildSync({entryPoints:[resolve(__dirname,"../src/platform/help/intake.ts")],
  platform:"node",format:"cjs",bundle:true,write:false}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",code)(mod,require);
const {intake,dictated,fileTask}=mod.exports;
const file=(name,type="",size=9)=>({name,type,size,
  text(){assert.fail("预判不读取文件内容")}});
const turn=(draft="",files=[],excerpt="")=>intake(true,true,()=>({draft,files,excerpt}));

test("R0 → R1 → R5 语音仅追加草稿，显式发送时文本、附上选段、文件按通道归一",()=>{
  const text=dictated("看一下"," 这份表 ");
  assert.equal(text,"看一下 这份表");
  assert.deepEqual(turn(text),{text,clip:"",source:undefined});
  assert.deepEqual(turn(text,[],"已选择"),{text,clip:"已选择",source:undefined});
  const f=file("样例.csv","text/csv");
  assert.deepEqual(turn(" 对比表格 ",[f]),{text:"对比表格",source:"compare",clip:""});
  assert.equal(turn("",[file("a.txt")]).source,"study");
  assert.equal(turn("",[file("a.mp4","video/mp4")]).source,"media");
  assert.equal(turn("",[file("a.png","image/png")]).source,"board");
  assert.equal(turn("",[file("a.dbtool.json")]).source,"create");
  assert.ok(!JSON.stringify(turn(text,[f])).includes(f.name));
});
test("R0 × R1 关闭或正在发送时不读取草稿，非小岛文件、混合材料和冲突指令不降为问答",()=>{
  assert.equal(intake(false,true,()=>assert.fail("读取了受限草稿")),undefined);
  assert.equal(intake(true,false,()=>({draft:"分析",files:[file("a.csv")],excerpt:""})).issue,"files");
  assert.equal(turn("分析",[file("a.csv")],"片段").issue,"files");
  assert.equal(turn("分析",[file("a.png"),file("b.csv")]).issue,"files");
  assert.equal(turn("",[],"只有选段"),undefined);
  assert.equal(turn("  "),undefined);
  assert.equal(turn("a".repeat(4001)).issue,"size");
  assert.equal(turn("分析",[],"b".repeat(2401)).issue,"size");
  assert.equal(dictated("x".repeat(3997),"不会被截断"),undefined);
  assert.equal(dictated("x".repeat(3997),"两个").length,4000);
  assert.equal(dictated("草稿","   "),undefined);
});
test("R1 文件只查元数据，图片路径、类型、数量和大小超界即停止",()=>{
  for(const f of [file("图.png","image/svg+xml"),file("路径/图.jpg"),file("a.webp","image/png"),
    file("x.png","",0),file("x.png","",1.2),file("x.png","",12*1024*1024+1),
    file("x.png","",NaN),file("图.png","text/html"),file(".png")])assert.equal(fileTask([f]),undefined);
  const image=file("a.JPEG","image/jpeg",12*1024*1024);
  assert.equal(fileTask(Array(12).fill(image)),"board");
  assert.equal(fileTask(Array(13).fill(image)),undefined);
  assert.equal(fileTask([file("a.csv"),file("b.tsv")]),"compare");
});
