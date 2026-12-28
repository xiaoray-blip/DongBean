"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {createInterop,interopActions}=require("../electron/interopV6.cjs");
const api=createInterop(interopActions);
function source(text,name="result.txt"){
  const base64=Buffer.from(Buffer.isBuffer(text)||typeof text==="string"?text:JSON.stringify(text)).toString("base64");
  return {name,base64};
}
const plan=(action,data,name)=>api.plan(action,[source(data,name)]);
const decode=file=>Buffer.from(file.base64,"base64").toString("utf8");
async function convert(action,data,name){return decode(await api.run(plan(action,data,name)))}
const book={title:"A & B: 实验 #1 (10%)",id:"demo",author:[{family:"Wang",given:"Ming"},{literal:"李明"}],
  type:"article-journal",year:2025,DOI:"10.1234/test_x",journal:"Notes",volume:3,issue:4,page:"3-6",publisher:"示例"};
const task={title:"本机测试，合成日程",start:"2026-12-25T09:15:30+08:00",end:"2026-12-25T11:30+08:00"};

test("exchange grants are explicit, narrow and immutable per instance",()=>{
  const grants=["ris"],local=createInterop(grants);
  grants.push("bibtex");
  assert.deepEqual(local.describe().map(p=>p.action),["ris"]);
  assert.deepEqual(local.describe("table"),[]);
  assert.throws(()=>createInterop().plan("ris",[source(book)]));
  for(const bad of [["__proto__"],["constructor"],["ris","ris"],["archive"],"ris"])assert.throws(()=>createInterop(bad));
  assert.throws(()=>local.plan("bibtex",[source(book)]));
});
test("only the exact unused plan can release the approved bytes",async()=>{
  const input=source(book);
  const p=api.plan("csl",[input]);
  const clone=JSON.parse(JSON.stringify(p));
  assert(Object.isFrozen(p)&&Object.isFrozen(p.inputs)&&Object.isFrozen(p.inputs[0]));
  assert.equal(clone.inputs[0].base64,undefined);
  await assert.rejects(api.run(clone));
  await assert.rejects(createInterop(["csl"]).run(p));
  input.base64=source("new text").base64;
  const file=await api.run(p);
  assert.equal(file.name,"report.json");
  assert.equal(file.format,"json");
  assert.equal(JSON.parse(decode(file))[0].title,book.title);
  assert.equal(createHash("sha256").update(decode(file)).digest("hex"),p.hash);
  assert.equal(Buffer.byteLength(decode(file)),p.bytes);
  await assert.rejects(api.run(p));
  const cancelled=plan("bibtex",book);
  await assert.rejects(api.run(cancelled,AbortSignal.abort()),{name:"AbortError"});
  await assert.rejects(api.run(cancelled));
});
test("expired proposals cannot execute",async t=>{
  const p=plan("ris",book);
  t.mock.method(Date,"now",()=>p.until);
  await assert.rejects(api.run(p),/过期/);
});
test("reject paths, secrets, tampering, malformed encodings and resource overflows",()=>{
  const m=source("text");
  for(const name of ["../x.txt","c:\\x.txt","secret.txt","a.pdf","NUL.txt","a.ics.exe","B:note.txt"])
    assert.throws(()=>plan("markdown","safe",name));
  for(const bad of [{...m,hash:"f".repeat(64)},{...m,path:"a.txt"},{...m,base64:m.base64+" "},source(Buffer.from([0xff])),
      source("a\u0000"),source("\u202e"),source("a".repeat(262145))])assert.throws(()=>api.plan("markdown",[bad]));
  for(const inputs of [[],Array(13).fill(m),Array(2).fill(source("x".repeat(150000)))])assert.throws(()=>api.plan("markdown",inputs));
  assert.throws(()=>plan("markdown","*".repeat(4100).concat("\n").repeat(60).replace(/\*/g,"&")),/1 MiB/);
});
test("BibTeX, RIS and CSL JSON recover the same curated citation",async()=>{
  const expected=JSON.parse(await convert("csl",book));
  assert.deepEqual(expected[0].issued,{"date-parts":[[2025]]});
  assert.equal(expected[0]["container-title"],"Notes");
  for(const [action,ext] of [["bibtex","bib"],["ris","ris"],["csl","json"]]){
    const body=await convert(action,book);
    assert.deepEqual(JSON.parse(await convert("csl",body,"notes."+ext)),expected);
    assert((await convert("markdown",body)).includes("实验"));
    assert((await convert("table",body)).includes("Wang, Ming"));
  }
});
test("read public metadata, structured authors, RIS, BibTeX and Chinese CSV together",async()=>{
  const inputs=[source("标题  中文资料\n年份  未提供\nDOI  10.1234/sample\n来源  Crossref 公开元数据\n摘要  synthetic"),
    source({title:"实验",creators:[{creatorType:"author",lastName:"Hu",firstName:"Wei"}],date:"2025-05-26"}),
    source("TY  - JOUR\r\nTI  - Example\r\nPY  - 2023/01\r\nSP  - 21\r\nEP  - 33\r\nL1  - file:///private\r\nER  - \r\n","notes.ris"),
    source('@inproceedings{one,title="{GPU} 2026",year=2026,file={private.pdf}}',"notes.bib"),
    source("标题,年份,作者\n合成,2020,王伟","论文.csv")];
  const body=decode(await api.run(api.plan("csl",inputs)));
  assert(!body.includes("private"));
  const list=JSON.parse(body);
  assert.equal(list.length,5);
  assert.equal(list[0].issued,undefined);
  assert.deepEqual(list[1].author,[{family:"Hu",given:"Wei"}]);
  assert.equal(list[2].page,"21-33");
  assert.equal(list[3].type,"paper-conference");
  assert.equal(list[4].title,"合成");
});
test("citation inputs cannot carry TeX commands, file actions or extra RIS rows",async()=>{
  for(const bad of ["@article{a,title={\\input{bad}}}","@string{a=\"abc\"}","@article{a,title=macro}",
    "@article{a,title={hi},title={extra}}","TY  - JOUR\nTI  - incomplete",{title:"<script>"},{title:"a\nL1  - b"},
    {title:"http://example.invalid"},{title:"a",year:"later"},{title:"a",DOI:"file:///a"},[book,book]])
    assert.throws(()=>plan("bibtex",bad));
  const {title,...extra}=book;
  const body=await convert("ris",{title,...extra,URL:"file:///x",attachments:[{path:"private"}],abstract:"<html>"});
  assert.doesNotMatch(body,/private|file:|<html>/);
  assert.throws(()=>plan("csl",'[{"title":"x","__proto__":{"DOI":"fake"}}]'));
});
test("UTC and exclusive all-day events survive UTF-8 calendar folding",async()=>{
  const loc="实验室,第1组;本地";
  const body=await convert("calendar",[{...task,location:loc,description:"验".repeat(180)},
    {title:"放假",start:"2026-12-31",end:"2027-01-01"}]);
  assert(body.includes("DTSTART:20261225T011530Z\r\nDTEND:20261225T033000Z"));
  assert(body.includes("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101"));
  assert(body.includes("LOCATION:实验室\\,第1组\\;本地"));
  assert(body.split("\r\n").every(line=>Buffer.byteLength(line)<=75));
  const tab=await convert("table",body,"e.ics");
  assert(tab.includes("验".repeat(180))&&tab.includes(loc));
  assert((await convert("markdown",body)).includes("放假"));
  assert((await convert("calendar",tab,"e.tsv")).includes("SUMMARY:放假"));
});
test("decline invalid dates, ambiguous timezone, invitations, links, alarms and attachments",async()=>{
  for(const change of [{start:"2026-02-29"},{start:"2026-12-25T10:00"},{start:task.end},{start:"2026-12-25T00:00+14:30"},
    {end:"2026-12-26"},{end:"2026-12-25T24:00Z"},{title:"event\nATTENDEE:abc"},{description:"https://example.invalid"},
    {attendee:"someone"},{attachment:"file"}])assert.throws(()=>plan("calendar",{...task,...change}));
  const cal=await convert("calendar",task);
  for(const line of ["BEGIN:VALARM","ATTENDEE:abc","URL:xyz","RRULE:abc","ATTACH:abc","SUMMARY:again"])
    assert.throws(()=>plan("calendar",cal.replace("END:VEVENT",line+"\r\nEND:VEVENT"),"e.ics"));
  assert.throws(()=>plan("calendar",cal.replace("BEGIN:VEVENT","METHOD:REQUEST\r\nBEGIN:VEVENT"),"e.ics"));
});
test("table transfer quotes embedded text and neutralizes formula prefixes",async()=>{
  const body=await convert("table",'name,value,score\n"Wang, Ming","=SUM(1,2)",-12.5\n"quote ""x""",＋test,5',"stats.csv");
  assert(body.includes("Wang, Ming\t'=SUM(1,2)\t-12.5"));
  assert(body.includes('"quote ""x"""\t\'＋test\t5'));
  assert.equal(await convert("table",body,"stats.tsv"),body);
  const data=await convert("table",["+2+2","@test","-2+3","＝2+3",4]);
  assert.equal(data,"'+2+2\t'@test\t'-2+3\t'＝2+3\t4\r\n");
  assert.equal(await convert("table",[{title:"test",value:2}]),"title\tvalue\r\ntest\t2\r\n");
  for(const bad of ["a,b\n1",'a,"x',["v","x\t=1"],["v","\ufeff=1"],Array(49).fill("x"),Array(513).fill(["x"])])
    assert.throws(()=>plan("table",bad));
});
test("Markdown output encodes HTML, data links, images and table delimiters",async()=>{
  const md=await convert("markdown","![x](file:///a)\n<img src='x'>\n---\n[id]: data:text/plain,x","a.md");
  assert.doesNotMatch(md,/!\[|<img|file:|data:|---/);
  assert(md.includes("&lt;img")&&md.includes("\\!\\[x\\]"));
  assert((await convert("markdown","a|b,c","a.csv")).includes("a\\|b"));
});

// Exercise the compiled, private local engine. No model, UI, network,
// external software or user files. All directories contain synthetic data.
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const tmp=fs.realpathSync.native(os.tmpdir());
let root,open;
test.before(async()=>{
  root=fs.mkdtempSync(path.join(tmp,"dongbean-interop-"));
  await require("./compile-engine.cjs").compile(root);
  open=require(path.join(root,"engine.cjs")).openEngine;
});
test.after(()=>{
  if(!root)return;
  assert.equal(fs.realpathSync.native(root),root);
  assert.equal(path.dirname(root),tmp);
  assert.match(path.basename(root),/^dongbean-interop-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:100});
});
function fixture(t,files,grants=interopActions,write=true){
  const directory=fs.mkdtempSync(path.join(root,"handoff-"));
  for(const [name,body] of Object.entries(files))fs.writeFileSync(path.join(directory,name),body,{flag:"wx"});
  const vault={directory:fs.mkdtempSync(path.join(root,"vault-")),password:randomUUID()};
  const approvals=[];
  let host,allow=true;
  function restart(programs=grants){
    host?.close();
    host=open({vault,handoff:{directory,inputs:Object.keys(files),write},programs,
      approveDesktop:async(kind,preview)=>{approvals.push({kind,preview});return allow}});
  }
  restart();t.after(()=>host?.close());
  const run=(op,req={})=>host.dispatch({op,...req});
  const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
  const accept=async(op,req)=>confirm(await run(op,req));
  function reports(result,preview){
    assert.match(result.receipt.folder,/^DongBean-[0-9a-f-]{36}$/);
    const dir=path.join(directory,result.receipt.folder);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,"receipt.json"),"utf8")),result.receipt);
    const mapping=new Map();
    for(const item of result.receipt.files){
      assert.match(item.name,/^report\.(?:md|tsv|ics|bib|ris|json)$/);
      const buf=fs.readFileSync(path.join(dir,item.name));
      assert.equal(createHash("sha256").update(buf).digest("hex"),item.hash);
      assert.equal(preview.find(p=>p.output===item.name).hash,item.hash);
      mapping.set(item.name,buf.toString());
    }
    return mapping;
  }
  return {directory,run,confirm,accept,restart,reports,approvals,allow:v=>{allow=v}};
}
test("compiled engine checks grants, approval and post-preview identity before file publication",async t=>{
  const files={"test.bib":await convert("bibtex",book)};
  const h=fixture(t,files,["csl"]);
  const req={action:"csl",files:["test.bib"],write:true};
  await assert.rejects(h.run("program",{...req,files:["other.bib"]}));
  await assert.rejects(h.run("program",{...req,action:"ris"}));
  await assert.rejects(h.run("program",{...req,path:"x"}));
  const stale=await h.run("program",req);
  fs.writeFileSync(path.join(h.directory,"test.bib"),files["test.bib"]+"\n");
  await assert.rejects(h.confirm(stale),/改变/);
  h.allow(false);
  await assert.rejects(h.accept("program",req),/取消/);
  assert.deepEqual(fs.readdirSync(h.directory),Object.keys(files));
  h.allow(true);
  const proposal=await h.run("program",req);
  assert.equal(proposal.preview.inputs[0].name,"test.bib");
  const result=await h.confirm(proposal);
  const reports=h.reports(result,[proposal.preview]);
  assert.equal(JSON.parse(reports.get("report.json"))[0].DOI,book.DOI);
  assert.equal(h.approvals.at(-1).kind,"program");
  await assert.rejects(h.confirm(proposal));
});
test("compiled workflow delivers five citation formats, reloads the recipe and checks grants afresh",async t=>{
  const files={"a.json":JSON.stringify([book]),"b.json":JSON.stringify([{...book,title:"下一次测试",id:"b"}])};
  const h=fixture(t,files);
  const programs=["bibtex","ris","csl","markdown","table"];
  const req={source:{file:"a.json"},programs,write:true};
  h.allow(false);
  await assert.rejects(h.accept("desktopTransfer",req),/取消/);
  assert.deepEqual(fs.readdirSync(h.directory).sort(),["a.json","b.json"]);
  h.allow(true);
  const p=await h.run("desktopTransfer",req);
  assert.deepEqual(p.preview.programs.map(x=>x.action),programs);
  const result=await h.confirm(p),reports=h.reports(result,p.preview.programs);
  assert.equal(reports.size,5);
  const citation=JSON.parse(reports.get("report.json"));
  assert.equal(citation[0].title,book.title);
  for(const ext of ["ris","bib"])assert.deepEqual(JSON.parse(await convert("csl",reports.get("report."+ext))),citation);
  assert(reports.get("report.md").includes("实验")&&reports.get("report.tsv").includes(book.DOI));
  const saved=await h.accept("saveDeskRecipe",{ticket:result.ticket,name:"整理文献"});
  const replay={id:saved.id,source:{file:"b.json"}};
  h.restart(["csl"]);
  const recipes=JSON.stringify(await h.run("deskRecipes"));
  assert(!recipes.includes("a.json")&&!recipes.includes(book.DOI));
  await assert.rejects(h.run("runDeskRecipe",replay),/授权/);
  h.restart();
  const step=await h.run("runDeskRecipe",replay);
  assert.equal(step.kind,"desktopTransfer");
  const again=await h.confirm(step);
  assert.notEqual(again.receipt.folder,result.receipt.folder);
  const next=h.reports(again,step.preview.programs);
  assert.equal(JSON.parse(next.get("report.json"))[0].title,"下一次测试");
  assert.equal(h.approvals.at(-1).kind,"desktopTransfer");
});
test("compiled calendar workflow delivers ICS, reads it through the file grant and rejects hidden alarms",async t=>{
  const h=fixture(t,{},["calendar","markdown","table"]);
  const req={source:{text:JSON.stringify(task)},programs:["calendar","markdown","table"],write:true};
  const p=await h.run("desktopTransfer",req);
  const reports=h.reports(await h.confirm(p),p.preview.programs);
  assert.equal(reports.size,3);
  const calendar=reports.get("report.ics");
  assert(calendar.includes("DTSTART:20261225T011530Z"));
  const reader=fixture(t,{"sample.ics":calendar,"hidden.ics":calendar.replace("END:VEVENT","BEGIN:VALARM\r\nEND:VEVENT")},["markdown"],false);
  const transfer={source:{file:"sample.ics"},programs:["markdown"]};
  await assert.rejects(reader.run("desktopTransfer",{...transfer,write:true}));
  await assert.rejects(reader.run("desktopTransfer",{...transfer,source:{file:"hidden.ics"}}));
  const result=await reader.accept("desktopTransfer",transfer);
  assert.equal(decode(result.files[0]),reports.get("report.md"));
  assert.deepEqual(fs.readdirSync(reader.directory).sort(),["hidden.ics","sample.ics"]);
});
