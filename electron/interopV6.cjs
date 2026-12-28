"use strict";
// File exchange only. Bytes never become an OS path, shell argument, web
// request, template, invitation, macro or permission to operate another app.
const {digest}=require("./handoffV3.cjs");
const specs={
  bibtex:["bib","BibTeX 文献库"],ris:["ris","Zotero / EndNote RIS"],csl:["json","CSL JSON 文献库"],
  calendar:["ics","iCalendar 日程"],markdown:["md","Markdown 笔记"],table:["tsv","表格软件 TSV"]
};
const interopActions=Object.freeze(Object.keys(specs));
const check=(ok,reason="文档结构或字段不符合受支持格式。")=>{if(!ok)throw Error(reason)};
const limit=256*1024;
const safe=s=>s.isWellFormed()&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u.test(s);
function scalar(value,cap=1024){
  check(["string","number","boolean"].includes(typeof value)&&
    (typeof value!=="number"||Number.isFinite(value)));
  const s=String(value);
  check(s.length<=cap&&safe(s)&&!/[\r\n\t]/u.test(s),"字段过长或包含控制字符。");
  return s.trim();
}
function jsonObject(entry){
  return entry&&typeof entry==="object"&&!Array.isArray(entry)&&
    Object.getPrototypeOf(entry)===Object.prototype&&!Object.keys(entry).some(k=>["__proto__","constructor","prototype"].includes(k));
}
function bytes(item){
  check(item&&Object.keys(item).every(k=>["name","base64","hash"].includes(k)),"只允许文件名与已授权的字节。");
  const {name,base64,hash}=item;
  check(typeof name==="string"&&/^[\p{L}\p{N}_][\p{L}\p{N}_(). -]{0,100}\.(?:txt|json|md|csv|tsv|bib|ris|ics)$/iu.test(name)&&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)\.|secret|password|credential|私钥|口令|密码/i.test(name),"不支持这种材料名称或格式。");
  check(typeof base64==="string"&&base64.length<=4*Math.ceil(limit/3));
  const b=Buffer.from(base64,"base64"),fingerprint=digest(b);
  check(b.length>0&&b.length<=limit&&b.toString("base64")===base64&&
    (hash===undefined||hash===fingerprint),"材料过大、编码无效或已改变。");
  let text;
  try{text=new TextDecoder("utf-8",{fatal:true}).decode(b).replace(/\r\n?/g,"\n")}
  catch{throw Error("请使用 UTF-8 文件。")}
  check(safe(text)&&text.trim(),"无有效内容或包含控制字符。");
  return {text,ext:name.split(".").at(-1).toLowerCase(),info:Object.freeze({name,bytes:b.length,hash:fingerprint})};
}
function describeOne(action){
  const [format,application]=specs[action];
  return {action,application,output:"report."+format,available:true,
    fingerprint:digest("DongBean/interop/1/"+action)};
}
function createInterop(grants=[]){
  check(Array.isArray(grants)&&grants.length<=interopActions.length&&new Set(grants).size===grants.length&&
    Array.from(grants).every(k=>typeof k==="string"&&Object.hasOwn(specs,k)),"请授权明确的交换格式。");
  const enabled=[...grants],pending=new WeakMap();
  const describe=action=>enabled.filter(k=>action===undefined||k===action).map(describeOne);
  function plan(action,inputs){
    check(enabled.includes(action),"本次没有授权该文档动作。");
    check(Array.isArray(inputs)&&inputs.length>=1&&inputs.length<=12,"请选择一至十二份小型材料。");
    const sources=Array.from(inputs,bytes);
    check(sources.reduce((n,r)=>n+r.info.bytes,0)<=limit,"合并输入最多 256 KiB。");
    const result=convert(action,sources);
    const body=Buffer.from(result.body,"utf8");
    check(body.length>0&&body.length<=1024*1024,"转换结果不能超过 1 MiB。");
    const plan=Object.freeze({...describeOne(action),inputs:Object.freeze(sources.map(s=>s.info)),
      summary:result.summary,bytes:body.length,hash:digest(body),until:Date.now()+600000,
      notice:"只生成本机交换文件，未导入其他软件，不联网。"+result.notice});
    pending.set(plan,body);
    return plan;
  }
  async function run(plan,signal=new AbortController().signal){
    const body=pending.get(plan);
    pending.delete(plan);
    check(body&&plan.until>Date.now(),"提议无效、已使用或已过期。");
    signal.throwIfAborted();
    return {name:plan.output,format:specs[plan.action][0],base64:body.toString("base64"),text:plan.summary};
  }
  return {describe,plan,run};
}
module.exports={createInterop,interopActions};


