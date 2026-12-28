"use strict";
// Release-time tool, does not change registry or require an administrator.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {spawnSync}=require("node:child_process"),{createHash}=require("node:crypto");
const {directory}=require("../electron/vaultV3.cjs");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
function ensure(ok,why){if(!ok)throw Error(why)}
async function buildInstaller(zip,out){
  ensure(process.platform==="win32"&&process.arch==="x64","Build the installer on Windows x64.");
  ensure(typeof zip==="string"&&typeof out==="string","node scripts/installer23.cjs <archive.zip> <Install.exe>");
  zip=path.resolve(zip);out=path.resolve(out);
  const dir=directory(path.dirname(zip)),name=path.basename(zip);
  ensure(directory(path.dirname(out)).toLowerCase()===dir.toLowerCase(),"Place the installer and ZIP side by side.");
  ensure(/^[\p{L}\p{N}_ ()+.-]{1,150}\.zip$/iu.test(name)&&!name.startsWith(".")&&
    /^\S.*\.exe$/iu.test(path.basename(out))&&!/[:/\\]/.test(path.basename(out)),"Invalid archive or output name.");
  ensure(!fs.lstatSync(out,{throwIfNoEntry:false}),"The installer output already exists.");
  const stat=fs.lstatSync(zip,{bigint:true});
  ensure(stat.isFile()&&stat.size>0n&&stat.size<=64n*1024n**3n,"Expected a local ZIP up to 64 GiB.");
  const digest=createHash("sha256");
  for await(const chunk of fs.createReadStream(zip,{highWaterMark:1024*1024}))digest.update(chunk);
  const current=fs.lstatSync(zip,{bigint:true});
  ensure(["ino","dev","size","ctimeNs","mtimeNs"].every(k=>stat[k]===current[k]),"Archive changed while being read.");
  const pin=digest.digest("hex"),fw="C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319";
  const tmp=directory(fs.realpathSync.native(os.tmpdir())),job=fs.mkdtempSync(path.join(tmp,"dongbean-installer-"));
  const base=directory(job),cs=path.join(base,"Installer.cs"),man=path.join(base,"app.manifest"),exe=path.join(base,"Install.exe");
  const template=fs.readFileSync(path.join(__dirname,"installer23.cs"),"utf8");
  ensure(template.includes("@ARCHIVE_NAME@")&&template.includes("@ZIP_SHA@"),"Invalid installer template.");
  try{
    fs.writeFileSync(cs,template.replace("@ARCHIVE_NAME@",name).replace("@ZIP_SHA@",pin),{flag:"wx"});
    fs.writeFileSync(man,'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'+
      '<assembly manifestVersion="1.0" xmlns="urn:schemas-microsoft-com:asm.v1">'+
      '<assemblyIdentity version="0.19.0.1" processorArchitecture="amd64" name="DongBean.OfflineInstaller" type="win32"/>'+
      '<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges>'+
      '<requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>'+
      '<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings>'+
      '<longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>'+
      '</windowsSettings></application></assembly>',{flag:"wx"});
    const csc=spawnSync(path.join(fw,"csc.exe"),[
      "/nologo","/noconfig","/utf8output","/codepage:65001","/out:"+exe,"/platform:x64","/target:exe",
      "/win32manifest:"+man,"/optimize+","/checked+","/warnaserror+",
      ...["System.dll","System.Core.dll","System.IO.Compression.dll"].map(file=>"/reference:"+path.join(fw,file)),cs
    ],{cwd:fw,windowsHide:true,timeout:60000,encoding:"utf8",shell:false});
    if(csc.error)throw csc.error;
    ensure(csc.status===0,"Unable to compile offline installer. "+csc.stdout+csc.stderr);
    directory(job);directory(dir);
    const file=fs.lstatSync(exe);
    ensure(file.isFile()&&file.nlink===1&&file.size<256*1024,"Invalid installer.");
    const bytes=fs.readFileSync(exe);
    fs.writeFileSync(out,bytes,{flag:"wx"});
    return {archive:name,archiveBytes:Number(stat.size),archiveSHA256:pin,installer:path.basename(out),installerSHA256:sha(bytes)};
  }finally{
    ensure(path.dirname(base)===tmp&&/^dongbean-installer-[\w-]{6}$/.test(path.basename(base))&&directory(base)===job,
      "Temporary work directory changed.");
    for(const file of [cs,man,exe]){
      const s=fs.lstatSync(file,{throwIfNoEntry:false});
      if(s?.isFile()&&s.nlink===1)fs.unlinkSync(file);
    }
    if(!fs.readdirSync(base).length)fs.rmdirSync(base);
  }
}
module.exports={buildInstaller};
if(require.main===module){
  if(process.argv.length!==4)throw Error("node scripts/installer23.cjs <archive.zip> <Install.exe>");
  buildInstaller(process.argv[2],process.argv[3]).then(r=>console.log(JSON.stringify(r)))
    .catch(e=>{console.error(e);process.exitCode=1});
}
