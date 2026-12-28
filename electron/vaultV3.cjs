"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const normalize=p=>process.platform==="win32"?p.toLowerCase():p;
function directory(dir){
  if(typeof dir!=="string"||!path.isAbsolute(dir)||/^[/\\]{2}/.test(dir))throw Error("需要已建立的本机专用目录。");
  const full=path.resolve(dir);
  if(path.dirname(full)===full||normalize(fs.realpathSync.native(full))!==normalize(full))throw Error("请选择本机的非链接子目录。");
  for(let d=full;path.dirname(d)!==d;d=path.dirname(d)){
    const s=fs.lstatSync(d);if(!s.isDirectory()||s.isSymbolicLink())throw Error("目录含链接。");
  }
  return full;
}
function openVault({directory:base,password}){
  const dir=directory(base);
  if(typeof password!=="string"||password.length<12||password.length>256)throw Error("档案口令需 12 至 256 个字符。");
  const file=path.join(dir,"profile-v3.sqlite");
  for(const suffix of ["","-wal","-shm","-journal"]){
    try{
      const s=fs.lstatSync(file+suffix);
      if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>200*1024**2)throw Error("档案文件异常。");
    }catch(e){if(e.code!=="ENOENT")throw e}
  }
  const {DatabaseSync}=require("node:sqlite");
  const db=new DatabaseSync(file,{allowExtension:false});
  let key,rev=0,done=false,salt,initial;
  const aad=n=>Buffer.from("dongbean/workspace/3/"+n);
  function close(){if(done)return;done=true;key?.fill(0);db.close()}
  try{
    db.exec("PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=3000;PRAGMA synchronous=FULL;PRAGMA temp_store=MEMORY;CREATE TABLE IF NOT EXISTS checkpoint (id INTEGER PRIMARY KEY CHECK(id=1),rev INTEGER NOT NULL,salt BLOB NOT NULL, iv BLOB NOT NULL, body BLOB NOT NULL, tag BLOB NOT NULL) STRICT");
    const row=db.prepare("SELECT * FROM checkpoint WHERE id=1").get();
    salt=row?.salt??crypto.randomBytes(16);
    if(salt.length!==16)throw Error();
    key=crypto.scryptSync(password,salt,32,{N:65536,r:8,p:1,maxmem:100663296});
    if(row){
      rev=row.rev;
      if(!Number.isSafeInteger(rev)||rev<=0||row.iv.length!==12||row.tag.length!==16||row.body.length>40*1024**2)throw Error();
      const d=crypto.createDecipheriv("aes-256-gcm",key,row.iv);
      d.setAAD(aad(rev));d.setAuthTag(row.tag);
      initial=JSON.parse(Buffer.concat([d.update(row.body),d.final()]).toString("utf8"));
      if(initial?.version!==3)throw Error();
    }
  }catch{close();throw Error("档案口令错误、文件损坏或版本不兼容，未覆盖原档案。")}
  function save(value){
    if(done)throw Error("档案已关闭。");
    const next=rev+1,plain=Buffer.from(JSON.stringify(value));
    if(plain.length>40*1024**2)throw Error("本机档案达到 40 MiB 上限。");
    const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv("aes-256-gcm",key,iv);
    cipher.setAAD(aad(next));
    const body=Buffer.concat([cipher.update(plain),cipher.final()]);plain.fill(0);
    const tag=cipher.getAuthTag();
    const written=rev?db.prepare("UPDATE checkpoint SET rev=?,iv=?,body=?,tag=? WHERE id=1 AND rev=?").run(next,iv,body,tag,rev)
      :db.prepare("INSERT OR IGNORE INTO checkpoint VALUES(1,?,?,?,?,?)").run(next,salt,iv,body,tag);
    if(written.changes!==1)throw Error("另一会话已更新档案。请重新打开后继续。");
    rev=next;
  }
  return {initial,save,close,version:()=>rev,check(){
    if(done||((db.prepare("SELECT rev FROM checkpoint WHERE id=1").get()?.rev??0)!==rev))throw Error("档案已在其他会话更改，请重新打开。");
  }};
}
module.exports={directory,openVault};