// Small, bounded CSV/TSV reader. Quoted cells may contain delimiters, not
// embedded newlines, since the deliverable is unambiguous plain-text TSV.
function delimited(raw,ext){
  const lines=raw.replace(/\n+$/,"").split("\n");
  check(lines.length<=512,"每份表格最多 512 行。");
  const delimiter=ext==="tsv"||ext!=="csv"&&lines[0].includes("\t")?"\t":",";
  const table=lines.map(line=>{
    const row=[];
    for(let i=0;i<=line.length;){
      let value="";
      if(line[i]==='"'){
        i++;
        for(;;){
          check(i<line.length,"请检查引号是否闭合，单元格不可跨行。");
          if(line[i]==='"'){
            if(line[i+1]!=='"'){i++;break}
            i++;
          }
          value+=line[i++];
        }
      }else{
        const start=i;
        while(i<line.length&&line[i]!==delimiter)i++;
        value=line.slice(start,i);
        check(!value.includes('"'),"请将带引号的字段按 CSV 规则转义。");
      }
      check((i===line.length||line[i]===delimiter)&&row.length<48,"请使用不超过 48 列的规范表格。");
      row.push(scalar(value,4096));
      i++;
    }
    return row;
  });
  check(table.every(row=>row.length===table[0].length),"每行列数必须相同。");
  return table;
}
function objectRows(rows,header=false){
  check(rows.length>0&&rows.length<=512&&rows.every(jsonObject));
  const keys=Object.keys(rows[0]);
  check(keys.length>0&&keys.length<=48&&rows.every(r=>Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k))),
    "所有对象须有相同的列名。");
  const table=rows.map(row=>keys.map(k=>scalar(row[k],4096)));
  if(header)table.unshift(keys.map(k=>scalar(k,120)));
  return table;
}
function toObjects(rows){
  const headings=rows[0];
  check(rows.length>1&&headings.every(h=>h&&h.length<=120)&&new Set(headings).size===headings.length,"请为表格添加唯一列名。");
  return rows.slice(1).map(row=>Object.fromEntries(headings.map((h,i)=>[h,row[i]])));
}
function jsonRows(raw){
  let rows;
  try{rows=JSON.parse(raw)}catch{throw Error("无效的 JSON 材料。")}
  if(!Array.isArray(rows))rows=[rows];
  check(rows.length>0&&rows.length<=512);
  if(rows.every(jsonObject))return {kind:"objects",rows};
  if(rows.every(v=>typeof v==="number"||typeof v==="string"))rows=[rows];
  check(rows.every(r=>Array.isArray(r)&&r.length>0&&r.length<=48&&r.length===rows[0].length),"JSON 表格需要等宽的二维数组。");
  return {kind:"rows",rows:rows.map(r=>r.map(v=>scalar(v,4096)))};
}
function toTsv(rows){
  let escaped=0;
  const body=rows.map(row=>row.map(cell=>{
    // Reject cell boundaries before examining spreadsheet formula prefixes.
    cell=scalar(cell,4096);
    const norm=cell.normalize("NFKC").trimStart();
    if(/^[=+\-@]/.test(norm)&&!/^[-+]?\d{1,15}(?:\.\d{1,15})?%?$/.test(cell)){
      escaped++;
      cell="'"+cell;
    }
    return cell.includes('"')?'"'+cell.replaceAll('"','""')+'"':cell;
  }).join("\t")).join("\r\n")+"\r\n";
  return {body,summary:"已整理 "+rows.length+" 行、"+rows[0].length+" 列，"+escaped+" 个公式前缀已按文本转义。",
    notice:"导入表格时请选择 UTF-8、制表符和纯文本列类型，避免自动修改编号。"};
}
function escapeMarkdown(value){
  // Escape authored syntax even in HTML-aware Markdown viewers, including
  // images, YAML headers, autolinks, HTML entities, tables and backticks.
  return String(value).replace(/[\\\x60~*_\[\]{}()#!|>.:+=\-@$^]/g,"\\$&")
    .replace(/&/g,"&amp;").replace(/</g,"&lt;");
}
function note(lines,summary){
  return {body:lines.join("\n")+"\n",summary,notice:"内容为转义后的文本，不包含活动链接、附件或脚本。"};
}
function tableNote(rows){
  const titles=Array.from({length:rows[0].length},(_,i)=>"列 "+(i+1));
  const fmt=cells=>"| "+cells.join(" | ")+" |";
  return note(["# 数据记录","",fmt(titles),fmt(titles.map(()=>"---")),...rows.map(r=>fmt(r.map(escapeMarkdown)))],
    "表格笔记，共 "+rows.length+" 行。");
}


// A data-only subset for exchanging bibliographic metadata. No TeX macros,
// reference manager file attachments, HTML, URL fields or field interpolation.
const bookTypes={
  "article-journal":["article","JOUR"],"paper-conference":["inproceedings","CONF"],
  book:["book","BOOK"],chapter:["incollection","CHAP"],report:["techreport","RPRT"],
  thesis:["phdthesis","THES"]
};
function bookType(type){
  if(!type)return "article-journal";
  const lookup={journalArticle:"article-journal",conferencePaper:"paper-conference",bookSection:"chapter",journal:"article-journal",
    "journal-article":"article-journal","proceedings-article":"paper-conference",CPAPER:"paper-conference",mastersthesis:"thesis"};
  if(Object.hasOwn(lookup,type))return lookup[type];
  const match=Object.keys(bookTypes).find(k=>k===type||bookTypes[k].includes(type));
  check(match,"只接受期刊、会议论文、书籍、章节、报告和学位论文。");
  return match;
}
function parseBib(raw){
  let p=0;
  const out=[];
  const ws=()=>{while(p<raw.length&&/\s/.test(raw[p]))p++};
  function take(re){
    ws();
    re.lastIndex=p;
    const match=re.exec(raw);
    check(match,"BibTeX 字段格式无效。");
    p=re.lastIndex;
    return match[0];
  }
  function value(){
    ws();
    const quote=raw[p]==='"',brace=raw[p]==="{";
    if(!quote&&!brace)return take(/[0-9]+/y);
    p++;
    let nesting=0,text="";
    for(;p<raw.length;){
      const c=raw[p++];
      if(c==="\\"){
        check(p<raw.length&&"&%$#_".includes(raw[p]),"文献交换不解释 TeX 指令。");
        text+=raw[p++];continue;
      }
      if(c==="{"){check(++nesting<=8);continue}
      if(c==="}"&&nesting){nesting--;continue}
      if(!nesting&&c===(quote?'"':"}"))return text.replace(/\s+/g," ");
      text+=c;
    }
    throw Error("BibTeX 字段未闭合。");
  }
  ws();
  while(p<raw.length){
    check(out.length<100);
    const type=bookType(take(/@[A-Za-z-]+/y).slice(1).toLowerCase());
    take(/\{/y);
    const row={type,id:take(/[a-zA-Z0-9_:.+\-]+/y)};
    take(/,/y);
    ws();
    for(let n=0;raw[p]!=="}";n++){
      check(n<80);
      const key=take(/[a-zA-Z0-9_-]+/y).toLowerCase();
      check(!Object.hasOwn(row,key)&&!["__proto__","prototype","constructor"].includes(key));
      take(/=/y);row[key]=value();ws();
      if(raw[p]===","){p++;ws()}
      else check(raw[p]==="}");
    }
    p++;ws();out.push(row);
  }
  return out;
}
function parseRIS(raw){
  const result=[];
  let item;
  const tags={TI:"title",T1:"title",CT:"title",JO:"journal",JF:"journal",T2:"journal",BT:"booktitle",
    PY:"year",Y1:"year",DA:"year",DO:"doi",VL:"volume",IS:"issue",SP:"pages",EP:"lastPage",ID:"id",PB:"publisher"};
  for(const line of raw.split("\n")){
    if(!line.trim())continue;
    const pair=/^([A-Z0-9]{2})  -(?: (.*))?$/.exec(line);
    if(!pair&&/^\s/.test(line))continue;
    check(pair,"请使用带 TY 和 ER 的 RIS 条目。");
    const tag=pair[1],v=pair[2]||"";
    if(tag==="TY"){
      check(!item&&result.length<100);
      item={type:bookType(v),author:[]};
    }else{
      check(item);
      if(tag==="ER"){
        if(item.lastPage&&item.pages)item.pages+="-"+item.lastPage;
        result.push(item);item=null;
      }else if(tag==="AU"||tag==="A1")item.author.push(v);
      else if(Object.hasOwn(tags,tag)&&!item[tags[tag]])item[tags[tag]]=v;
    }
  }
  check(!item&&result.length>0,"RIS 记录不完整。");
  return result;
}
function bibliographic(raw,cap){
  const v=scalar(raw??"",cap);
  check(!/[{}\\<>]|(?:javascript|data|file|zotero|obsidian):|https?:\/\//i.test(v),"文献字段仅允许普通元数据，不接受命令、HTML 和活动链接。");
  return v;
}
function creators(raw){
  const list=Array.isArray(raw)?raw:jsonObject(raw)?[raw]:raw?scalar(raw,4000).split(/ +and +|[;；]/i):[];
  check(list.length<=64,"每条文献最多 64 位作者。");
  return list.filter(e=>!e?.creatorType||e.creatorType==="author").map(a=>{
    if(jsonObject(a)){
      const literal=bibliographic(a.literal??a.name,180);
      if(literal)return {literal};
      const family=bibliographic(a.family??a.lastName,150);
      const given=bibliographic(a.given??a.firstName,150);
      check(family);
      return {family,...(given?{given}:{})};
    }
    const s=bibliographic(a,180);
    check(s);
    const comma=s.indexOf(",");
    if(comma>0)return {family:s.slice(0,comma).trim(),given:s.slice(comma+1).trim()};
    const space=s.lastIndexOf(" ");
    return space>0?{given:s.slice(0,space).trim(),family:s.slice(space+1)}:{literal:s};
  });
}
function citation(raw){
  check(jsonObject(raw));
  const type=bookType(raw.type??raw.itemType);
  const title=bibliographic(Array.isArray(raw.title)?raw.title[0]:raw.title??raw.标题,768);
  check(title,"文献缺少标题。");
  const author=creators(raw.author??raw.creators??raw.authors??raw.作者);
  let year=scalar(raw.year??raw.年份??raw.issued?.["date-parts"]?.[0]?.[0]??raw.date??"",50);
  if(year==="未提供")year="";
  if(year)check(/^[1-9]\d{3}(?:[-/].*)?$/.test(year),"年份需为四位数字。");
  const doi=scalar(raw.DOI??raw.doi??"",190).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,"");
  check(!doi||/^10\.\d{4,9}\/[-._;()/:a-z0-9]{1,160}$/i.test(doi)&&!doi.includes("//"),"DOI 格式不受支持。");
  const source=raw["container-title"]??raw.journal??raw.期刊??raw.booktitle??raw.publicationTitle??raw.proceedingsTitle;
  const fields={"container-title":Array.isArray(source)?source[0]:source,volume:raw.volume,issue:raw.issue??raw.number,
    page:raw.page??raw.pages,publisher:raw.publisher};
  const record={type,title};
  if(author.length)record.author=author;
  if(year)record.issued={"date-parts":[[Number(year.slice(0,4))]]};
  if(doi)record.DOI=doi;
  for(const [k,v] of Object.entries(fields))if(v!==undefined&&v!==null&&v!=="")record[k]=bibliographic(v,240);
  const id=scalar(raw.id??raw["citation-key"]??raw.citationKey??"",200);
  record.id=/^[a-z0-9][a-z0-9_:.+-]{0,95}$/i.test(id)?id:"db"+digest(JSON.stringify(record)).slice(0,18);
  return record;
}
const authorName=a=>a.literal||a.family+(a.given?", "+a.given:"");
const authors=r=>(r.author??[]).map(authorName);
const date=r=>r.issued?.["date-parts"][0][0]??"";
function ris(r){
  const fields=[["TY",bookTypes[r.type][1]],["ID",r.id],["TI",r.title],...authors(r).map(a=>["AU",a]),
    ["PY",date(r)],["JO",r["container-title"]],["DO",r.DOI],["VL",r.volume],["IS",r.issue],["SP",r.page],["PB",r.publisher]];
  return fields.filter(([,v])=>v).map(([k,v])=>k+"  - "+v+"\r\n").join("")+"ER  - \r\n";
}
function bib(r){
  const fields={title:r.title,author:authors(r).join(" and "),year:date(r),doi:r.DOI,
    [r.type==="article-journal"?"journal":"booktitle"]:r["container-title"],volume:r.volume,number:r.issue,pages:r.page,publisher:r.publisher};
  const body=Object.entries(fields).filter(([,v])=>v).map(([key,v])=>{
    const text=String(v).replace(/[&%$#_]/g,c=>"\\"+c);
    check(!/[\^~]/.test(text),"不接受未转义的 TeX 特殊字符。");
    return "  "+key+" = {"+text+"}";
  });
  return "@"+bookTypes[r.type][0]+"{"+r.id+",\n"+body.join(",\n")+"\n}\n";
}
function renderBooks(rows,action){
  check(rows.length<=100,"每次最多处理一百条文献。");
  const list=rows.map(citation);
  check(list.length>0&&new Set(list.map(r=>r.id)).size===list.length,"文献标识重复或没有有效记录。");
  const summary="已整理 "+list.length+" 条文献。";
  if(action==="table")return toTsv([["标题","作者","年份","期刊或会议","DOI"],...list.map(r=>[
    r.title,authors(r).join("; "),String(date(r)),r["container-title"]??"",r.DOI??""])]);
  if(action==="markdown")return note(["# 文献清单","",...list.flatMap((r,i)=>[
    "## "+(i+1)+". "+escapeMarkdown(r.title),"",
    ...[authors(r).join("; "),r["container-title"],date(r),r.DOI].filter(Boolean).map(s=>"- "+escapeMarkdown(s)),""
  ])],summary);
  check(["bibtex","csl","ris"].includes(action),"文献不支持该输出格式。");
  const body=action==="csl"?JSON.stringify(list,null,2)+"\n":list.map(action==="ris"?ris:bib).join(action==="ris"?"\r\n":"\n");
  return {body,summary,notice:"仅保留类型、标识、标题、作者、年份、来源、卷期页、出版者与 DOI。忽略摘要、附件和其余字段。"};
}


// A calendar file is a list of events, never a scheduling transaction.
// Do not accept invitations, URLs, reminders, attachments or recurrence.
function dateValue(s){
  s=scalar(s,32);
  const m=/^([1-9]\d{3})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?(Z|[+-]\d\d:\d\d))?$/.exec(s);
  check(m,"请给出 YYYY-MM-DD，或带 Z 或明确时区偏移的 ISO 时间。");
  const day=Date.parse(s.slice(0,10)+"T00:00:00Z");
  check(Number.isFinite(day)&&new Date(day).toISOString().slice(0,10)===s.slice(0,10),"日历日期不存在。");
  if(!m[4])return {at:day,allDay:true};
  const offset=m[7],time=Date.parse(s);
  check(+m[4]<24&&+m[5]<60&&+(m[6]??0)<60&&
    (offset==="Z"||(+offset.slice(1,3)*60 + +offset.slice(4)<=840&&+offset.slice(4)<60))&&Number.isFinite(time)&&
    new Date(time).getUTCFullYear()>=1000&&new Date(time).getUTCFullYear()<=9999,"请检查日历时间和时区。");
  return {at:time,allDay:false};
}
const displayTime=({allDay,at})=>new Date(at).toISOString().replace(/\.\d{3}Z$/,"Z").slice(0,allDay?10:20);
function event(raw){
  check(jsonObject(raw)&&Object.keys(raw).every(k=>["title","summary","start","end","description","location","标题","开始","结束","说明","地点"].includes(k)),
    "日历只接受标题、开始、结束、说明和地点。");
  const title=scalar(raw.title??raw.summary??raw.标题,180);
  check(title,"日历事项必须有标题。");
  const start=dateValue(raw.start??raw.开始),end=dateValue(raw.end??raw.结束);
  check(start.allDay===end.allDay&&start.at<end.at,"日程起止类型须相同，且结束晚于开始。");
  const location=scalar(raw.location??raw.地点??"",240);
  const description=scalar(raw.description??raw.说明??"",2000);
  check(!/\b(?:[a-z]{2,12}:\/\/|file:|data:|javascript:|mailto:)|[<>]|\\\\/i.test([title,location,description].join(" ")),
    "请提供纯文字日程，不含 HTML、网址和外部地址。");
  return {title,start,end,location,description};
}
const escapeICS=value=>value.replace(/[\\,;]/g,c=>"\\"+c);
function fold(line){
  let result="",n=0;
  for(const cp of line){
    const bytes=Buffer.byteLength(cp);
    if(n+bytes>75){result+="\r\n ";n=1}
    result+=cp;n+=bytes;
  }
  return result;
}
const compactTime=t=>displayTime(t).replace(/[-:]/g,"");
function renderEvents(rows,action){
  check(rows.length>0&&rows.length<=100,"每次最多处理一百项日程。");
  const items=rows.map(event),uids=items.map(v=>digest(JSON.stringify(v))+"@dongbean.invalid");
  check(new Set(uids).size===uids.length,"请移除重复日程。");
  const summary="已整理 "+items.length+" 项日程。";
  if(action==="table")return toTsv([["标题","开始","结束","说明","地点"],
    ...items.map(v=>[v.title,displayTime(v.start),displayTime(v.end),v.description,v.location])]);
  if(action==="markdown")return note(["# 日程","",...items.map(v=>"- "+escapeMarkdown([
    displayTime(v.start),displayTime(v.end),v.title,v.location,v.description].filter(Boolean).join(" · ")))],summary);
  check(action==="calendar","日程不支持该输出格式。");
  const stamp=compactTime({at:Date.now(),allDay:false});
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//DongBean//Events 1.0//ZH"];
  for(const [i,item] of items.entries()){
    const date=item.start.allDay?";VALUE=DATE:":":";
    lines.push("BEGIN:VEVENT","UID:"+uids[i],"DTSTAMP:"+stamp,"DTSTART"+date+compactTime(item.start),
      "DTEND"+date+compactTime(item.end),"SUMMARY:"+escapeICS(item.title));
    if(item.description)lines.push("DESCRIPTION:"+escapeICS(item.description));
    if(item.location)lines.push("LOCATION:"+escapeICS(item.location));
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return {body:lines.map(fold).join("\r\n")+"\r\n",summary,notice:"定时日程换算为 UTC，全天结束日期不含当天。没有收件人、邀请或提醒。"};
}
function parseICS(raw){
  const lines=raw.trim().replace(/\n[ \t]/g,"").split("\n");
  check(lines.shift()==="BEGIN:VCALENDAR"&&lines.pop()==="END:VCALENDAR","日历不完整。");
  const items=[];
  let row,version=false;
  const keys={"DTSTART":"start","DTEND":"end","DTSTART;VALUE=DATE":"start","DTEND;VALUE=DATE":"end",
    SUMMARY:"title",LOCATION:"location",DESCRIPTION:"description"};
  for(const line of lines){
    if(line==="BEGIN:VEVENT"){
      check(!row&&items.length<100);row={};continue;
    }
    if(line==="END:VEVENT"){
      check(row);items.push(row);row=null;continue;
    }
    const sep=line.indexOf(":");
    check(sep>0);
    const key=line.slice(0,sep),value=line.slice(sep+1);
    if(!row){
      if(key==="VERSION"&&value==="2.0"&&!version){version=true;continue}
      check(["PRODID","CALSCALE"].includes(key),"拒绝日历邀请和非事件内容。");
      continue;
    }
    if(["UID","DTSTAMP","CREATED","LAST-MODIFIED"].includes(key))continue;
    check(Object.hasOwn(keys,key)&&!Object.hasOwn(row,keys[key]),"不支持重复、提醒、外部链接、与会人和自定义日历属性。");
    if(key.startsWith("DT")){
      const date=key.endsWith("=DATE");
      check(date?/^\d{8}$/.test(value):/^\d{8}T\d{6}Z$/.test(value),"日历仅接受纯日期或 UTC 时间。");
      row[keys[key]]=value.replace(/^(\d{4})(\d\d)(\d\d)/,"$1-$2-$3").replace(/T(\d\d)(\d\d)(\d\d)Z/,"T$1:$2:$3Z");
    }else{
      check(!/\\(?:[^\\,;]|$)/.test(value),"仅支持单行日程文字。");
      row[keys[key]]=value.replace(/\\([\\,;])/g,"$1");
    }
  }
  check(version&&!row);
  return items;
}


function records({ext,text},action){
  const raw=text.trim();
  const doc=ext==="txt"||ext==="md";
  if(ext==="ics"||doc&&raw.startsWith("BEGIN:VCALENDAR"))return {kind:"calendar",rows:parseICS(raw)};
  if(ext==="bib"||doc&&/^@[a-zA-Z-]+\s*\{/.test(raw))return {kind:"book",rows:parseBib(raw)};
  if(ext==="ris"||doc&&raw.startsWith("TY  -"))return {kind:"book",rows:parseRIS(raw)};
  // Bridge public metadata already normalized by papersV3. No online lookup.
  if(doc&&raw.startsWith("标题  ")){
    const lines=raw.split("\n"),entry={};
    for(const line of lines){
      const m=/^(标题|年份|DOI|来源|摘要)  (.*)$/.exec(line);check(m&&!Object.hasOwn(entry,m[1]));
      entry[m[1]]=m[2];
    }
    check(entry.来源==="Crossref 公开元数据");
    return {kind:"book",rows:[entry]};
  }
  if(ext==="json"||doc&&/^(?:\{|\[\s*[\d{["\]-])/.test(raw)){
    const data=jsonRows(raw);
    if(data.kind==="objects"){
      const first=data.rows[0];
      const heading="title" in first||"标题" in first;
      if((heading||"summary" in first)&&("start" in first||"开始" in first))return {kind:"calendar",rows:data.rows};
      const metadata=["type","itemType","author","authors","作者","creators","year","年份","date","issued","doi","DOI","journal","期刊","container-title"];
      if(heading&&(["bibtex","ris","csl"].includes(action)||metadata.some(k=>Object.hasOwn(first,k))))return {kind:"book",rows:data.rows};
      return {kind:"rows",rows:objectRows(data.rows,true)};
    }
    return data;
  }
  if(doc&&action==="markdown"&&(ext==="md"||!/[\t,]/.test(raw)||!/[\t]/.test(raw)&&raw.split("\n").some(line=>!line.includes(","))))return {kind:"note",rows:raw.split("\n")};
  const rows=delimited(text,ext);
  if(["csl","ris","bibtex"].includes(action))return {kind:"book",rows:toObjects(rows)};
  if(action==="calendar")return {kind:"calendar",rows:toObjects(rows)};
  return {kind:"rows",rows};
}
function convert(action,sources){
  const decoded=sources.map(s=>records(s,action));
  const kind=decoded[0].kind;
  check(decoded.every(s=>s.kind===kind),"一次只能组合相同类别的文献、日程、表格或笔记。");
  const all=decoded.flatMap(s=>s.rows);
  if(kind==="book")return renderBooks(all,action);
  if(kind==="calendar")return renderEvents(all,action);
  if(kind==="note")return note(["# 笔记","",...all.map(line=>line.trim()?"> "+escapeMarkdown(line.trim()):">")],
    "已整理 "+sources.length+" 份纯文字笔记。");
  check(all.length<=512&&all.every(row=>row.length===all[0].length),"表格列数不同或总行数超过 512 行。");
  if(action==="table")return toTsv(all);
  check(action==="markdown","请提供带列名的表格、JSON 元数据或文献资料。");
  return tableNote(all);
}
