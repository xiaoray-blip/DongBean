"use strict";
// node scripts/verify-portable.cjs release/engine [--node C:\...\node.exe]
// Outputs receipts only. Uses synthetic input, no files from user projects.
const assert=require("node:assert/strict");
const path=require("node:path"),{parseArgs}=require("node:util");
const {values,positionals}=parseArgs({allowPositionals:true,
  options:{node:{type:"string"},git:{type:"string"},sevenZip:{type:"string"},ffmpeg:{type:"string"}}});
assert.ok(positionals.length<=1,"请指定一个引擎目录。");
const root=path.resolve(positionals[0]||"release/engine");
const {portableActions,createPortable}=require(path.join(root,"portableV6.cjs"));
const {createPrograms}=require(path.join(root,"programsV4.cjs"));
const {createConnectors}=require(path.join(root,"connectorsV5.cjs"));
const portable=createPortable(values),programs=createPrograms(["syntax","diff","archive"],portable);
const media=createConnectors(["chart","movie","audio","waveform"],portable);
const families={syntax:"node",diff:"git",archive:"sevenZip"};
const sample=(name,text)=>({name,base64:Buffer.from(text).toString("base64")});
async function verify(){
  const errors=[];
  for(const action of portableActions){
    try{
      const backend=families[action]?programs:media;
      const result=await portable.probe(action,backend);
      assert.equal(result.passed,true);
      assert.equal(result.custom,Object.hasOwn(values,families[action]??"ffmpeg"));
      if(result.custom)assert.equal(backend.describe(action)[0].probed,true);
      console.log(JSON.stringify(result));
    }catch(e){
      console.error(action,e.message);errors.push(action);
    }
  }
  assert.deepEqual(errors,[]);
  async function run(action,inputs){
    const backend=families[action]?programs:media;
    return backend.run(backend.plan(action,inputs));
  }
  const one=sample("one.mjs","const cycles = 12;\n"),two=sample("two.mjs","const cycles = 14;\n");
  const syntax=await run("syntax",[two]),diff=await run("diff",[one,two]);
  assert.ok(syntax.valid&&diff.changed&&diff.text.includes("+const cycles = 14;"));
  const table=sample("cycles.tsv","12\t14"),chart=await run("chart",[table]);
  const brief=await run("archive",[syntax,diff,table,chart].map(({name,base64})=>({name,base64})));
  assert.equal(brief.format,"zip");
  assert.ok(Buffer.from(brief.base64,"base64").includes("manifest.json"));
  console.log(JSON.stringify({synthetic:"syntax + diff + chart -> archive",bytes:Buffer.byteLength(brief.base64,"base64")}));
  const entry=path.join(root,"engine.cjs");
  if(require("node:fs").existsSync(entry)){
    const outputs=["table","markdown","movie","audio","waveform"];
    const engine=require(entry).openEngine({programs:[...outputs,"archive"],portable:values});
    try{
      const offer=await engine.dispatch({op:"desktopTransfer",source:{text:"440,523\n392,660"},programs:outputs,archive:true});
      assert.equal(offer.kind,"desktopTransfer");
      const {files}=await engine.dispatch({op:"confirm",token:offer.token});
      const formats=files.map(f=>f.format);
      assert.deepEqual(formats,["tsv","md","mp4","wav","png","zip"]);
      const archive=Buffer.from(files.at(-1).base64,"base64");
      assert.ok(archive.includes("manifest.json"));
      console.log(JSON.stringify({synthetic:"desktopTransfer",formats,bytes:archive.length}));
    }finally{engine.close()}
  }
}
verify().catch(e=>{console.error(e);process.exitCode=1});
