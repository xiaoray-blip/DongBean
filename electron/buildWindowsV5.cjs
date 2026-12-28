"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {createHash}=require("node:crypto");

// This is a build step. No compiler or source code is invoked at runtime.
function buildWindows(out){
  if(process.platform!=="win32")return;
  const root=path.join("C:\\Windows","Microsoft.NET","Framework64","v4.0.30319");
  const references=["System.dll","System.Core.dll","System.Web.Extensions.dll",
    "WPF/WindowsBase.dll","WPF/UIAutomationTypes.dll","WPF/UIAutomationClient.dll"];
  fs.mkdirSync(out,{recursive:true});
  // Windows often returns an 8.3 alias for its temporary directory. Resolve this
  // once, reject links at the destination and never follow previous output files.
  if(!fs.lstatSync(out).isDirectory())throw Error("请选择本机引擎目录。");
  out=fs.realpathSync.native(out);
  if(!/^[A-Za-z]:[\\/]/.test(out))throw Error("请选择本机引擎目录。");
  const exe=path.join(out,"windowsV5.exe");
  const checksum=path.resolve(out,"windowsV5.sha256");
  for(const file of [exe,checksum]){
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    if(st&&(!st.isFile()||st.nlink!==1))throw Error("请重新选择引擎输出目录。");
  }
  execFileSync(path.join(root,"csc.exe"),[
    "/nologo","/noconfig","/utf8output","/codepage:65001","/platform:x64","/target:exe","/optimize+","/out:"+exe,
    ...references.map(n=>"/reference:"+path.join(root,n)),path.join(__dirname,"windowsV5.cs")
  ],{cwd:root,windowsHide:true,timeout:30000,stdio:["ignore","inherit","inherit"]});
  fs.writeFileSync(checksum,createHash("sha256").update(fs.readFileSync(exe)).digest("hex")+"\n");
}
module.exports={buildWindows};
