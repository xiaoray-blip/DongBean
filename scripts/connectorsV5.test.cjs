"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {createConnectors,connectorActions,verifiedWorkerSource}=require("../electron/connectorsV5.cjs");
const {digest}=require("../electron/handoffV3.cjs");
const input=(text,name="sample.txt")=>({name,base64:Buffer.from(text).toString("base64")});

test("host grants are explicit, copied and action-specific",()=>{
  const empty=createConnectors();
  assert.deepEqual(empty.describe(),[]);
  for(const invalid of ["sheet",null,{},["sheet","sheet"],["powershell"],["__proto__"],["constructor"],["open"],[["audio"]]])
    assert.throws(()=>createConnectors(invalid));
  assert(Object.isFrozen(connectorActions));
  const grants=["chart"],api=createConnectors(grants);
  grants.push("document");
  for(const action of connectorActions){
    assert.throws(()=>empty.plan(action,[input("5")]),/授权/);
    if(action!=="chart")assert.throws(()=>api.plan(action,[input("5")]),/授权/);
  }
});
test("only one named in-memory input, no extra arguments or alternate encodings",()=>{
  const api=createConnectors(["chart"]);
  for(const materials of [undefined,null,[],[input("1"),input("2")],[{...input("1"),path:"file.txt"}],
    [{...input("1"),args:["extra"]}],[{...input("5"),hash:"0".repeat(64)}],[{...input("5"),base64:"NQ"}],
    [input(Buffer.from([0xff]))],[input("1\u0000")],[input("1\u202e")],[input("1".repeat(65537))]])
    assert.throws(()=>api.plan("chart",materials),e=>!e.message.includes("版本"));
  for(const name of ["../a.txt","a/b.txt","con.csv","secret.json","凭据.exe","key.txt:abc","C:\\a.txt","in.mp4","input.xltm","password.csv","口令.txt"]){
    assert.throws(()=>api.plan("chart",[input("1",name)]),/授权/);
  }
});
test("reject executable content, links and malformed worksheet values before WPS detection",()=>{
  const api=createConnectors(["sheet","document","slides"]);
  for(const sample of ["a,b\nA,=1+2","x\n+CMD","x\n@SUM(A1)","1,2\n3","[1,{}]",'[["\\u003d1"]]',"A,-DDE","1\t2\t3\n1","a,".repeat(20)]){
    assert.throws(()=>api.plan("sheet",[input(sample)]),e=>!e.message.includes("版本"));
  }
  for(const action of ["document","slides","sheet"]){
    for(const sample of ["https://example.org","\\\\server\\file","C:/folder","www.example.org","abc@example.org"]){
      assert.throws(()=>api.plan(action,[input(sample)]),/链接/);
    }
  }
  for(const sample of ["x".repeat(70),"head\n"+"x".repeat(610),"a\n---\n".repeat(13)+"b"])
    assert.throws(()=>api.plan("slides",[input(sample)]),/页/);
  assert.throws(()=>api.plan("document",[input("a".repeat(12001))]),/12000/);
});
test("series and tones enforce numeric limits, uniform units and bounded duration",()=>{
  const api=createConnectors(["chart","movie","audio","waveform"]);
  for(const action of ["chart","movie"]){
    for(const s of ["[null]",'[{"n":"1"}]',"[true]","NaN","1e309","1e13","12%,3","1,,2","[1,[false]]","[","1,".repeat(128)+"1"]){
      assert.throws(()=>api.plan(action,[input(s)]),e=>!e.message.includes("版本"));
    }
  }
  for(const s of ["0","40%","4001","-440","play:12"])assert.throws(()=>api.plan("audio",[input(s)]),e=>!e.message.includes("版本"));
  assert.throws(()=>api.plan("waveform",[input("440")]),/WAV/);
});
test("only restricted PCM RIFF is accepted, ignoring no malformed lengths",()=>{
  const api=createConnectors(["waveform","audio"]);
  const raw=Buffer.alloc(16044);
  raw.write("RIFF");raw.writeUInt32LE(raw.length-8,4);
  raw.write("WAVEfmt ",8);raw.writeUInt32LE(16,16);raw.writeUInt16LE(1,20);
  raw.writeUInt16LE(1,22);raw.writeUInt32LE(8000,24);raw.writeUInt32LE(16000,28);
  raw.writeUInt16LE(2,32);raw.writeUInt16LE(16,34);raw.write("data",36);raw.writeUInt32LE(16000,40);
  for(const i of [0,4,8,12,16,20,22,24,28,32,34,36,40]){
    const b=Buffer.from(raw);b[i]^=3;
    for(const action of ["waveform","audio"])assert.throws(()=>api.plan(action,[input(b,"input.wav")]),/WAV/);
  }
  for(const s of ["file:///input","https://host","#EXTM3U","RIFF","[concat]","data:hex"])assert.throws(()=>api.plan("waveform",[input(s,"in.wav")]),/WAV/);
});
test("worker entrypoint uses immutable source and excludes WPS Presentation",()=>{
  const root=path.join(__dirname,"..","electron");
  const source=fs.readFileSync(path.join(root,"connectorsV5.cjs"),"utf8");
  const worker=fs.readFileSync(path.join(root,"wpsV5.ps1"),"utf8").replace(/\r\n/g,"\n");
  assert(source.includes(digest(worker)));
  assert.equal(verifiedWorkerSource(worker),worker);
  assert.equal(verifiedWorkerSource(worker.replace(/\n/g,"\r\n")),worker);
  assert.throws(()=>verifiedWorkerSource(worker+"\n# changed"),/脚本版本已改变/);
  assert.throws(()=>verifiedWorkerSource(worker.replace("Guard-Worker 0","Guard-Worker 1")),/脚本版本已改变/);
  assert.doesNotMatch(worker.replace(/^\s*#.*$/gm,""),/GetActiveObject|KWPP|Set-Clipboard|Invoke-Expression|Start-Process|SendKeys|\.Open\(\$target\)/i);
  assert.match(worker,/AutomationSecurity -ne 3/);
  assert.match(worker,/Guard-Worker 0/);
  assert.match(worker,/Guard-Worker 1/);
  assert.match(worker,/absPath/);
});
test("native capabilities are single-use, reject forged plans and abort before dispatch",async()=>{
  const api=createConnectors(["chart"]);
  await assert.rejects(api.run({action:"chart",binary:"untrusted.exe"}),/提议/);
  const [info]=api.describe();
  if(!info.available){
    assert.throws(()=>api.plan("chart",[input("0")]),/版本/);
    return;
  }
  for(const content of ["12.50%","1,2,3","标签,数值\nA,2.5\nB,5","[1,2,3]"]){
    const p=api.plan("chart",[input(content)]);
    assert(Object.isFrozen(p)&&Object.isFrozen(p.inputs)&&Object.isFrozen(p.inputs[0]));
    assert.equal(p.inputs[0].hash,digest(Buffer.from(content)));
    await assert.rejects(api.run({...p}),/提议/);
    await assert.rejects(api.run(p,AbortSignal.abort()),{name:"AbortError"});
    await assert.rejects(api.run(p),/提议/);
  }
});
