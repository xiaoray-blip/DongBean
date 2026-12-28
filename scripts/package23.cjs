"use strict";
// Release builder. The installed application never resolves dependencies
// from the developer environment, executes installers or calls a package manager.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {parseArgs}=require("node:util"),{execFileSync}=require("node:child_process");
const {digest,buildIndex,layout,verifyIndex}=require("../electron/runtime23.cjs");
const pkg=require("../package.json"),root=path.resolve(__dirname,"..");
const {packNative}=require("./pack-native23.cjs"),{buildInstaller}=require("./installer23.cjs");
function put(file,data){fs.writeFileSync(file,data,{flag:"wx"})}
function node(...args){execFileSync(process.execPath,args,{cwd:root,windowsHide:true,stdio:"inherit"})}
function collect(index){
  return Object.fromEntries(index.files.filter(r=>/^companion\/(?:model|audio-runtime|whisper-base)\//.test(r.name))
    .map(r=>[r.name,r.sha256]));
}
async function make(){
  const options=Object.fromEntries(["out","stage","model","python","audio","whisper"].map(k=>[k,{type:"string"}]));
  const {values:v}=parseArgs({options});
  assert.equal(process.platform,"win32");assert.equal(process.arch,"x64");
  assert(v.out&&v.stage,"Use --out, --stage, --python, --model, --audio, --whisper. See docs/M23.md.");
  const dir=path.resolve(v.stage),out=path.resolve(v.out),res=path.join(dir,"resources"),engine=path.join(res,"engine");
  assert(!fs.existsSync(out),"Use a new output directory.");
  assert(!out.startsWith(dir+path.sep)&&!dir.startsWith(out+path.sep)&&out!==dir);
  const lock=path.join(__dirname,"assets23.json");
  {
    assert(!fs.existsSync(dir),"Use a fresh staging folder.");
    const args=[];
    for(const k of ["model","audio","whisper"]){
      assert(v[k],"Missing --"+k);
      args.push("--"+k,fs.realpathSync.native(path.resolve(v[k])));
    }
    const py=v.python&&fs.realpathSync.native(path.resolve(v.python));
    if(py)require("./verify-python23.cjs").verify(py);
    node("scripts/pack-engine.cjs","--out",dir,...args);
    const pythonDir=path.join(res,"python23");
    if(py)fs.cpSync(py,pythonDir,{recursive:true,force:false,errorOnExist:true});
    else node("scripts/pack-python23.cjs",pythonDir);
    require("./verify-python23.cjs").verify(pythonDir);
    await packNative(engine);
    fs.copyFileSync(path.join(root,"LICENSE"),path.join(dir,"LICENSE.DongBean.txt"),fs.constants.COPYFILE_EXCL);
    const index=buildIndex(res);
    assert.deepEqual(collect(index),JSON.parse(fs.readFileSync(lock,"utf8")),"Model or audio files changed. Verify the public sources before rebuilding.");
    const manifest=path.join(engine,"distribution23.json");
    put(manifest,JSON.stringify(index));
    const runtime=path.join(engine,"runtime23.cjs");
    const code=fs.readFileSync(runtime,"utf8");
    assert(code.includes('"M23_DISTRIBUTION_DIGEST"'));
    fs.writeFileSync(runtime,code.replace('"M23_DISTRIBUTION_DIGEST"',JSON.stringify(digest(manifest))));
    console.log("Sealed",index.files.length,"runtime files");
  }
  const kit=layout(engine,true);
  assert.deepEqual(collect(kit.index),JSON.parse(fs.readFileSync(lock,"utf8")));
  verifyIndex(res,kit.index);
  assert.equal(fs.readFileSync(path.join(engine,"runtime23.cjs"),"utf8"),
    fs.readFileSync(path.join(root,"electron","runtime23.cjs"),"utf8").replace('"M23_DISTRIBUTION_DIGEST"',JSON.stringify(kit.digest)));
  const name="DongBean-"+pkg.version+"-win-x64.zip",zip=path.join(out,name),installer=path.join(out,"Install.exe");
  fs.mkdirSync(out,{recursive:false});
  const archive=path.join(root,"node_modules/7zip-bin/win/x64/7za.exe");
  execFileSync(archive,["a","-tzip","-mx=0","-mcu=on","-bd",zip,"."],{cwd:dir,windowsHide:true,stdio:"inherit"});
  const receipt=await buildInstaller(zip,installer);
  put(path.join(out,"SHA256.txt"),[zip,installer].map(p=>digest(p)+"  "+path.basename(p)).join("\r\n")+"\r\n");
  console.log(JSON.stringify(receipt));
}
make().catch(e=>{console.error(String(e.stack||e).slice(0,1250));process.exitCode=1});
