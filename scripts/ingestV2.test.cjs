const {test}=require("node:test");
const assert=require("node:assert/strict");
const os=require("node:os");
const fs=require("node:fs");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {getEventListeners}=require("node:events");
const {setTimeout:delay}=require("node:timers/promises");
const {ingest}=require("../electron/ingestV2.cjs");

const py=process.env.DONGBEAN_DOC_PYTHON||path.join(process.env.LOCALAPPDATA||"","Programs/Python/Python311/python.exe");
const host={root:path.resolve(__dirname,"../tools/companion"),py};
const python={skip:!fs.existsSync(py)?"未配置系统文档 Python":false};
const doc=(name,value)=>({name,base64:Buffer.from(value).toString("base64")});
function isolated(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dongbean-ingest-test-"));
  t.mock.method(os,"tmpdir",()=>dir);
  t.after(()=>{
    assert.deepEqual(fs.readdirSync(dir),[],"临时文档及子目录应已清理");
    fs.rmdirSync(dir);
  });
  return dir;
}
test("文档只能以限定格式、文件名和标准 Base64 字节提交",async()=>{
  const sample=doc("笔记.md","正文");
  for(const bad of [null,[],{...sample,path:"C:\\a"},{...sample,py:"other"},{name:"a.txt",base64:[]},
    ...["../paper.pdf","..\\notes.txt","C:notes.txt","//host/share.txt","file:///a.txt","text\u0000.txt",
      "外部\u202e.txt","x.docm","a.exe","music.mp3","a.pdf","x.docx","x.txt "].map(name=>({...sample,name})),
    ...["","!@#$","YWJj\n","Zh==","A".repeat(4*Math.ceil(8*1024*1024/3)+4)].map(base64=>({...sample,base64}))])
    await assert.rejects(ingest(host,bad),/提交|文件名|支持|Base64|内容编码|扩展名/);
  for(const bad of [{...host,root:"relative"},{...host,py:"//remote/python.exe"}])
    await assert.rejects(ingest(bad,sample),/本机目录/);
});
test("UTF-8 文本与代码仅作正文处理，超过八万字明确标注截断",python,async t=>{
  isolated(t);
  const text="安静工作 🗒️\nprint('这行也只当作文字')";
  assert.deepEqual(await ingest(host,doc("实验笔记.py","\ufeff"+text)),{text,truncated:false});
  const large=await ingest(host,doc("data.TXT","字".repeat(80001)));
  assert.equal(large.text.length,80000);
  assert.equal(large.truncated,true);
  await assert.rejects(ingest(host,doc("oops.txt",Buffer.from([0,1,2]))),/文本/);
});
test("真实 DOCX 表格和段落从内存字节提取，损坏的压缩包也会清理",python,async t=>{
  isolated(t);
  const bytes=execFileSync(py,["-I","-B","-c",[
    "import io,docx,sys","d=docx.Document()","d.add_paragraph('复现记录')",
    "d.add_table(rows=1,cols=1).cell(0,0).text='样本 42'",
    "b=io.BytesIO()","d.save(b)","sys.stdout.buffer.write(b.getvalue())"
  ].join("\n")],{windowsHide:true,shell:false});
  assert.deepEqual(await ingest(host,doc("论文 数据.DOCX",bytes)),{text:"复现记录\n样本 42",truncated:false});
  await assert.rejects(ingest(host,doc("bad.xlsx","PK\x03\x04oops")),/Office|读取失败/);
});
test("取消读取会等子进程关闭、移除监听并清理临时文件",python,async t=>{
  const dir=isolated(t),controller=new AbortController();
  const {signal}=controller,sample=doc("资料.txt","单次读取");
  const job=ingest(host,sample,signal);
  const pending=assert.rejects(job,{name:"AbortError"});
  for(let i=0;i<200&&!getEventListeners(signal,"abort").length;i++)await delay(2);
  assert.equal(fs.readdirSync(dir).length,1);
  controller.abort();
  await pending;
  assert.equal(getEventListeners(signal,"abort").length,0);
  assert.deepEqual(fs.readdirSync(dir),[]);
  await assert.rejects(ingest(host,sample,signal),{name:"AbortError"});
  assert.deepEqual(await ingest(host,sample),{text:"单次读取",truncated:false});
});
