"use strict";
// No path, executable, environment or capability is selected by a web page.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),crypto=require("node:crypto");
const {spawn}=require("node:child_process");
const pinned="M23_DISTRIBUTION_DIGEST";
const hash=b=>crypto.createHash("sha256").update(b).digest("hex");
const cache=new Map();
function requireTrue(ok){if(!ok)throw Error("离线运行包校验失败，请重新安装原始发行包。")}
function directory(dir){
  const s=fs.lstatSync(dir);
  requireTrue(s.isDirectory()&&!s.isSymbolicLink()&&!path.relative(dir,fs.realpathSync.native(dir)));
  return dir;
}
function person(base,name){
  requireTrue(typeof name==="string"&&/^[a-z][a-z0-9_-]{0,31}$/.test(name)&&!/^(?:con|prn|aux|nul|com\d|lpt\d)$/.test(name));
  requireTrue(path.isAbsolute(base)&&!/^[/\\]{2}/.test(base));
  let dir=directory(base);
  for(const n of ["DongBean-M23",name]){
    dir=path.join(dir,n);
    if(!fs.lstatSync(dir,{throwIfNoEntry:false}))fs.mkdirSync(dir,{mode:0o700});
    directory(dir);
  }
  return dir;
}
function digest(file){
  const hasher=crypto.createHash("sha256"),buf=Buffer.allocUnsafe(256*1024);
  const fd=fs.openSync(file,"r");
  try{
    let n;
    while((n=fs.readSync(fd,buf,0,buf.length,null))>0)hasher.update(buf.subarray(0,n));
    return hasher.digest("hex");
  }finally{fs.closeSync(fd)}
}
function regular(p){
  const s=fs.lstatSync(p);
  requireTrue(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1);
  return s;
}
// Worker and host use the same dependency list. Do not open weight files on
// the foreground path. This change detector does not replace signed package
// verification or the full base digest checked by the adapter loader.
const modelFiles=new Set(["config.json","generation_config.json","tokenizer.json","tokenizer_config.json",
  "tokenizer.model","vocab.json","vocab.txt","merges.txt","special_tokens_map.json","added_tokens.json",
  "chat_template.jinja","model.safetensors.index.json"]);
