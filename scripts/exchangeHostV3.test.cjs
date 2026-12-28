"use strict";
const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {randomBytes,randomUUID,createHash} = require("node:crypto");
const {getEventListeners} = require("node:events");
const {setTimeout:delay} = require("node:timers/promises");
const {execFileSync} = require("node:child_process");
const {exchange} = require("../electron/exchangeV3.cjs");
const {ingest} = require("../electron/ingestV2.cjs");
const {folderGrant} = require("../electron/handoffV3.cjs");
const py = process.env.DONGBEAN_DOC_PYTHON || path.join(process.env.LOCALAPPDATA||"", "Programs/Python/Python311/python.exe");
const host = {root:path.resolve(__dirname,"../tools/companion"),py};
const local = {skip:!fs.existsSync(py)?"未配置文档 Python":false};
const rows = [["方案","平均值","备注"],["A","15","25.00%"],["B","20","=SUM(B2:B3)"]];
const base = {format:"xlsx",title:"实验记录",text:"第一次复现\n耗时单位 ms",rows};
const make = (format, options={}) => exchange(host,{...base,format,...options});
function inspect(bytes,lines) {
  return JSON.parse(execFileSync(py,["-I","-B","-c",[
    "import io, json, sys",
    "src=io.BytesIO(sys.stdin.buffer.read())",...lines,
    "sys.stdout.buffer.write(json.dumps(result).encode('ascii'))"
  ].join("\n")],{windowsHide:true,shell:false,input:Buffer.from(bytes.base64,"base64"),timeout:20000}));
}
test("只接受固定转换字段、有界矩形表格及纯文本，禁止路径参数和格式走私", async()=>{
  for (const bad of [null,[],{}, {...base,destination:"C:/output"}, {...base,url:"https://example.com"},
    {...base,script:"x"}, {...base,py:"python.exe"}, {...base,title:"abc\ndef"}, {...base,text:"\u0000"},
    {...base,text:"x".repeat(60001)}, {...base,text:"x".repeat(59998)}, {...base,text:"",rows:[]},
    ...["xlsm","docm","exe","xlsx.exe","/pdf","pdf\0","__proto__"].map(format=>({...base,format})),
    ...[{},null,[[]],[[123]],[[[]]],[["a"],["1","2"]],[["x".repeat(8001)]],[[...Array(65).fill("x")]],
      Array(1001).fill(["x"]), Array(500).fill(Array(21).fill("x"))].map(rows=>({...base,rows}))])
    await assert.rejects(exchange(host,bad),/格式|字符|过长|材料|内容|表格|字段|列|行/);
  await assert.rejects(exchange({...host,py:"//remote/python.exe"},base),/本机/);
  await assert.rejects(exchange({...host,root:"relative"},base),/本机/);
});
test("XLSX 真正的数值可参与分析，公式、外链和编号保持纯字符串",local,async()=>{
  const result=await make("xlsx",{rows:[...rows,["001","-7.2","https://example.org/"]]});
  assert.match(result.name,/\.xlsx$/);
  const table=inspect(result,[
    "import openpyxl, zipfile",
    "book=openpyxl.load_workbook(src, data_only=False)",
    "s=book['数据']",
    "result=dict(cells=list(s.values), total=sum(c.value for c in s['B'][1:]),",
    "    formula=s['C3'].data_type, linked=s['C4'].hyperlink is not None, sheets=book.sheetnames,",
    "    hidden=any('externalLinks/' in k or k.endswith('.bin') for k in zipfile.ZipFile(src).namelist()))"
  ]);
  assert.deepEqual(table.sheets,["数据","说明"]);
  assert.deepEqual(table.cells[3],["001",-7.2,"https://example.org/"]);
  assert.equal(table.formula,"s");assert.equal(table.total,27.8);
  assert.equal(table.linked,false);assert.equal(table.hidden,false);
  const parsed=await ingest(host,result);
  assert.equal(parsed.truncated,false);
  assert.match(parsed.text,/方案\t平均值\t备注\nA\t15\t25.00%/);
  assert.match(parsed.text,/实验记录\n第一次复现\n耗时单位 ms/);
});
test("DOCX 研究报告可由 Word 文档库重新打开并以段落和单元格提取",local,async()=>{
  const report=await make("docx",{text:base.text+"\n证据 <S1> & <S2>"});
  const view=inspect(report,[
    "import docx",
    "doc=docx.Document(src)",
    "result=dict(title=doc.core_properties.title, paragraphs=[p.text for p in doc.paragraphs],",
    "  rows=[[cell.text for cell in r.cells] for r in doc.tables[0].rows],",
    "  external=any(link.is_external for link in doc.part.rels.values()))"
  ]);
  assert.equal(view.title,base.title);assert.deepEqual(view.rows,rows);
  assert.equal(view.external,false);assert.equal(view.paragraphs.at(-1),"证据 <S1> & <S2>");
  assert.match((await ingest(host,report)).text,/实验记录\n第一次复现\n耗时单位 ms\n证据 <S1> & <S2>\n方案/);
});
test("PDF 跨页表格可由独立解析器提取文本，页尾不遗漏数据",local,async()=>{
  const report=await make("pdf",{rows:[rows[0],...Array.from({length:58},(_,i)=>["样本",String(i),"测量值"]),["末行","101","结束"]]});
  const doc=inspect(report,[
    "from pypdf import PdfReader",
    "pdf=PdfReader(src)",
    "result=dict(count=len(pdf.pages),first=pdf.pages[0].extract_text(),last=pdf.pages[-1].extract_text(),",
    "  annotations=any('/Annots' in p for p in pdf.pages))"
  ]);
  assert(doc.count>=2);assert.match(doc.first,/实验记录/);assert.match(doc.last,/结束/);
  assert.equal(doc.annotations,false);
  const parsed=await ingest(host,report);
  assert.equal(parsed.truncated,false);assert.match(parsed.text,/〔第 2 页〕/);
  assert.match(parsed.text,/末行\s+101\s+结束/);
});
test("CSV 对特殊开头作公式防护，JSON 原样保留字段，显示文件名不含路径",local,async()=>{
  const cells=['逗号,引号"','换\n行',"0.5","=SUM(B2:B3)","\t-3","\r2","　+7","\u200b@链接","＝A1","－2"," @字段"];
  const input={title:"../CON:\\外部文件",rows:[cells]};
  const csv=await make("csv",input);
  assert.doesNotMatch(csv.name,/[\\/:]|\.\./);
  const decoded=inspect(csv,["import csv","result=list(csv.reader(io.TextIOWrapper(src,encoding='utf-8-sig',newline='')))"]);
  assert.deepEqual(decoded,[cells.map((s,i)=>i<3?s:"'"+s)]);
  assert.match((await ingest(host,csv)).text,/'=SUM/);
  const json=await make("json",input);
  const result=JSON.parse((await ingest(host,json)).text);
  assert.deepEqual(result,{...input,text:base.text});
  const plain=await make("csv",{text:"第一段\n第二段",rows:[]});
  assert.match((await ingest(host,plain)).text,/"实验记录"\r\n"第一段"\r\n"第二段"/);
});
test("停止转换释放子进程和监听器，重新运行互不污染",local,async()=>{
  const controller=new AbortController(),signal=controller.signal;
  const job=assert.rejects(exchange(host,{...base,format:"pdf"},signal),{name:"AbortError"});
  for(let n=0;n<150&&!getEventListeners(signal,"abort").length;n++)await delay(2);
  assert.equal(getEventListeners(signal,"abort").length,1);
  controller.abort();await job;
  assert.equal(getEventListeners(signal,"abort").length,0);
  await assert.rejects(exchange(host,base,signal),{name:"AbortError"});
  const result=await make("json");
  assert.deepEqual(JSON.parse(Buffer.from(result.base64,"base64").toString("utf8")).rows,rows);
});

function delivery(t){
  const parent=fs.realpathSync.native(os.tmpdir());
  const directory=fs.mkdtempSync(path.join(parent,"dongbean-report-"));
  function verifyRoot(){
    const real=fs.realpathSync.native(directory);
    assert.equal(directory,real);
    assert.equal(path.dirname(real),parent);
    assert.match(path.basename(real),/^dongbean-report-[a-zA-Z0-9_-]{6}$/);
    assert.equal(fs.lstatSync(directory).isSymbolicLink(),false);
    return real;
  }
  verifyRoot();
  t.after(()=>fs.rmSync(verifyRoot(),{recursive:true,force:true}));
  const config={directory,inputs:[],write:true};
  const ticket=randomUUID(),secret=randomBytes(32).toString("hex");
  const item=(format,text)=>({format,base64:Buffer.from(text).toString("base64")});
  const items=[item("json",'{"title":"核对"}'),item("pdf","original PDF")];
  const folder=path.join(directory,"DongBean-"+ticket);
  const receipt=path.join(folder,"receipt.json");
  const report=path.join(folder,"report.pdf");
  const publish=()=>folderGrant(config).publish(ticket,items,secret);
  return {directory,config,ticket,secret,items,folder,receipt,report,publish,item};
}

test("签发凭据只绑定本轮。重启后保留首次生成的 Office 或 PDF 字节及写入时间",t=>{
  const {config,ticket,items,secret,receipt,report,publish,item}=delivery(t);
  items.push(item("xlsx","first workbook"),item("docx","first document"));
  const original=publish();
  const before=fs.statSync(report,{bigint:true}).mtimeNs;
  assert.equal(original.ticket,ticket);
  assert.equal(original.folder,"DongBean-"+ticket);
  assert.match(original.mac,/^[0-9a-f]{64}$/);
  const raw=fs.readFileSync(receipt,"utf8");
  assert(!raw.includes(secret));
  assert.deepEqual(JSON.parse(raw),original);
  const rerendered=items.map((x,i)=>i?item(x.format,"changed timestamp "+i):x);
  assert.deepEqual(folderGrant(config).publish(ticket,rerendered,secret),original);
  assert.equal(fs.readFileSync(report,"utf8"),"original PDF");
  assert.equal(fs.statSync(report,{bigint:true}).mtimeNs,before);
  assert.equal(fs.readFileSync(receipt,"utf8"),raw);
  const grant=folderGrant(config);
  assert.throws(()=>grant.publish(ticket,items,randomBytes(32).toString("hex")));
  for(const changed of [items.slice(1),items.slice().reverse(),[item("json","{}"),...items.slice(1)]]){
    assert.throws(()=>grant.publish(ticket,changed,secret));
  }
});

test("报告与明文哈希同时被改动、票据被替换或目录有额外文件时拒绝采纳",t=>{
  const {folder,receipt,report,publish}=delivery(t);
  const original=publish();
  const forged=JSON.stringify({...original,extra:"不受信任的字段"});
  for(const value of [forged,"{}",JSON.stringify({...original,ticket:randomUUID()}),
    JSON.stringify({...original,folder:"another-batch"}),JSON.stringify({...original,mac:"0".repeat(64)}),
    JSON.stringify({...original,files:[original.files[0],original.files[0]]})]){
    fs.writeFileSync(receipt,value);
    assert.throws(publish);
    assert.equal(fs.readFileSync(receipt,"utf8"),value);
  }
  fs.writeFileSync(receipt,JSON.stringify(original));
  const edited="third-party edit";
  fs.writeFileSync(report,edited);
  assert.throws(publish);
  const changed=structuredClone(original);
  changed.files[1].hash=createHash("sha256").update(edited).digest("hex");
  fs.writeFileSync(receipt,JSON.stringify(changed));
  assert.throws(publish);
  assert.equal(fs.readFileSync(report,"utf8"),edited);
  fs.writeFileSync(report,"original PDF");
  fs.writeFileSync(receipt,JSON.stringify(original));
  assert.deepEqual(publish(),original);
  fs.writeFileSync(path.join(folder,"other.txt"),"outside the manifest");
  assert.throws(publish);
  assert.equal(fs.readFileSync(path.join(folder,"other.txt"),"utf8"),"outside the manifest");
});

test("复制完整回执和报告到另一个授权目录、替换批次目录或添加硬链接均不可复用",t=>{
  const {ticket,items,secret,folder,report,publish}=delivery(t);
  const {config}=delivery(t);
  publish();
  const copy=path.join(config.directory,"DongBean-"+ticket);
  fs.cpSync(folder,copy,{recursive:true});
  assert.throws(()=>folderGrant(config).publish(ticket,items,secret));
  const link=path.join(config.directory,"duplicate.pdf");
  fs.linkSync(report,link);
  assert.throws(publish);
  fs.unlinkSync(link);
  const previous=folder+"-original";
  fs.renameSync(folder,previous);
  fs.cpSync(previous,folder,{recursive:true});
  assert.throws(publish);
  assert.equal(fs.readFileSync(report,"utf8"),"original PDF");
});

test("拒绝隐式授权、重复格式、不完整编码和缺失密钥，失败不生成目录",t=>{
  const {config,ticket,secret,items,directory}=delivery(t);
  const disabled={...config,write:false};
  const restricted=folderGrant(disabled);
  disabled.write=true;
  assert.throws(()=>restricted.publish(ticket,items,secret));
  const grant=folderGrant(config);
  for(const args of [[ticket,items],[ticket,items,ticket],["../else",items,secret],[ticket,[],secret],
    [ticket,[items[0],items[0]],secret],[ticket,[{format:"pdf",base64:"!"}],secret]]){
    assert.throws(()=>grant.publish(...args));
  }
  assert.deepEqual(fs.readdirSync(directory),[]);
});
