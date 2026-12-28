"use strict";
// Host-only configuration. Constructing a transport never contacts its peer.
const fs=require("node:fs"),path=require("node:path");
const {createHash,randomUUID}=require("node:crypto");
const {seal,unseal}=require("./world22.cjs");
const {directory}=require("./vaultV3.cjs");
const maxBytes=36*1024**2,maxData=35*1024**2;
const format="DongBean/snapshot/4";
const digest=(...parts)=>{
  const h=createHash("sha256");
  for(const part of parts)h.update(part);
  return h.digest("hex");
};
const fault=(code,message)=>Object.assign(Error(message),{code});
const conflict=()=>fault("SYNC_CONFLICT","同步版本已改变或有其他写入，请重新读取并比较。");
const damaged=()=>fault("SYNC_DATA","同步口令不匹配、文件损坏或格式不受支持。");
const setup=()=>fault("SYNC_CONFIG","请配置一个本机专用目录或固定的 HTTPS WebDAV 文件地址。");
const ioError=()=>fault("SYNC_IO","同步文件不可用，请检查目录、文件类型和访问权限。");
const network=()=>fault("SYNC_NETWORK","同步请求未得到有效确认，请重新读取远端版本。");
const invalidTag=()=>fault("SYNC_ETAG","WebDAV 缺少有效的强 ETag，无法安全更新。");
function check(signal){
  if(signal?.aborted)throw Object.assign(fault("ABORT_ERR","已停止同步。若已发送写入，请重新读取远端版本。"),{name:"AbortError"});
}
const version=remote=>remote?digest(remote.etag||"","\n",remote.bytes):"";

