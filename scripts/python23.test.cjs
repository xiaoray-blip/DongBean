"use strict";
const {test}=require("node:test");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const {verify}=require("./verify-python23.cjs");
const {pack}=require("./pack-python23.cjs");

test("构建锁与 50 个精确 wheel 版本一致，包含文档、模型和监测依赖",()=>{
  const lock=require("./python23-lock.json");
  const required=fs.readFileSync(path.join(__dirname,"requirements-python23.txt"),"utf8")
    .split(/\r?\n/).filter(s=>s&&!s.startsWith("#")).map(s=>s.split("=="));
  assert.equal(required.length,50);
  assert.equal(Object.keys(lock).length,required.length+2);
  assert.deepEqual([...new Set(required.map(([k])=>k))].sort(),
    Object.keys(lock).filter(k=>!["cpython","vc143-crt"].includes(k)).sort());
  assert.equal(lock.cpython.version,"3.11.9");
  assert.equal(lock["vc143-crt"].version,"14.44.35112");
  for(const [n,v] of required){
    assert.equal(lock[n].version,v);
    assert.match(lock[n].sha256,/^[a-f0-9]{64}$/);
    assert(lock[n].files>0);
  }
  for(const key of ["psutil","peft","torch","transformers","python_docx","python_pptx","pymupdf","openpyxl","xlsxwriter"])assert(lock[key]);
});
test("拒绝修改现有目录和伪造的便携解释器清单",()=>{
  const base=fs.realpathSync.native(os.tmpdir());
  const tmp=fs.mkdtempSync(path.join(base,"dongbean-python23-"));
  try{
    const list=path.join(tmp,"python23-files.json");
    fs.writeFileSync(list,'{"python.exe":"forged"}');
    assert.throws(()=>verify(tmp),/manifest changed/);
    assert.throws(()=>pack(tmp),/new output directory|Windows x64 builder/);
    assert.deepEqual(fs.readdirSync(tmp),["python23-files.json"]);
    assert.equal(fs.readFileSync(list,"utf8"),'{"python.exe":"forged"}');
  }finally{
    assert.equal(path.dirname(tmp),base);
    assert.equal(fs.realpathSync.native(tmp),tmp);
    fs.unlinkSync(path.join(tmp,"python23-files.json"));
    fs.rmdirSync(tmp);
  }
});
