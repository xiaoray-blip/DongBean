"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {layout,person,health,buildIndex,verifyIndex}=require("../electron/runtime23.cjs");
function temp(){
  const r=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"豆 测试23-")));
  return r;
}
function fixture(){
  const r=temp(),put=(file,text)=>{const p=path.join(r,file);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,text)};
  for(const f of ["python23/python.exe","python23/python311._pth","companion/model/config.json","companion/model/model.safetensors","engine/companion/engine.py","engine/windowsV5.exe","engine/native23/app-cli.bin","engine/native23/app-gui.bin"])put(f,"test");
  const index=buildIndex(r);
  put("engine/distribution23.json",JSON.stringify(index));
  return {r,dir:path.join(r,"engine"),put,index};
}
test("可移动目录根据自身位置选择模型与运行环境，禁止回落到开发机",()=>{
  const {r,dir,put}=fixture();
  const opts=layout(dir,true);
  assert.equal(opts.py,path.join(r,"python23/python.exe"));
  assert.equal(opts.model,path.join(r,"companion/model"));
  assert(verifyIndex(r,opts.index)>0);
  put("python23/python.exe","fake");assert.throws(()=>layout(dir,true),/校验/);
  assert.throws(()=>layout(temp(),true),/缺少/);
});
test("拒绝目录逃逸、外部代码或新增的冒名 Python 模块",()=>{
  const {r,put,index}=fixture();
  assert.throws(()=>verifyIndex(r,{...index,files:[{path:"../escape"}]}));
  put("python23/sitecustomize.py","print(0)");assert.throws(()=>verifyIndex(r,index));
});
test("独立成长位置与安装目录分开，拒绝越界、路径大小写别名与符号链接",()=>{
  const r=temp(),a=person(r,"alice"),b=person(r,"bob");
  assert.notEqual(a,b);assert.equal(a,person(r,"alice"));
  for(const n of ["","a/b","..","Bob","con","a:b","COM1","nul "])assert.throws(()=>person(r,n));
  fs.symlinkSync(a,path.join(path.dirname(b),"other"),"junction");
  assert.throws(()=>person(r,"other"));
});
test("本机能力报告不泄露路径、用户名或模型输出，内存不足明确停止训练",()=>{
  const {dir}=fixture(),opts=layout(dir,true);
  const info=health(opts,{ok:true,info:dir,threads:2,weightMiB:4200,availableMiB:1024,freeVramMiB:0,bf16:false,
    inference:{backend:"unavailable",reason:dir},training:{backend:"unavailable",reason:dir}});
  assert.equal(info.training.backend,"unavailable");
  assert(!JSON.stringify(info).includes("python23"));
  assert(!JSON.stringify(info).includes("豆 测试"));
  assert.equal(info.nativeGui,true);
});
