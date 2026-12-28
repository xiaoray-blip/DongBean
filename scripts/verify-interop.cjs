"use strict";
// Synthetic fixtures only. No account, library, database, URL or network.
// Run from the development checkout with --zotero to include the optional
// translator check. It needs quickjs-emscripten and a matching local Zotero.
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),zlib=require("node:zlib");
const {createHash}=require("node:crypto");
const root=path.resolve(process.argv[2]||"release/engine");
const {createInterop,interopActions}=require(path.join(root,"interopV6.cjs"));
const api=createInterop(interopActions);
const sample=[
  {title:"Synthetic timing record",author:"Wang, Ming",year:2026,doi:"10.1234/mock.01",journal:"Synthetic Lab"},
  {title:"合成对照实验",author:"Li, Lin",year:2025,doi:"10.1234/mock.02",journal:"Synthetic Lab"}
];
const event={title:"核对合成样本",start:"2026-12-24T09:00:00+08:00",end:"2026-12-24T09:30:00+08:00",location:"本机测试"};
async function convert(action,input,ext="txt"){
  const bytes=Buffer.from(typeof input==="string"?input:JSON.stringify(input));
  const p=api.plan(action,[{name:"example."+ext,base64:bytes.toString("base64")}]);
  const out=await api.run(p),data=Buffer.from(out.base64,"base64");
  assert.equal(createHash("sha256").update(data).digest("hex"),p.hash);
  return data.toString();
}

// Read only three fixed entries from the installed application archive.
// Scripts are independently hash-pinned. Do not use user profile translators.
function translators(){
  const pins={
    "translators/BibTeX.js":"2a99c1591f62ed3c52f85343ed6234d0318f458ab173efd2ef18549bd6ae7680",
    "translators/RIS.js":"1011694cf9459553ae019fe09c4bbb0b27ad57d739f22bd25cba0ca64d624554",
    "translators/CSL JSON.js":"57fbece50aac0f953a9c697d27a4c540886601c5f2b982de28f54ec0f7aa2c83"
  };
  assert.equal(process.platform,"win32");
  const name="C:\\Program Files\\Zotero\\app\\omni.ja";
  const s=fs.lstatSync(name);
  assert(s.isFile()&&s.size<=96*1024**2&&!path.relative(name,fs.realpathSync.native(name)));
  const data=fs.readFileSync(name);
  const end=data.length-22;
  assert.equal(data.readUInt32LE(end),0x06054b50);
  let p=data.readUInt32LE(end+16);
  const result=new Map();
  for(let i=0;i<data.readUInt16LE(end+10);i++){
    assert.equal(data.readUInt32LE(p),0x02014b50);
    const n=data.readUInt16LE(p+28),key=data.toString("utf8",p+46,p+46+n);
    if(Object.hasOwn(pins,key)){
      assert(!result.has(key));
      const local=data.readUInt32LE(p+42);
      assert.equal(data.readUInt32LE(local),0x04034b50);
      assert.equal(data.readUInt16LE(p+10),8);
      const begin=local+30+data.readUInt16LE(local+26)+data.readUInt16LE(local+28);
      const raw=zlib.inflateRawSync(data.subarray(begin,begin+data.readUInt32LE(p+20)),{maxOutputLength:384*1024});
      assert.equal(createHash("sha256").update(raw).digest("hex"),pins[key],"Zotero translator revision changed");
      const body=raw.toString("utf8");
      const code=body.slice(body.indexOf("\n}")+2,body.indexOf("/** BEGIN TEST CASES"));
      result.set(key,code);
    }
    p+=46+n+data.readUInt16LE(p+30)+data.readUInt16LE(p+32);
  }
  assert.equal(result.size,3);
  return result;
}

// Host callbacks are replaced by data-only equivalents inside the VM. The
// actual RIS and BibTeX record parsers run verbatim with a synthetic reader.
// CSL JSON uses the translator's own parseInput rather than its library saver.
const host=String.raw`
globalThis.Promise=undefined;
var output=[],offset=0;
function Sink(kind){
  this.itemType=kind;
  this.creators=[];this.notes=[];this.tags=[];this.attachments=[];this.seeAlso=[];
  this.complete=function(){output.push(this)};
}
var ZU={
  fieldIsValidForType(){return true},deepCopy(v){return JSON.parse(JSON.stringify(v))},
  trim(s){return s.trim()},trimInternal(s){return s.trim().replace(/\s+/g," ")},
  unescapeHTML(s){return s},strToISO(s){return s},strToDate(s){return {year:parseInt(s,10)}},
  cleanDOI(s){return s},cleanAuthor(raw,creatorType){return {lastName:raw,creatorType}}
};
var Zotero={Utilities:ZU,Item:Sink,debug(){},getOption(){},getHiddenPref(){},read(n){
  if(offset>=fixture.length)return false;
  if(n){const s=fixture.slice(offset,offset+n);offset+=n;return s}
  const last=fixture.indexOf("\n",offset);
  const s=fixture.slice(offset,last===-1?fixture.length:last).replace(/\r$/,"");
  offset=(last===-1?fixture.length:last)+1;return s;
}};
var Z=Zotero;
`;
async function parseZotero(key,script,text){
  const engine=await require("quickjs-emscripten").getQuickJS();
  const runtime=engine.newRuntime();
  runtime.setMemoryLimit(24*1024*1024);
  runtime.setMaxStackSize(512*1024);
  const vm=runtime.newContext();
  const deadline=performance.now()+2000;
  runtime.setInterruptHandler(()=>performance.now()>=deadline);
  try{
    vm.newString(text).consume(x=>vm.setProp(vm.global,"fixture",x));
    const result=vm.evalCode(host+"\n"+script+"\n"+(key==="CSL JSON"?"JSON.stringify(parseInput())":"doImport();JSON.stringify(output)"),
      "installed-translator.js",{type:"global"});
    if(result.error)throw Error(key+": "+result.error.consume(x=>vm.getString(x)));
    const rows=result.value.consume(x=>JSON.parse(vm.getString(x)));
    assert.equal(rows.length,sample.length);
    for(const [i,row] of rows.entries()){
      assert.equal(row.title,sample[i].title);
      assert.equal(row.DOI,sample[i].doi);
      if(key!=="CSL JSON")assert.equal(row.itemType,"journalArticle");
    }
    console.log("PASS offline Zotero",key,rows.length,"synthetic records");
  }finally{vm.dispose();runtime.dispose()}
}

async function check(){
  const outputs=new Map();
  for(const action of interopActions)outputs.set(action,await convert(action,action==="calendar"?[event]:sample));
  const csl=JSON.parse(outputs.get("csl"));
  for(const [action,ext] of [["ris","ris"],["bibtex","bib"],["csl","json"]]){
    const imported=JSON.parse(await convert("csl",outputs.get(action),ext));
    assert.deepEqual(imported,csl);
  }
  const cal=outputs.get("calendar");
  assert(cal.includes("DTSTART:20261224T010000Z"));
  assert((await convert("markdown",cal,"ics")).includes(event.title));
  assert(outputs.get("markdown").includes(sample[1].title));
  assert(outputs.get("table").includes(sample[1].doi));
  assert((await convert("table","93,101,88")).startsWith("93\t101\t88"));
  console.log("PASS offline references, calendar, Markdown, TSV and round trips");
  if(process.argv.includes("--zotero")){
    const code=translators();
    for(const [key,action] of [["BibTeX","bibtex"],["RIS","ris"],["CSL JSON","csl"]])
      await parseZotero(key,code.get("translators/"+key+".js"),outputs.get(action));
  }
}
check().catch(e=>{console.error(e);process.exitCode=1});
