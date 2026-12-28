"use strict";
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const {spawn}=require("node:child_process");

const MAX_BYTES=8*1024*1024;
const PLAIN=new Set("txt md markdown ris bib ics csv tsv json jsonl log srt vtt xml yaml yml py js ts css cpp c h java rs tex html".split(" "));
const OFFICE=new Set(["docx","pptx","xlsx"]);
const aborted=()=>new DOMException("已停止读取文档。","AbortError");
const local=p=>typeof p==="string"&&path.isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&
  (process.platform!=="win32"||/^[a-z]:[/\\][^:]*$/i.test(p));

// The original name is a format hint only. Never use it in a path or child argument.
function unpack(input){
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==2||
      !Object.hasOwn(input,"name")||!Object.hasOwn(input,"base64"))throw Error("请只提交文件名和文件内容。");
  const {name,base64}=input;
  if(typeof name!=="string"||name.length>240||name!==name.trim()||
      /[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/.test(name))throw Error("文件名不能包含路径或控制字符。");
  const ext=path.extname(name).slice(1).toLowerCase();
  if(!PLAIN.has(ext)&&!OFFICE.has(ext)&&ext!=="pdf")throw Error("只支持文本、PDF、DOCX、PPTX 和 XLSX。");
  if(typeof base64!=="string"||!base64.length||base64.length%4||base64.length>4*Math.ceil(MAX_BYTES/3))
    throw Error("请提供标准 Base64 内容，原文件不超过 8 MiB。");
  const bytes=Buffer.from(base64,"base64");
  if(bytes.length>MAX_BYTES||bytes.toString("base64")!==base64)throw Error("文件内容编码或大小无效。");
  if(ext==="pdf"&&!bytes.subarray(0,5).equals(Buffer.from("%PDF-"))||
      OFFICE.has(ext)&&!bytes.subarray(0,4).equals(Buffer.from("PK\x03\x04")))
    throw Error("文档格式与扩展名不符。");
  return {bytes,suffix:PLAIN.has(ext)?"txt":ext};
}

function extract(py,script,dir,file,signal){
  const env={TEMP:dir,TMP:dir,TMPDIR:dir};
  for(const key of ["SystemRoot","WINDIR","SYSTEMDRIVE"])if(process.env[key])env[key]=process.env[key];
  return new Promise((resolve,reject)=>{
    const proc=spawn(py,["-I","-B",script,file],{
      cwd:dir,env,shell:false,windowsHide:true,stdio:["ignore","pipe","ignore"]
    });
    const chunks=[];
    let size=0,failure;
    function stop(error){
      failure??=error;
      if(proc.exitCode===null&&!proc.killed)proc.kill("SIGKILL");
    }
    const cancel=()=>stop(aborted());
    const timer=setTimeout(()=>stop(Error("文档读取超过 30 秒，已停止。")),30000);
    signal?.addEventListener("abort",cancel,{once:true});
    proc.on("error",()=>{failure??=Error("无法启动本机文档读取器。")});
    proc.stdout.on("error",()=>stop(Error("文档读取中断。")));
    proc.stdout.on("data",chunk=>{
      if(failure)return;
      size+=chunk.length;
      if(size>512*1024)stop(Error("文档返回内容过长。"));
      else chunks.push(chunk);
    });
    // Only settle after the child has released its file handles, including cancellation.
    proc.once("close",code=>{
      clearTimeout(timer);
      signal?.removeEventListener("abort",cancel);
      if(failure)return reject(failure);
      let result;
      try{if(code===0)result=JSON.parse(Buffer.concat(chunks).toString("utf8"))}catch{}
      if(typeof result?.error==="string")return reject(Error(result.error.slice(0,200)));
      if(typeof result?.text!=="string"||!result.text.trim()||Array.from(result.text).length>80000)
        return reject(Error("本机读取失败，请检查文档格式。"));
      resolve({text:result.text,truncated:result.truncated===true});
    });
    if(signal?.aborted)cancel();
  });
}

// root and py come from the host. The caller supplies only bounded document bytes.
async function ingest({root,py},input,signal){
  if(signal?.aborted)throw aborted();
  const {bytes,suffix}=unpack(input);
  const tmp=os.tmpdir();
  if(!local(root)||!local(py)||!local(tmp))throw Error("文档读取器需要本机目录。");
  const script=path.join(root,"read_doc.py");
  const regular=async file=>local(await fs.realpath(file))&&(await fs.lstat(file)).isFile();
  let dir;
  try{
    const parent=await fs.realpath(tmp);
    if(!local(parent)||!await regular(script)||!await regular(py))throw Error();
    dir=await fs.mkdtemp(path.join(parent,"dongbean-ingest-"));
  }catch{throw Error("未找到本机文档读取器，或临时目录不可用。")}
  const file=path.join(dir,"input."+suffix);
  try{
    if(signal?.aborted)throw aborted();
    try{await fs.writeFile(file,bytes,{flag:"wx",mode:0o600,signal})}
    catch{throw signal?.aborted?aborted():Error("无法暂存文档。")}
    if(signal?.aborted)throw aborted();
    return await extract(py,script,dir,file,signal);
  }finally{
    try{
      await fs.rm(file,{force:true});
      await fs.rmdir(dir);
    }catch{throw Error("未能清理文档临时目录。")}
  }
}
module.exports={ingest};