const indexes=new Map();
function shards(file,key){
  if(indexes.has(key))return indexes.get(key);
  const data=JSON.parse(fs.readFileSync(file,"utf8"));
  requireTrue(data?.weight_map&&typeof data.weight_map==="object"&&!Array.isArray(data.weight_map));
  const names=[...new Set(Object.values(data.weight_map))].sort();
  requireTrue(names.length>0&&names.length<=512&&
    names.every(n=>typeof n==="string"&&/^[a-zA-Z0-9_.-]+\.safetensors$/.test(n)));
  if(indexes.size>=4)indexes.delete(indexes.keys().next().value);
  indexes.set(key,names);
  return names;
}
function modelVersion(runtime,model){
  try{
    if(!model||!path.isAbsolute(model)||/^[/\\]{2}/.test(model))return;
    directory(model);
    const hash=crypto.createHash("sha256");
    hash.update(process.env.DONGBEAN_CPU==="1"?"cpu":"auto");
    const track=(file,optional=false)=>{
      const stat=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
      if(!stat&&optional)return;
      requireTrue(stat?.isFile()&&!stat.isSymbolicLink());
      const key=JSON.stringify([file,...[stat.dev,stat.ino,stat.size,stat.birthtimeNs,stat.mtimeNs,stat.ctimeNs].map(String)]);
      hash.update(key);
      return {key,size:stat.size};
    };
    const files=new Set(fs.readdirSync(model));
    if(!files.has("config.json")||!files.has("tokenizer.json")||!files.has("tokenizer_config.json")||
      files.has("adapter_config.json"))return;
    let index;
    for(const name of modelFiles)if(files.has(name)){
      const metadata=track(path.join(model,name));
      if(name==="model.safetensors.index.json")index=metadata;
    }
    if(files.has("model.safetensors")){
      requireTrue(track(path.join(model,"model.safetensors")).size>0n);
    }else{
      requireTrue(index&&index.size>0n&&index.size<=16n*1024n*1024n);
      const file=path.join(model,"model.safetensors.index.json");
      for(const name of shards(file,index.key))requireTrue(track(path.join(model,name)).size>0n);
    }
    if(files.has("chat_templates")){
      const templates=directory(path.join(model,"chat_templates"));
      const names=fs.readdirSync(templates).filter(n=>n.endsWith(".jinja")).sort();
      requireTrue(names.length<=128);
      for(const name of names)track(path.join(templates,name));
    }
    const worker=path.join(runtime,"companion");
    track(path.join(worker,"worker.py"));
    track(path.join(worker,"engine.py"));
    track(path.join(worker,"prefill.py"),true);
    track(path.join(runtime,"distribution23.json"),true);
    return hash.digest("hex");
  }catch{
    // A missing, changing or unsafe file cannot confer a reusable identity.
    return;
  }
}
function inventory(root){
  const files=[];
  function visit(rel){
    const dir=directory(path.join(root,rel));
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      const name=rel+"/"+e.name;
      if(name==="engine/distribution23.json"||name==="engine/runtime23.cjs")continue;
      requireTrue(!e.isSymbolicLink()&&!/[:\\\x00-\x1f]/.test(e.name));
      if(e.isDirectory())visit(name);
      else {requireTrue(e.isFile());files.push(name)}
    }
  }
  for(const rel of ["engine","python23","companion"])visit(rel);
  return files.sort();
}
function buildIndex(root){
  const files=inventory(root).map(name=>{
    const file=path.join(root,name);
    return {name,size:regular(file).size,sha256:digest(file)};
  });
  return {version:1,platform:"win32-x64",files};
}
const essentials=["python23/python.exe","python23/python311._pth","companion/model/config.json","engine/companion/engine.py","engine/windowsV5.exe","engine/native23/app-cli.bin","engine/native23/app-gui.bin"];
function verifyIndex(root,index,quick=false){
  requireTrue(index.version===1&&index.platform==="win32-x64"&&Array.isArray(index.files)&&index.files.length<=180000);
  const names=quick?null:inventory(root),seen=new Set();
  if(names)requireTrue(names.length===index.files.length);
  for(const [i,row] of index.files.entries()){
    const {name,size,sha256}=row;
    requireTrue(typeof name==="string"&&/^(?:engine|companion|python23)\//.test(name)&&!name.split("/").some(x=>!x||x==="."||x==="..")&&
      !/[:\\\x00-\x1f]/.test(name)&&!seen.has(name)&&(!names||names[i]===name)&&Number.isSafeInteger(size)&&size>=0&&/^[a-f0-9]{64}$/.test(sha256));
    seen.add(name);
    if(quick&&!essentials.includes(name)&&!/^engine\/[^/]+\.cjs$|^engine\/companion\/.+\.py$|^python23\/[^/]+\.dll$/i.test(name))continue;
    const file=path.join(root,name);
    requireTrue(regular(file).size===size&&digest(file)===sha256);
  }
  requireTrue(essentials.every(n=>seen.has(n))&&index.files.some(x=>/^companion\/model\/[^/]+\.safetensors$/.test(x.name)));
  return seen.size;
}
function layout(dir,required=false){
  const file=path.join(dir,"distribution23.json");
  const sealed=pinned.length===64;
  if(!fs.existsSync(file)){
    if(required||sealed)throw Error("缺少离线运行包清单，请重新安装。");
    return null;
  }
  const root=directory(path.dirname(dir));
  if(sealed&&cache.has(root))return cache.get(root);
  requireTrue(regular(file).size<64*1024**2);
  const bytes=fs.readFileSync(file);
  if(sealed)requireTrue(hash(bytes)===pinned);
  const index=JSON.parse(bytes);
  for(const name of ["engine","engine/companion","python23","companion","companion/model","engine/native23"])directory(path.join(root,name));
  verifyIndex(root,index,true);
  const value={root,index,py:path.join(root,"python23/python.exe"),model:path.join(root,"companion/model"),digest:hash(bytes)};
  if(sealed)cache.set(root,value);
  return value;
}
function cleanEnv(source){
  const env={};
  for(const k of ["SystemRoot","WINDIR","SYSTEMDRIVE","TEMP","TMP","USERPROFILE","LOCALAPPDATA","APPDATA","DONGBEAN_CPU"])
    if(source[k])env[k]=source[k];
  if(env.SystemRoot)env.PATH=path.join(env.SystemRoot,"System32");
  return {...env,HF_HUB_OFFLINE:"1",HF_HUB_DISABLE_TELEMETRY:"1",PYTHONNOUSERSITE:"1",PYTHONDONTWRITEBYTECODE:"1",PYTHONUTF8:"1"};
}
function health(bundle,r){
  const num=x=>Number.isSafeInteger(x)&&x>=0?x:0;
  function mode(x){
    return {backend:["cuda","cpu"].includes(x?.backend)?x.backend:"unavailable",
      precision:["float32","bfloat16","float16"].includes(x?.precision)?x.precision:"none"};
  }
  return {platform:process.platform,arch:process.arch,offlineBundle:!!bundle,
    nativeGui:!!bundle,windows:process.platform==="win32",
    processors:os.availableParallelism(),availableMiB:num(r?.availableMiB),freeVramMiB:num(r?.freeVramMiB),
    weightMiB:num(r?.weightMiB),bf16:r?.bf16===true,threads:num(r?.threads),
    inference:mode(r?.inference),training:mode(r?.training),detected:r?.ok===true};
}
async function probe(bundle,py,model,scriptRoot,signal){
  if(!py||!path.isAbsolute(py)||!fs.existsSync(py)||signal.aborted)return health(bundle);
  return new Promise(resolve=>{
    const env=cleanEnv(process.env);
    if(model)env.DONGBEAN_MODEL=model;
    const child=spawn(py,["-I","-B","-X","utf8","-u",path.join(scriptRoot,"engine.py"),"--hardware"],{
      windowsHide:true,shell:false,env,cwd:scriptRoot,stdio:["ignore","pipe","ignore"],timeout:90000});
    let out="";
    const stop=()=>child.kill();
    signal.addEventListener("abort",stop,{once:true});
    child.stdout.setEncoding("utf8");child.stdout.on("data",x=>{out+=x;if(out.length>8192)stop()});
    child.once("error",()=>resolve(health(bundle)));
    child.once("close",code=>{
      signal.removeEventListener("abort",stop);
      try{if(!code&&!signal.aborted&&out.length<=8192)return resolve(health(bundle,JSON.parse(out)))}catch{}
      resolve(health(bundle));
    });
  });
}
module.exports={layout,person,buildIndex,verifyIndex,cleanEnv,health,probe,digest,modelVersion};
