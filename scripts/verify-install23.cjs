"use strict";
// Run with the installed Electron binary in Node mode. No npm install, host
// Python, npm packages, home directory, network service or renderer required.
const path=require("node:path"),fs=require("node:fs"),os=require("node:os"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto"),{spawnSync}=require("node:child_process");
const app=path.dirname(process.execPath),root=path.join(app,"resources/engine"),sys=process.env.SystemRoot;
assert.equal(path.basename(process.execPath),"DongBean.exe");
const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"全新用户 23-")));
const folder=(root,name)=>{const p=path.join(root,name);fs.mkdirSync(p);return p};
for(const k of ["USERPROFILE","APPDATA","LOCALAPPDATA","HOME","TEMP","TMP"])process.env[k]=folder(base,k);
process.env.PATH=path.join(sys,"System32");
for(const k of ["DONGBEAN_PYTHON","DONGBEAN_MODEL","DONGBEAN_DOC_PYTHON","PYTHONHOME","PYTHONPATH"])process.env[k]=path.join(base,"missing-"+k);
const rt=require(path.join(root,"runtime23.cjs")),kit=rt.layout(root,true);
const log=x=>console.log(JSON.stringify(x));
const {openEngine}=require(path.join(root,"engine.cjs"));
function account(id){
  const p=rt.person(process.env.APPDATA,id);
  return {vault:{directory:folder(p,"vault"),password:randomUUID()},adapterDir:folder(p,"models"),nativeDir:folder(p,"apps")};
}
const A=account("first"),B=account("second");
let h;
async function main(){
  const count=rt.verifyIndex(kit.root,kit.index);
  assert(count>9000);log({verifiedRuntimeFiles:count});
  const run=(op,opts)=>h.dispatch({op,...opts});
  async function confirm(plan){assert(plan.token);return run("confirm",{token:plan.token})}
  const approve=async(op,opts)=>confirm(await run(op,opts));
  h=openEngine(A);
  const m=await run("machine");
  log(m);
  assert(m.offlineBundle&&m.detected&&m.nativeGui);
  assert(m.actions.some(x=>x.action==="slides"&&x.available));
  assert.equal((await run("versions")).versions.length,0);
  await assert.rejects(run("windowList",{}));
  await approve("settings",{learn:true,level:3});
  const q="合成练习中，请问本日实验约定是什么？",a="先核对输入单位，再独立记录原始数据。";
  await approve("correction",{question:q,answer:a});
  await approve("guide",{text:"周末下午四点下棋。"});
  const calc=await run("calculate",{text:"14 15 16",code:"mean(data)"});
  assert.equal(Number(calc.preview.text),15);await confirm(calc);
  const {id}=await approve("importSoftware",{app:{v:1,version:1,name:"简称",stateful:false,steps:[{kind:"trim"},{kind:"upper"}],
    tests:[{input:"  db-21 ",expected:"DB-21"},{input:"ax 3",expected:"AX 3"}]}});
  const plan=await approve("nativeBuild",{software:[id],gui:"auto"});
  const rel=await confirm(plan);
  const exe=path.join(A.nativeDir,rel.folder,"program.exe");
  assert.equal(rt.digest(exe),rel.sha256);
  const out=spawnSync(exe,["--line"],{windowsHide:true,shell:false,cwd:path.dirname(exe),encoding:"utf8",input:"  k 211  \n",timeout:10000});
  assert.equal(out.status,0);assert.equal(out.stdout,"K 211");
  log({calculation:15,gui:out.stdout,packagedHost:rel.compiler});
  h.close();h=openEngine(B);
  assert.equal((await run("growth")).examples.length,0);
  assert.equal((await run("versions")).versions.length,0);
  assert.equal((await run("nativeStatus")).releases.length,0);
  assert.equal((await run("status")).resources.length,0);
  await approve("settings",{learn:true,level:3});
  await approve("correction",{question:q,answer:"先复习当天的阅读笔记。"});
  assert.equal((await run("ask",{text:q})).response,"先复习当天的阅读笔记。");
  h.close();h=openEngine(A);
  assert.equal((await run("growth")).examples.length,1);
  assert.equal((await run("nativeStatus")).releases.length,1);
  assert.equal((await run("status")).resources.length,1);
  const learned=await run("ask",{text:q});
  assert.equal(learned.response,a);assert.equal(learned.via,"correction");
  await assert.rejects(run("windowList",{}));
  assert(!fs.readFileSync(path.join(A.vault.directory,"profile-v3.sqlite")).includes(a));
  log({separate:true,reopened:true,permissionsRestored:false});
  const connectors=require(path.join(root,"connectorsV5.cjs")).createConnectors(["slides"]);
  const deck=connectors.plan("slides",[{name:"data.txt",base64:Buffer.from("全新环境\n合成实验\n---\n93,101,88").toString("base64")}]);
  const result=await connectors.run(deck,new AbortController().signal);
  assert.equal(Buffer.from(result.base64,"base64").subarray(0,2).toString(),"PK");
  log({slides:result.format});
  if(!process.argv.includes("--no-infer")){
    const reply=await run("ask",{text:"只回答数字。八加七等于多少？",private:true});
    assert.equal(reply.response.trim(),"15");
    log({answer:reply.response.trim(),runtime:await run("runtime")});
  }
  log({completed:true});
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>h?.close());
