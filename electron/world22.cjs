"use strict";
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const {promisify}=require("node:util");
const derive=promisify(crypto.scrypt);
const signature=Buffer.from("DONGBEAN22-V1\n");
const names={world:"world-22.bin",memory:"memory-22.bin",archive:"companion-v1.bin",shelf:"flows-v1.bin"};
const caps={world:18,memory:1,archive:12,shelf:2};
const keys=Object.keys(names);
const mb=1024*1024;
const actions=new Set(["guideV2","search22","saveMemory","loadMemory","saveWorld","loadWorld","packWorld","unpackWorld","previousWorld","loadLegacy","replaceWorld","listSites"]);

function check(data,key){
  if(data===null)return;
  if(data?.version!==(key==="world"?22:1)||Buffer.byteLength(JSON.stringify(data))>caps[key]*mb)
    throw Error("无法保存 "+key+"，请检查格式或精简数据。上限 "+caps[key]+" MB");
}
async function keyFor(password,salt){
  if(typeof password!=="string"||password.length<10||password.length>256)throw Error("迁移口令需 10 至 256 个字符。");
  return derive(password,salt,32,{N:65536,r:8,p:1,maxmem:100663296});
}
async function seal(data,password){
  const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12);
  const key=await keyFor(password,salt);
  try {
    const c=crypto.createCipheriv("aes-256-gcm",key,iv);
    c.setAAD(signature);
    const payload=Buffer.concat([c.update(JSON.stringify(data),"utf8"),c.final()]);
    return Buffer.concat([signature,salt,iv,c.getAuthTag(),payload]);
  } finally {key.fill(0)}
}
async function unseal(buf,password){
  const i=signature.length;
  if(buf.length<=i+44||buf.length>36*mb||!buf.subarray(0,i).equals(signature))throw Error("不支持的咚豆环境文件。");
  const key=await keyFor(password,buf.subarray(i,i+16));
  try{
    const d=crypto.createDecipheriv("aes-256-gcm",key,buf.subarray(i+16,i+28));
    d.setAAD(signature);d.setAuthTag(buf.subarray(i+28,i+44));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(i+44)),d.final()]).toString("utf8"));
  } catch {throw Error("口令不匹配或文件不完整，未更改原有环境。")}
  finally {key.fill(0)}
}
function atomic(file,bytes){
  const tmp=file+"."+crypto.randomUUID()+".tmp";
  try {fs.writeFileSync(tmp,bytes,{flag:"wx",mode:0o600,flush:true});fs.renameSync(tmp,file)}
  finally {if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
}
function readBounded(file,max){
  const s=fs.lstatSync(file);
  if(!s.isFile()||s.isSymbolicLink()||s.size>max)throw Error("文件不是本机普通文件或大小超过限制。");
  return fs.readFileSync(file);
}
function install({app,safeStorage,dialog,root}){
  const dir=app.getPath("userData");
  const recovery=path.join(dir,"migration-rollback.bin"),marker=path.join(dir,"migration-pending.bin");
  const read=(file,max)=>fs.existsSync(file)?JSON.parse(safeStorage.decryptString(readBounded(file,max))):null;
  const enc=x=>{
    if(!safeStorage.isEncryptionAvailable())throw Error("系统加密服务不可用，未写入数据。");
    return safeStorage.encryptString(JSON.stringify(x));
  };
  function get(key,folder=dir){return read(path.join(folder,names[key]),caps[key]*3*mb)}
  function put(key,value){
    check(value,key);
    const f=path.join(dir,names[key]);
    if(value!==null)atomic(f,enc(value));
    else if(fs.existsSync(f))fs.unlinkSync(f);
    return true;
  }
  function snapshot(legacy=false){
    const origin=legacy?path.join(app.getPath("appData"),"DongBean-M16"):dir;
    const out={format:22,created:Date.now()};
    for(const key of keys)out[key]=legacy&&["world","memory"].includes(key)?null:get(key,origin);
    if(legacy&&!out.shelf&&!out.archive)throw Error("此 Windows 账户下没有 M16 的个人存档。");
    return out;
  }
  function restore(data){
    if(data?.format!==22)throw Error("存档版本不匹配");
    keys.forEach(k=>check(data[k],k));
    keys.forEach(k=>put(k,data[k]));
  }
  // Interrupted multi-file restores roll back before the renderer can read any archive.
  if(fs.existsSync(marker)){restore(read(marker,105*mb));fs.unlinkSync(marker)}
  let index;
  function invalidate(){index?.close();index=undefined}
  async function call(action,payload,win){
    if(action==="guideV2"){
      if(!payload?.world||!payload?.shelf)throw Error("缺少初始环境。");
      const next={world:payload.world,shelf:payload.shelf};
      for(const k of ["world","shelf"])check(next[k],k);
      const before=snapshot();
      atomic(marker,enc(before));
      try{put("world",next.world);put("shelf",next.shelf)}
      catch(e){restore(before);fs.unlinkSync(marker);throw e}
      fs.unlinkSync(marker);invalidate();return true;
    }
    if(action==="search22"){
      if(typeof payload!=="string"||payload.length>500)return [];
      if(!index)index=require("./search22.cjs").indexResources(get("world")?.resources||[]);
      return index.query(payload);
    }
    if(action==="saveWorld"||action==="replaceWorld")invalidate();
    if(action==="loadMemory")return get("memory");
    if(action==="saveMemory")return put("memory",payload);
    if(action==="loadWorld")return get("world");
    if(action==="saveWorld")return put("world",payload);
    if(action==="listSites"){
      const dir=app.isPackaged?path.join(root,"../server/data"):path.join(root,"../../server/data");
      const pool=path.join(dir,"browse-pool.json");
      if(!fs.existsSync(pool))return [];
      return JSON.parse(readBounded(pool,5*mb).toString("utf8")).sites.slice(0,2500)
        .filter(x=>["embedded","batch","catalog"].includes(x.source)&&typeof x.href==="string"&&x.href.startsWith("https://"))
        .map(x=>({name:String(x.title).slice(0,60),url:x.href.slice(0,1024),subject:String(x.blurb||"").slice(0,100)}));
    }
    if(action==="loadLegacy")return snapshot(true);
    if(action==="previousWorld")return read(recovery,105*mb);
    if(action==="replaceWorld"){
      if(!payload?.world||!payload?.shelf||payload.format!==22)throw Error("缺少桌面或工作流。");
      keys.forEach(k=>check(payload[k],k));
      const before=snapshot(),backup=enc(before);
      atomic(recovery,backup);atomic(marker,backup);
      try{restore(payload)}
      catch(e){restore(before);fs.unlinkSync(marker);throw e}
      fs.unlinkSync(marker);
      return true;
    }
    const filters=[{name:"咚豆加密环境",extensions:["dongbean"]}];
    if(action==="packWorld"){
      const result=await dialog.showSaveDialog(win,{title:"保存加密环境",filters,defaultPath:"我的咚豆.dongbean"});
      if(result.canceled||!result.filePath)return false;
      const file=result.filePath;
      if(!path.isAbsolute(file)||file.startsWith("\\\\")||!file.toLowerCase().endsWith(".dongbean"))throw Error("请选择本机 .dongbean 文件。");
      const data=snapshot();
      if(!payload.includeMemory)data.memory=null;
      if(!payload.includeArchive)data.archive=null;
      if(data.archive)delete data.archive.samples;
      atomic(file,await seal(data,payload.password));
      return true;
    }
    if(action==="unpackWorld"){
      const r=await dialog.showOpenDialog(win,{title:"预览加密环境",filters,properties:["openFile","dontAddToRecent"]});
      if(r.canceled)return null;
      const f=r.filePaths[0];
      if(!f||!path.isAbsolute(f)||f.startsWith("\\\\")||!f.toLowerCase().endsWith(".dongbean"))throw Error("请选择本机 .dongbean 文件。");
      return unseal(readBounded(f,36*mb),payload.password);
    }
    throw Error("不允许的环境操作");
  }
  return {accept:action=>actions.has(action),call,clearMemory(){
    put("memory",null);
    if(fs.existsSync(recovery))fs.unlinkSync(recovery);
  }};
}
module.exports={install,seal,unseal};
