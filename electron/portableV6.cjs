"use strict";
// Only trusted host options can select installations. No search of PATH, file
// associations, download, plug-in directory or application command line.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {createHash}=require("node:crypto");
const {directory}=require("./vaultV3.cjs");
const {digest}=require("./handoffV3.cjs");
const byAction={syntax:"node",diff:"git",archive:"sevenZip",chart:"ffmpeg",movie:"ffmpeg",audio:"ffmpeg",waveform:"ffmpeg"};
const files={node:["node.exe"],git:["git.exe"],sevenZip:["7z.exe","7za.exe"],ffmpeg:["ffmpeg.exe"]};
const outputs={syntax:"syntax.txt",diff:"changes.txt",archive:"bundle.zip",chart:"report.png",movie:"report.mp4",audio:"report.wav",waveform:"report.png"};
const portableActions=Object.freeze(Object.keys(byAction));
const authorized=new WeakSet();
const must=(v,why)=>{if(!v)throw Error(why)};
const changed="自选程序或依赖已改变，请重新选择并授权。";
const unsupported="程序来源、版本或依赖未经核验。";

// Exact file sets verified at release. Signed releases below record the
// publisher at cataloguing time. For unsigned releases, exact digest is the
// sole authority. No caller-provided SHA, publisher, version or DLL list.
const catalog={
  node:[
    ["24.14.0","OpenJS Foundation","63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088"],
    ["24.21.0","OpenJS Foundation","ba4e6d110e8c1592a1ecd390f6b05f3da124b13871a5be62b341a07a853c6c32"],
    ["26.13.1","OpenJS Foundation","f5109dc868ec38703ad8f305e0aceece717cb60d4889873f434017af4e96cccb"]
  ],
  git:[
    ["2.53.0.windows.1","Johannes Schindelin","d09a1324132aa9da4b4c2b14242dcac893539a735fab288136b101156434a55a",{
      "libiconv-2.dll":"ff31fa811f9c07cc7fdaa68c9e8bca3a7b4fdf6e0a079a58175ea58ba139c7ae",
      "libintl-8.dll":"0537c3dd2378218508ebe3cc416d72a99ee2d24ae1c5525e23458f32544ef861",
      "libpcre2-8-0.dll":"c135a87ed0f11eae8ffc4cb469671ff0b3f5d71fab5fb024e9b1e7241ca25b52",
      "libwinpthread-1.dll":"d66b00e4a4385344bf2be54b03446ea19ced654c78a18a024a0b43971d68459b",
      "zlib1.dll":"cb7ab3788d10940df874acd97b1821bbb5ee4a91f3eec11982bb5bf7a3c96443"
    }],
    ["2.56.0.windows.4","Johannes Schindelin","9c75f3f41eb5686bacde4b7c4fdfcd7970e8b699ee05c8d7a0cc9c8a7ddaffe8",{
      "libiconv-2.dll":"8d0533a0fa1b66fd64760775abad89cf35e062cfecb4a927f104c4054b5d864e",
      "libintl-8.dll":"7187d26b02a84e9fbd48506d889c8fdb467e529d84ad7b3e4d54f5dc60c3877a",
      "libpcre2-8-0.dll":"bf9f6c6cded065b7698416d456c5134389106083aafacdd90941ababd5591706",
      "zlib1.dll":"1344d9610178e2041469dcc287277d417d6904d825dc132b732a76594c19f90a"
    }]
  ],
  sevenZip:[
    ["26.00",null,"4a41aa37786c7eae7451e81c2c97458d5d1ae5a3a8154637a0d5f77adc05e619",{
      "7z.dll":"bbd705e3b58ca7677c1e9e67473f166a6712da034dcb567d571fbb67507a443f"
    }],
    ["24.09","Broadcom Inc","8ffa023d50ced564feb140f8c53d0be68ca18f59f4afc7ee2620d52f50a9a993"]
  ],
  ffmpeg:[
    ["n4.3.2-160",null,"b6a4d917a444790f4c06ada640c1c0c95aecde2f8953ed8d0dfb19352500bfcd"],
    // Exact static binary from the attested imageio-ffmpeg win_amd64 wheel.
    // Only an explicit host path can opt in. No selection by version string.
    ["9.0.2",null,"3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec"]
  ]
};
const products={node:"Node.js",git:"Git",sevenZip:"7-Zip",ffmpeg:"FFmpeg"};
function local(family,value){
  must(typeof value==="string"&&value.length<=245&&/^[A-Za-z]:[\\/][^:*?"<>|]+$/u.test(value)&&
    !/[\p{Cc}\p{Cf}]/u.test(value)&&value.slice(3).split(/[\\/]/).every(p=>p&&!/[. ]$/.test(p)),
    "请由本机宿主选择完整的普通应用路径。");
  const file=path.win32.normalize(value);
  must(files[family].includes(path.win32.basename(file).toLowerCase()),"所选文件名与程序不匹配。");
  return file;
}
function identity(s){return [s.dev,s.ino,s.birthtimeNs].join("/")}
function fileStamp(s){return [identity(s),s.size,s.mtimeNs].join("/")}
function stampFolder(folder){
  const root=directory(folder),s=fs.lstatSync(root,{bigint:true});
  return identity(s);
}
// Read one regular installation file. An isolated copy, if requested, receives
// the bytes we actually hashed, never a second unverified read of a pathname.
function inspectFile(file,copyTo){
  const stat=fs.lstatSync(file,{bigint:true}),stamp=fileStamp(stat);
  const same=s=>s.isFile()&&fileStamp(s)===stamp;
  must(stat.isFile()&&stat.size>0&&stat.size<=160*1024*1024&&!path.relative(file,fs.realpathSync.native(file)),changed);
  const fd=fs.openSync(file,"r");
  try{
    must(same(fs.fstatSync(fd,{bigint:true})),changed);
    const buf=Buffer.allocUnsafe(512*1024),hash=createHash("sha256");
    const size=Number(stat.size);
    for(let pos=0;pos<size;){
      const n=fs.readSync(fd,buf,0,Math.min(buf.length,size-pos),pos);
      must(n>0,changed);
      const chunk=buf.subarray(0,n);
      hash.update(chunk);
      if(copyTo!==undefined)fs.writeFileSync(copyTo,chunk);
      pos+=n;
    }
    must(same(fs.fstatSync(fd,{bigint:true}))&&same(fs.lstatSync(file,{bigint:true})),changed);
    return {hash:hash.digest("hex"),stamp};
  }finally{fs.closeSync(fd)}
}

// Unknown installations fail closed. No online signature/certificate lookup.

function inspect(family,binary,known){
  must(process.platform==="win32",unsupported);
  const base=path.dirname(binary),root=stampFolder(base);
  const exe=inspectFile(binary),name=path.basename(binary).toLowerCase();
  const pinned=catalog[family].find(row=>row[2]===exe.hash);
  if(known)must(known.root===root&&known.pins[name]?.hash===exe.hash,changed);
  must(pinned,unsupported);
  const [version,publisher,,deps={}]=pinned;
  if(family==="sevenZip")must(name===(deps["7z.dll"]?"7z.exe":"7za.exe"),unsupported);
  const pins={[name]:exe};
  for(const [n,h] of Object.entries(deps)){
    pins[n]=inspectFile(path.join(base,n));
    must(pins[n].hash===h,unsupported);
  }
  must(stampFolder(base)===root,changed);
  const signature=digest(JSON.stringify({family,binary,root,pins}));
  if(known)must(signature===known.signature,changed);
  return {family,binary,name,root,pins,signature,version,publisher,trust:"catalog"};
}

// Run only a verified subset of the installation under fixed filenames.
// This prevents copied codecs, plug-ins, DLLs, .local and manifest files in
// arbitrary installation folders from participating in this computation.
async function isolated(receipt,plan,signal,invoke){
  signal.throwIfAborted();
  const temp=directory(fs.realpathSync.native(os.tmpdir()));
  const folder=fs.mkdtempSync(path.join(temp,"dongbean-portable-"));
  const root=stampFolder(folder),created=new Map();
  function folderOK(){
    must(path.dirname(folder)===temp&&/^dongbean-portable-[a-z0-9_-]{6}$/i.test(path.basename(folder))&&stampFolder(folder)===root,changed);
  }
  function verify(){
    signal.throwIfAborted();folderOK();
    must(fs.readdirSync(folder).length===created.size,changed);
    for(const [name,id] of created){
      const file=path.join(folder,name),s=fs.lstatSync(file,{bigint:true});
      must(s.isFile()&&s.nlink===1n&&identity(s)===id&&inspectFile(file).hash===receipt.pins[name].hash,changed);
    }
  }
  try{
    for(const [name,expected] of Object.entries(receipt.pins)){
      signal.throwIfAborted();folderOK();
      const file=path.join(folder,name);
      const fd=fs.openSync(file,"wx",0o700);
      try{
        created.set(name,identity(fs.fstatSync(fd,{bigint:true})));
        const copy=inspectFile(path.join(path.dirname(receipt.binary),name),fd);
        must(copy.hash===expected.hash&&copy.stamp===expected.stamp,changed);
      }finally{fs.closeSync(fd)}
    }
    verify();
    const result=await invoke(Object.freeze({...plan,binary:path.join(folder,receipt.name)}),verify);
    verify();
    return result;
  }finally{
    for(const [name,id] of created){
      folderOK();
      const file=path.join(folder,name),s=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
      if(s?.isFile()&&s.nlink===1n&&identity(s)===id)fs.unlinkSync(file);
    }
    folderOK();fs.rmdirSync(folder);
  }
}

function sample(name,text){return {name,base64:Buffer.from(text).toString("base64")}}
function silentWave(){
  const b=Buffer.alloc(1644);b.write("RIFF");b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);
  b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(b.length-44,40);
  return sample("probe.wav",b);
}
async function testAction(action,run){
  const a=sample("alpha.txt","alpha\n"),b=sample("beta.txt","beta\n");
  if(action==="syntax"){
    const valid=await run([sample("valid.js","export const n = 2; throw Error();")]);
    const invalid=await run([sample("invalid.js","export const n = ;")]);
    must(valid.valid===true&&invalid.valid===false,unsupported);
    return ["parse","reject-invalid"];
  }
  if(action==="diff"){
    const diff=await run([a,b]),same=await run([b,b]);
    must(diff.changed===true&&same.changed===false&&/-alpha\r?\n\+beta/.test(diff.text),unsupported);
    return ["detect-change","identical"];
  }
  if(action==="archive"){
    const zip=await run([a,b]);
    must(zip.format==="zip"&&Buffer.from(zip.base64,"base64").readUInt32LE(0)===0x04034b50,unsupported);
    return ["pack","verify-archive","verify-manifest"];
  }
  const result=await run([action==="waveform"?silentWave():sample("points.txt",action==="audio"?"440,523":"1,-1,2")]);
  const payload=Buffer.from(result.base64,"base64");
  if(action==="movie")must(payload.toString("ascii",4,8)==="ftyp",unsupported);
  else if(action==="audio")must(payload.toString("ascii",0,4)==="RIFF",unsupported);
  else must(payload.readUInt32BE(0)===0x89504e47&&payload.readUInt32BE(16)===768,unsupported);
  return ["synthetic-"+action,"verify-"+result.format];
}

