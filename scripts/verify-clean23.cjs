"use strict";
// A local acceptance test for a trusted release that the operator built.
// Retain the disposable installation for separate full-desktop verification.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const {digest}=require("../electron/runtime23.cjs");
const {directory}=require("../electron/vaultV3.cjs");
assert.equal(process.platform,"win32");
assert.equal(process.argv.length,4,"node scripts/verify-clean23.cjs <trusted release directory> <fresh work directory>");
const source=directory(path.resolve(process.argv[2])),work=path.resolve(process.argv[3]);
assert(!fs.existsSync(work));
fs.mkdirSync(work);directory(work);
const kit=fs.mkdtempSync(path.join(work,"M23-clean-"));
const name="DongBean-"+require("../package.json").version+"-win-x64.zip";
const list=fs.readFileSync(path.join(source,"SHA256.txt"),"utf8").trim().split(/\r?\n/);
assert.equal(list.length,2);
for(const file of [name,"Install.exe"]){
  const dest=path.join(kit,file);
  fs.copyFileSync(path.join(source,file),dest,fs.constants.COPYFILE_EXCL);
  assert(list.includes(digest(dest)+"  "+file),"Release hash changed");
}
fs.writeFileSync(path.join(work,"private-canary.txt"),"Isolation check",{flag:"wx"});
fs.copyFileSync(path.join(__dirname,"offline23.py"),path.join(kit,"offline23.py"),fs.constants.COPYFILE_EXCL);
const compiler=path.join(process.env.SystemRoot,"Microsoft.NET/Framework64/v4.0.30319/csc.exe");
const exe=path.join(work,"CleanHost.exe");
execFileSync(compiler,["/nologo","/platform:x64","/out:"+exe,path.join(__dirname,"clean23.cs")],{stdio:"inherit",windowsHide:true});
fs.copyFileSync(exe,path.join(kit,"Harness.exe"),fs.constants.COPYFILE_EXCL);
console.log("Fresh AppContainer test folder",kit);
execFileSync(exe,[kit],{cwd:work,stdio:"inherit",windowsHide:true});
const result=fs.readFileSync(path.join(kit,"isolated.log"),"utf8");
for(const marker of ["AppContainer=1","Outside canary access denied","Installer exit=0","Bundled isolated CPython","PASS offline CPU generation"])
  assert(result.includes(marker),"Missing evidence: "+marker);
console.log(result);