function local(base){
  const dir=directory(base);
  const file=path.join(dir,"dongbean-sync-v4.bin");
  const lock=path.join(dir,".dongbean-sync-v4.lock");
  const stamp=()=>{
    const s=fs.lstatSync(directory(dir),{bigint:true});
    const location=process.platform==="win32"?dir.toLowerCase():dir;
    return digest([format,location,s.dev,s.ino,s.birthtimeNs].join("\n"));
  };
  const key=stamp();
  function guard(){if(stamp()!==key)throw ioError()}
  const info=name=>fs.lstatSync(name,{bigint:true,throwIfNoEntry:false});
  const same=(a,b)=>a&&b?.isFile()&&a.dev===b.dev&&a.ino===b.ino&&a.birthtimeNs===b.birthtimeNs;
  function get(name=file){
    guard();
    const original=info(name);
    if(!original)return null;
    if(!original.isFile()||original.nlink!==1n||!original.size||original.size>maxBytes||
      path.relative(name,fs.realpathSync.native(name)))throw ioError();
    const stable=s=>same(original,s)&&s.nlink===1n&&s.size===original.size&&s.mtimeNs===original.mtimeNs;
    const fd=fs.openSync(name,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{
      if(!stable(fs.fstatSync(fd,{bigint:true})))throw conflict();
      const bytes=Buffer.alloc(Number(original.size));
      if(fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length||
        !stable(fs.fstatSync(fd,{bigint:true}))||!stable(info(name)))throw conflict();
      guard();
      return {bytes};
    }finally{fs.closeSync(fd)}
  }
  function create(name,body){
    guard();
    const fd=fs.openSync(name,"wx",0o600);
    const created=fs.fstatSync(fd,{bigint:true});
    const verify=()=>{
      guard();
      const s=info(name);
      if(!same(created,s)||s.nlink!==1n)throw ioError();
    };
    const clean=()=>{verify();fs.unlinkSync(name)};
    try{
      try{if(body){fs.writeFileSync(fd,body);fs.fsyncSync(fd)}}finally{fs.closeSync(fd)}
      return {verify,clean};
    }catch(e){clean();throw e}
  }
  // Only cooperating writers on the same filesystem share this critical
  // section. Separate replicas of a cloud folder still require reconciliation.
  // Never break an abandoned lock based on wall clock time.
  function put(bytes,current,signal){
    const tmp=path.join(dir,".dongbean-"+randomUUID()+".tmp");
    const stage=create(tmp,bytes);
    let moved=false;
    try{
      const exclusive=create(lock);
      try{
        if(version(get())!==version(current))throw conflict();
        stage.verify();
        if(!bytes.equals(get(tmp)?.bytes))throw ioError();
        exclusive.verify();
        check(signal);
        fs.renameSync(tmp,file);
        moved=true;
      }finally{exclusive.clean()}
      return {bytes};
    }finally{if(!moved)stage.clean()}
  }
  return {key,get:()=>get(),put};
}

function webdav(url,bearer){
  if(typeof url!=="string"||url.length>2048||!/^https?:\/\/[^/@]+\/.+/.test(url)||/[\s\\?#\0-\x1f\x7f]/.test(url))throw setup();
  let endpoint;
  try{endpoint=new URL(url)}catch{throw setup()}
  const secure=endpoint.protocol==="https:";
  if(!secure&&!/^http:\/\/127\.0\.0\.1(?::\d+)?\//.test(url))throw setup();
  if(!endpoint.hostname||endpoint.username||endpoint.password||endpoint.pathname.endsWith("/"))throw setup();
  if(bearer!==undefined&&(typeof bearer!=="string"||!/^[-a-zA-Z0-9._~+/]{1,4096}={0,2}$/.test(bearer)))throw setup();
  const key=digest(format,"\n",endpoint.href);
  const client=secure?require("node:https"):require("node:http");
  // No redirects, shell, cookies, proxy inheritance or user-supplied headers.
  function request(method,body,current,signal){
    check(signal);
    const writing=method==="PUT";
    const headers={"Accept-Encoding":"identity","Cache-Control":"no-store","Connection":"close"};
    if(bearer)headers.Authorization="Bearer "+bearer;
    if(writing){
      headers["Content-Type"]="application/octet-stream";
      headers["Content-Length"]=body.length;
      if(current)headers["If-Match"]=current.etag;
      else headers["If-None-Match"]="*";
    }
    return new Promise((resolve,reject)=>{
      let req,finished=false;
      const timeout=setTimeout(()=>finish(network()),60000);
      function finish(error,value){
        if(finished)return;
        finished=true;
        clearTimeout(timeout);
        signal?.removeEventListener("abort",abort);
        req?.destroy();
        if(error)reject(error);else resolve(value);
      }
      function abort(){try{check(signal)}catch(e){finish(e)}}
      try{
        req=client.request(endpoint,{method,headers,agent:false,maxHeaderSize:16384,
          ...(secure?{rejectUnauthorized:true,minVersion:"TLSv1.2"}:{})},res=>{
          res.on("error",()=>finish(network()));
          res.on("aborted",()=>finish(network()));
          const status=res.statusCode;
          if(!writing&&status===404)return finish(null,null);
          if([409,412,423].includes(status))return finish(conflict());
          if(status===401||status===403)return finish(fault("SYNC_AUTH","WebDAV 未授权本次操作。"));
          if(writing?![200,201,204].includes(status):status!==200)return finish(network());
          const tag=res.headers.etag;
          if((!writing||tag!==undefined)&&
            (res.headersDistinct.etag?.length!==1||!/^"[\x21\x23-\x7e]{1,512}"$/.test(tag)))return finish(invalidTag());
          if(writing){
            if(current&&current.etag===tag)return finish(invalidTag());
            return finish(null,tag);
          }
          if(res.headers["content-range"]||Number(res.headers["content-length"])>maxBytes||
            (res.headers["content-encoding"]||"identity")!=="identity")return finish(damaged());
          const chunks=[];
          let length=0;
          res.on("data",chunk=>{
            if(finished)return;
            length+=chunk.length;
            if(length>maxBytes)return finish(damaged());
            chunks.push(chunk);
          });
          res.on("end",()=>{
            if(!finished&&length&&res.complete)finish(null,{bytes:Buffer.concat(chunks,length),etag:tag});
            else finish(network());
          });
        });
        req.on("error",()=>finish(network()));
        signal?.addEventListener("abort",abort,{once:true});
        req.end(body);
      }catch{finish(network())}
    });
  }
  const get=signal=>request("GET",undefined,null,signal);
  async function put(bytes,current,signal){
    const etag=await request("PUT",bytes,current,signal);
    // Some DAV servers omit ETag on PUT. Require a strong tag on read-back
    // and confirm the exact encrypted representation before reporting success.
    const saved=await get(signal);
    if(!saved||!bytes.equals(saved.bytes)||(etag&&saved.etag!==etag))throw conflict();
    if(current&&current.etag===saved.etag)throw invalidTag();
    return saved;
  }
  return {key,get,put};
}

function createTransport(config){
  if(!config||typeof config!=="object"||Array.isArray(config))throw setup();
  const {directory:base,url,bearer,password}=config;
  if(typeof password!=="string"||password.length<12||password.length>256)throw fault("SYNC_CONFIG","同步口令需 12 至 256 个字符。");
  const fields=base===undefined?["url","password","bearer"]:["directory","password"];
  if(Object.keys(config).some(k=>!fields.includes(k)))throw setup();
  let peer;
  try{peer=base===undefined?webdav(url,bearer):local(base)}catch{throw setup()}
  const object=data=>data&&typeof data==="object"&&!Array.isArray(data);
  async function decode(remote,signal){
    check(signal);
    if(!remote)return null;
    let payload;
    try{payload=await unseal(remote.bytes,password)}catch{check(signal);throw damaged()}
    check(signal);
    if(payload?.format!==format||!object(payload.data))throw damaged();
    return payload.data;
  }
  function failure(e,signal){
    check(signal);
    if(e?.code==="EEXIST")throw conflict();
    if(e?.code?.startsWith("SYNC_"))throw e;
    throw ioError();
  }
  async function read(signal){
    check(signal);
    try{
      const remote=await peer.get(signal);
      return {data:await decode(remote,signal),version:version(remote)};
    }catch(e){failure(e,signal)}
  }
  async function write(data,expected,signal){
    check(signal);
    if(typeof expected!=="string"||(expected!==""&&!/^[a-f0-9]{64}$/.test(expected)))throw conflict();
    let snapshot;
    try{
      const text=JSON.stringify(data);
      if(!object(data)||Buffer.byteLength(text)>maxData)throw damaged();
      snapshot=JSON.parse(text);
      if(!object(snapshot))throw damaged();
    }catch{throw fault("SYNC_DATA","请提供不超过 35 MiB 的 JSON 对象。")}
    try{
      const current=await peer.get(signal);
      if(version(current)!==expected)throw conflict();
      // Authenticate the previous snapshot too. Knowing a version alone
      // must never suffice to replace someone else's encrypted environment.
      await decode(current,signal);
      const bytes=await seal({format,data:snapshot},password);
      check(signal);
      return {version:version(await peer.put(bytes,current,signal))};
    }catch(e){failure(e,signal)}
  }
  return Object.freeze({key:peer.key,read,write});
}
module.exports={createTransport};