function createPortable(config={}){
  must(config&&typeof config==="object"&&!Array.isArray(config)&&
    [Object.prototype,null].includes(Object.getPrototypeOf(config)),"需要宿主选择的程序表。");
  const selections=new Map();
  for(const family of Reflect.ownKeys(config)){
    const d=Object.getOwnPropertyDescriptor(config,family);
    must(typeof family==="string"&&Object.hasOwn(files,family)&&d.enumerable&&"value" in d,"不接受其他应用或额外参数。");
    selections.set(family,local(family,d.value));
  }
  const verified=new Map(),invalid=new Set(),tested=new Set(),trials=new WeakSet();
  function resolve(action){
    const family=byAction[action],binary=selections.get(family);
    if(!binary)return null;
    const base={action,binary,custom:true,output:outputs[action],application:products[family]};
    try{
      must(!invalid.has(family),changed);
      const record=inspect(family,binary,verified.get(family));
      verified.set(family,record);
      const {version,publisher,trust,signature}=record;
      const fingerprint=digest(JSON.stringify([action,signature]));
      return {...base,application:base.application+" "+version,version,publisher,trust,available:true,
        fingerprint,dependencies:Object.keys(record.pins).length-1,probed:tested.has(fingerprint)};
    }catch{
      invalid.add(family);
      return {...base,available:false,fingerprint:"",problem:verified.has(family)?changed:unsupported};
    }
  }
  async function probe(action,backend,signal=new AbortController().signal){
    must(portableActions.includes(action),"不支持此项试运行。");
    signal.throwIfAborted();
    const item=backend.describe(action)[0];
    must(item?.available&&item.action===action,"本次没有授权或安装版本不可用。");
    const {application,version,publisher,fingerprint}=item;
    tested.delete(fingerprint);
    const checks=await testAction(action,async inputs=>{
      signal.throwIfAborted();
      const proposal=backend.plan(action,inputs);
      must(proposal.fingerprint===fingerprint,changed);
      trials.add(proposal);
      return backend.run(proposal,signal);
    });
    signal.throwIfAborted();
    must(backend.describe(action)[0]?.fingerprint===fingerprint,changed);
    tested.add(fingerprint);
    return {action,application,version,publisher,fingerprint,passed:true,checks,custom:!!item.custom};
  }
  async function run(plan,backend,signal,invoke){
    const {action,fingerprint}=plan;
    signal.throwIfAborted();
    const current=resolve(action);
    if(!current)return invoke(plan);
    must(current.available&&current.fingerprint===fingerprint,changed);
    if(!trials.delete(plan)&&!tested.has(fingerprint))await probe(action,backend,signal);
    must(plan.until>Date.now()&&resolve(action)?.fingerprint===fingerprint,changed);
    const receipt=verified.get(byAction[action]);
    const result=await isolated(receipt,plan,signal,invoke);
    signal.throwIfAborted();
    must(resolve(action)?.fingerprint===fingerprint,changed);
    return result;
  }
  const api=Object.freeze({resolve,run,probe});
  authorized.add(api);
  return api;
}
function checkPortable(api){must(authorized.has(api),"需要可信的本机程序适配器。")}
module.exports={createPortable,portableActions,checkPortable};
