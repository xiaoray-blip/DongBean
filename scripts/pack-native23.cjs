"use strict";
// Run on the release build machine only. Copy data-only runtime templates
// and the QuickJS license. Never ship the SDK, compiler, or per-user data.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {directory}=require("../electron/vaultV3.cjs");
const {releaseHosts}=require("../electron/nativeBuildV7.cjs");
async function packNative(out){
  const dir=directory(path.resolve(out));
  assert(fs.lstatSync(path.join(dir,"nativeBuildV7.cjs")).isFile());
  const files=await releaseHosts(),folder=path.join(dir,"native23");
  const existing=fs.lstatSync(folder,{throwIfNoEntry:false});
  if(existing){
    directory(folder);
    assert.deepEqual(fs.readdirSync(folder).sort(),[...files.keys()].sort());
    for(const [name,bytes] of files){
      const target=path.join(folder,name),s=fs.lstatSync(target);
      assert(s.isFile()&&s.nlink===1&&s.size===bytes.length&&fs.readFileSync(target).equals(bytes),
        "已有运行库不同，请新建输出目录。");
    }
  }else{
    fs.mkdirSync(folder);
    for(const [name,bytes] of files){
      directory(folder);
      fs.writeFileSync(path.join(folder,name),bytes,{flag:"wx"});
    }
  }
  return [...files.keys()].map(file=>"native23/"+file);
}
module.exports={packNative};
if(require.main===module){
  assert.equal(process.argv.length,3,"node scripts/pack-native23.cjs <engine directory>");
  packNative(process.argv[2]).then(files=>console.log(files.join("\n"))).catch(e=>{console.error(e);process.exitCode=1});
}
