"use strict";
const fs=require("node:fs"),path=require("node:path"),{randomUUID,createHash,createHmac,timingSafeEqual}=require("node:crypto");
const {directory}=require("./vaultV3.cjs");
const digest=data=>createHash("sha256").update(data).digest("hex");
const identifier=/^[a-z0-9-]{1,80}$/i;
const accepted=Object.freeze(["xlsx","csv","docx","pdf","json"]);
const outputs=[...accepted,"zip","txt","mp4","wav","png","pptx","ris","bib","ics","md","tsv"];
const hex256=/^[0-9a-f]{64}$/;
const limit=8*1024**2;
const fileName=name=>typeof name==="string"&&/^[\p{L}\d _()-][\p{L}\d _().-]{0,100}\.(?:xlsx|csv|docx|pdf|pptx|md|txt|json|js|mjs|ts|py|v|sv|tsv|wav|ris|bib|ics)$/iu.test(name)&&
  !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)|secret|credential|password|私钥|口令|密码/i.test(name);
function ordinaryBytes(file,max){
  const info=fs.lstatSync(file,{bigint:true});
  const same=s=>s.isFile()&&s.nlink===1n&&s.dev===info.dev&&s.ino===info.ino&&s.size===info.size&&s.mtimeNs===info.mtimeNs;
  if(!same(info)||!info.size||info.size>max||path.relative(file,fs.realpathSync.native(file)))throw Error("请使用本机普通文档。");
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    if(!same(fs.fstatSync(fd,{bigint:true})))throw Error("读取期间文档发生变化。");
    const buf=Buffer.alloc(Number(info.size));
    if(fs.readSync(fd,buf,0,buf.length,0)!==buf.length||!same(fs.fstatSync(fd,{bigint:true}))||
      !same(fs.lstatSync(file,{bigint:true})))throw Error("请等文档写入完成。");
    return buf;
  }finally{fs.closeSync(fd)}
}
function folderGrant(config){
  if(!config)return null;
  if(!Array.isArray(config.inputs)||config.inputs.length>24||!config.inputs.every(fileName))throw Error("请明确列出允许读取的文档文件名。");
  const dir=directory(config.directory),names=Object.freeze([...new Set(config.inputs)]),write=config.write===true;
  const stamp=()=>{const s=fs.statSync(directory(dir));return digest([dir,s.dev,s.ino,s.birthtimeMs].join("\n"))};
  const key=stamp();
  function guard(){if(stamp()!==key)throw Error("共享目录已改变，请重新授权。")}
  function read(name){
    if(!names.includes(name))throw Error("该文档未列入本机授权。");
    guard();
    const buf=ordinaryBytes(path.join(dir,name),limit);
    guard();return {name,base64:buf.toString("base64"),hash:digest(buf)};
  }
  function publish(ticket,items,secret){
    guard();
    if(!write||typeof ticket!=="string"||!identifier.test(ticket)||typeof secret!=="string"||!hex256.test(secret))
      throw Error("没有报告写入许可或缺少本轮签发密钥。");
    if(!Array.isArray(items)||!items.length||items.length>outputs.length||new Set(items.map(x=>x?.format)).size!==items.length)
      throw Error("报告清单无效。");
    const folder="DongBean-"+ticket,final=path.join(dir,folder);
    const files=Array.from(items,item=>{
      const {format,base64}=item||{};
      if(!outputs.includes(format)||typeof base64!=="string"||base64.length>Math.ceil(limit/3)*4)throw Error("报告格式无效。");
      const bytes=Buffer.from(base64,"base64");
      if(!bytes.length||bytes.length>limit||bytes.toString("base64")!==base64)throw Error("报告超限或编码无效。");
      return {name:format==="zip"?"bundle.zip":format==="txt"?(item.name==="syntax.txt"?"syntax.txt":"changes.txt"):"report."+format,bytes,hash:digest(bytes)};
    });
    // Directory identity survives the staging rename. The per-round key lives
    // only in the private checkpoint, never in the public receipt.
    function identity(base){
      guard();
      const s=fs.lstatSync(directory(base),{bigint:true});
      return [s.dev,s.ino,s.birthtimeNs].join("/");
    }
    function signed(id,manifest){
      const body={version:1,ticket,folder,files:manifest};
      const mac=createHmac("sha256",Buffer.from(secret,"hex"))
        .update(JSON.stringify(["DongBean/report",key,id,body])).digest("hex");
      return {...body,mac};
    }
    function verifyBatch(base){
      const invalid="已有报告或签发记录已改变，未覆盖。";
      const id=identity(base),expected=new Set(["receipt.json",...files.map(f=>f.name)]);
      function checkList(){
        const entries=fs.opendirSync(base);
        let count=0;
        try{
          for(let e;(e=entries.readSync());)if(++count>expected.size||!expected.has(e.name)||!e.isFile())throw Error(invalid);
          if(count!==expected.size)throw Error(invalid);
        }finally{entries.closeSync()}
      }
      checkList();
      const raw=ordinaryBytes(path.join(base,"receipt.json"),4096);
      let recorded;
      try{recorded=JSON.parse(raw.toString("utf8"))?.files}catch{throw Error(invalid)}
      if(!Array.isArray(recorded)||recorded.length!==files.length)throw Error(invalid);
      // PDF and Office containers can change timestamps or IDs when rendered
      // again. Verify the authenticated first rendering for these formats.
      const manifest=files.map(({name,hash},i)=>{
        const original=recorded[i]?.hash;
        if(typeof original!=="string"||!hex256.test(original)||(/\.(csv|json|txt)$/.test(name)&&original!==hash))throw Error(invalid);
        return {name,hash:original};
      });
      const doc=signed(id,manifest),canonical=Buffer.from(JSON.stringify(doc));
      if(raw.length!==canonical.length||!timingSafeEqual(raw,canonical))throw Error(invalid);
      for(const {name,hash} of manifest){
        if(digest(ordinaryBytes(path.join(base,name),limit))!==hash)throw Error(invalid);
      }
      if(id!==identity(base))throw Error(invalid);
      checkList();
      return doc;
    }
    if(fs.lstatSync(final,{throwIfNoEntry:false}))return verifyBatch(final);
    const stage=path.join(dir,".dongbean-"+randomUUID()+".tmp");
    fs.mkdirSync(stage,{mode:0o700});
    const written=[],stageId=identity(stage);
    function checkStage(){if(stageId!==identity(stage))throw Error("暂存目录已改变，未发布。")}
    function put(name,buf){
      checkStage();
      const file=path.join(stage,name),fd=fs.openSync(file,"wx",0o600);
      try{
        written.push({file,created:fs.fstatSync(fd,{bigint:true})});
        fs.writeFileSync(fd,buf);fs.fsyncSync(fd);
      }finally{fs.closeSync(fd)}
    }
    try{
      const doc=signed(stageId,files.map(({name,hash})=>({name,hash})));
      for(const f of files)put(f.name,f.bytes);
      put("receipt.json",JSON.stringify(doc));
      verifyBatch(stage);
      checkStage();
      if(fs.lstatSync(final,{throwIfNoEntry:false}))throw Error("同名报告已存在。");
      fs.renameSync(stage,final);
    }catch(e){
      try{
        for(const {file,created} of written){
          checkStage();
          const s=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
          if(s?.isFile()&&s.dev===created.dev&&s.ino===created.ino&&s.birthtimeNs===created.birthtimeNs)fs.unlinkSync(file);
        }
        checkStage();fs.rmdirSync(stage);
      }catch{}
      throw e;
    }
    return verifyBatch(final);
  }
  return {key,read,publish,names,write};
}
module.exports={folderGrant,digest,accepted};
