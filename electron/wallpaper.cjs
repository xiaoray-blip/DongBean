"use strict";
const path = require("node:path");
const fs = require("node:fs/promises");
const {pathToFileURL} = require("node:url");
const {createHash} = require("node:crypto");

const ext = {".jpg":"image/jpeg",".jpeg":"image/jpeg",".png":"image/png",".gif":"image/gif",".webp":"image/webp",".mp4":"video/mp4",".webm":"video/webm"};
// Windows keeps the source mtime on copy. Track the arrival and replacement too.
const recency = m=>Math.max(m.mtimeMs,m.birthtimeMs,m.ctimeMs);
const supported = n=>Object.hasOwn(ext,path.extname(n).toLowerCase());
const local = p=>path.isAbsolute(p)&&!p.startsWith("\\\\")&&!p.startsWith("//");
const checkDir=async d=>{
  if(!local(d))return false;
  const stat=await fs.lstat(d);
  return stat.isDirectory()&&!stat.isSymbolicLink()&&!path.relative(d,await fs.realpath(d));
};
function identify(b){
  if(b.subarray(0,8).toString("hex")==="89504e470d0a1a0a")return "image/png";
  if(b.subarray(0,3).toString("hex")==="ffd8ff")return "image/jpeg";
  const sig=b.subarray(0,12).toString("latin1");
  if(/^GIF8[79]a/.test(sig))return "image/gif";
  if(sig.startsWith("RIFF")&&sig.endsWith("WEBP"))return "image/webp";
  if(sig.substring(4,8)==="ftyp")return "video/mp4";
  if(b.subarray(0,4).toString("hex")==="1a45dfa3")return "video/webm";
  return "";
}
// The renderer supplies no file path. Watch only an app-owned drop folder or
// a directory explicitly chosen using the system dialog, without recursion.
function installWallpaper({app,dialog,clipboard,register,window,safeStart}){
 const base=app.getPath("userData");
 const inbox=path.join(base,"Wallpapers");
 const system=path.join(app.getPath("appData"),"Microsoft","Windows","Themes","TranscodedWallpaper");
 const config=path.join(base,"background-source.json");
 let chosen;
 async function folder(){
   if(chosen===undefined){
     chosen=inbox;
     try{
       const meta=await fs.lstat(config);
       if(meta.isFile()&&!meta.isSymbolicLink()&&meta.nlink===1&&meta.size<6000){
         const value=JSON.parse(await fs.readFile(config,"utf8"));
         if(typeof value==="string"&&local(value))chosen=value;
       }
     }catch{}
   }
   if(chosen===inbox)await fs.mkdir(inbox,{recursive:true});
   if(!await checkDir(chosen))throw Error("请重新选择本机壁纸文件夹。");
   return chosen;
 }
 async function select(dir){
   if(!await checkDir(dir))throw Error("请选择本机的普通文件夹。");
   const temp=config+"."+require("node:crypto").randomUUID();
   await fs.writeFile(temp,JSON.stringify(dir),{flag:"wx",mode:0o600});
   await fs.rename(temp,config);
   chosen=dir;
   return {folder:path.basename(dir)};
 }
 register("dongbean:wallpaper",async(_event,action,previous)=>{
  if(safeStart||typeof action!=="string")return {error:"安全启动期间不可使用外部壁纸。"};
  try{
    if(action==="choose"){
      const w=window();
      if(!w||w.isDestroyed())return null;
      const r=await dialog.showOpenDialog(w,{title:"使用此文件夹中最近更新的图片或视频",properties:["openDirectory"]});
      if(r.canceled||!r.filePaths[0])return null;
      return await select(r.filePaths[0]);
    }
    if(action==="reset"){
      await fs.mkdir(inbox,{recursive:true});
      return await select(inbox);
    }
    if(action==="open"){
      const dir=await folder();
      clipboard.writeText(dir);
      return {folder:path.basename(dir)};
    }
    if(!["folder","system"].includes(action))return null;
    const sync=action==="system";
    const dir=sync?path.dirname(system):await folder();
    let file,stat;
    if(sync){
      if(process.platform!=="win32"||!await checkDir(dir))return {error:"系统暂未提供可读取的静态壁纸。"};
      file=system;stat=await fs.lstat(file);
    }else{
      const listing=await fs.readdir(dir,{withFileTypes:true});
      if(listing.length>1500)return {error:"请使用不超过 1500 项的专用壁纸文件夹。"};
      const candidates=listing.filter(e=>e.isFile()&&!e.name.startsWith(".")&&supported(e.name));
      for(const item of candidates){
        const candidate=path.join(dir,item.name);
        const m=await fs.lstat(candidate).catch(()=>null);
        if(m?.isFile()&&m.nlink===1&&m.size&&(!stat||recency(m)>recency(stat))){
          file=candidate;stat=m;
        }
      }
      if(!stat)return {folder:path.basename(dir),empty:true};
    }
    if(!stat?.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size<12||stat.size>100*1024*1024)
      return {error:"壁纸应为 100 MB 以内的普通媒体文件。"};
    const rev=createHash("sha256").update(pathToFileURL(file).href+":"+recency(stat)+":"+stat.size+":"+stat.ino).digest("hex");
    if(rev===previous)return {same:true};
    const f=await fs.open(file,"r");
    try{
      const now=await f.stat();
      if(now.ino!==stat.ino||now.dev!==stat.dev||now.nlink!==1||now.size!==stat.size||
         path.relative(file,await fs.realpath(file)))throw Error("壁纸正在更新");
      const bytes=Buffer.alloc(now.size);
      let pos=0;
      while(pos<now.size){
        const {bytesRead}=await f.read(bytes,pos,Math.min(now.size-pos,1024*1024),pos);
        if(!bytesRead)throw Error("壁纸正在更新");
        pos+=bytesRead;
      }
      if(recency(await f.stat())!==recency(now))throw Error("壁纸正在更新");
      const type=identify(bytes);
      if(!type||sync&&!type.startsWith("image/")||!sync&&ext[path.extname(file).toLowerCase()]!==type)
         return {error:"图片或视频格式不受支持。"};
      return {bytes,type,rev,name:sync?"Windows 壁纸":path.basename(file),folder:sync?"":path.basename(dir)};
    }finally{await f.close()}
  }catch{return {error:action==="system"?"Windows 暂未提供静态壁纸。可以改用文件夹同步。":"壁纸不可读，请检查文件夹或重新选择。"}}
 });
}
module.exports={installWallpaper};

