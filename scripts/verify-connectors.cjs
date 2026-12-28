"use strict";
// Real application integration. All grants are local to this test, and every
// sample is synthetic. Never open the user's documents or drive an active window.
const assert=require("node:assert/strict"),path=require("node:path"),zlib=require("node:zlib");
const {parseArgs}=require("node:util");
const {positionals,values}=parseArgs({options:{office:{type:"boolean"}},allowPositionals:true});
const root=path.resolve(positionals[0]||"release/engine");
const {createConnectors}=require(path.join(root,"connectorsV5.cjs"));
const {createPrograms}=require(path.join(root,"programsV4.cjs"));
const indexOfEntry=(buf,pos)=>buf.readUInt32LE(pos)===0x02014b50;

// Walk the central directory of our generated non-ZIP64 samples. Do not
// extract to disk. Test the actual Office text and all members, not just magic.
function inspect(bytes,required){
  const tail=bytes.lastIndexOf(Buffer.from("504b0506","hex"));
  assert(tail>0);
  const entries=bytes.readUInt16LE(tail+10);
  assert(entries>0&&entries<=400);
  let pos=bytes.readUInt32LE(tail+16),total=0;
  const contents=[];
  for(let i=0;i<entries;i++){
    assert(indexOfEntry(bytes,pos));
    const start=bytes.readUInt32LE(pos+42),length=bytes.readUInt32LE(pos+20);
    const endName=pos+46+bytes.readUInt16LE(pos+28);
    const name=bytes.toString("utf8",pos+46,endName);
    assert.doesNotMatch(name,/\.bin$|vbaProject|externalLinks|activeX/i);
    const at=start+30+bytes.readUInt16LE(start+26)+bytes.readUInt16LE(start+28);
    let raw=bytes.subarray(at,at+length);
    if(bytes.readUInt16LE(pos+10)===8)raw=zlib.inflateRawSync(raw,{maxOutputLength:4*1024**2});
    assert.equal(zlib.crc32(raw),bytes.readUInt32LE(pos+16));
    total+=raw.length;assert(total<16*1024**2);
    if(/\.(xml|rels)$/.test(name)){
      const text=raw.toString("utf8");
      assert.doesNotMatch(text,/TargetMode="External"|absPath|administrator|[A-Z]:[\\/]+Users[\\/]|<f[> ]|name="ICV"/i);
      contents.push(text);
    }
    pos=endName+bytes.readUInt16LE(pos+30)+bytes.readUInt16LE(pos+32);
  }
  const xml=contents.join("");
  for(const term of required)assert(xml.includes(term),"Missing value "+term);
}

async function run(){
  const actions=["audio","waveform","movie","chart","slides",...(values.office?["sheet","document"]:[])];
  const api=createConnectors(actions);
  const artifacts=[];
  async function action(key,source,ext="txt"){
    const data=Buffer.from(source);
    const p=api.plan(key,[{name:"sample."+ext,base64:data.toString("base64")}]);
    assert.equal(p.inputs[0].bytes,data.length);
    const r=await api.run(p);
    const bytes=Buffer.from(r.base64,"base64");
    assert(bytes.length>256);
    console.log("PASS",key,p.application,r.name,bytes.length);
    artifacts.push({name:key+"."+r.format,base64:r.base64});
    return bytes;
  }
  const sound=await action("audio","392,440,523.25,659.25");
  assert.equal(sound.toString("latin1",0,4),"RIFF");
  const wave=await action("waveform",sound,"wav");
  const chart=await action("chart","指标,变化\n本月,12.50%\n上月,-3%","csv");
  assert(!wave.equals(chart));
  assert.equal(chart.readUInt32BE(16),768);
  const clip=await action("movie","[12, 13, -5, 8, 4, 11]");
  assert.equal(clip.toString("latin1",4,8),"ftyp");
  inspect(await action("slides","咚豆联调\n合成样本\n---\n93,101,88"),["咚豆联调","合成样本","数据对比","101"]);
  if(values.office){
    inspect(await action("sheet","样本,时长\nA,93\nB,101\nC,88","csv"),["样本","时长","101"]);
    inspect(await action("document","实验结果\n三组耗时 93,101,88"),["实验结果","93,101,88"]);
  }
  const zip=createPrograms(["archive"]);
  const result=await zip.run(zip.plan("archive",artifacts));
  console.log("PASS 7-Zip verified",artifacts.length,"items",Buffer.from(result.base64,"base64").length,"bytes");
}
run().catch(error=>{console.error(error.message);process.exitCode=1});
