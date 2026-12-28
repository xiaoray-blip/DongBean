"use strict";
// Run on synthetic inputs only. Staged mode is for two independent systems
// sharing a dedicated test directory. Its disposable password comes via stdin.
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const {spawnSync}=require("node:child_process");
const runtime=path.resolve(process.argv[2]||"release/engine");
const {openEngine}=require(path.join(runtime,"engine.cjs"));
const mode=process.argv[3]||"all";
const realTemp=fs.realpathSync.native(os.tmpdir());
const destination=process.argv[4]?path.resolve(process.argv[4]):null;
function newRoot(){
  return fs.mkdtempSync(path.join(realTemp,"dongbean-connected-"));
}
function clean(root){
  const real=fs.realpathSync.native(root);
  assert.equal(real,root);assert.equal(path.dirname(real),realTemp);
  assert.match(path.basename(real),/^dongbean-connected-[a-zA-Z0-9_-]{6}$/);
  assert(!fs.lstatSync(real).isSymbolicLink());
  fs.rmSync(real,{recursive:true,maxRetries:4,retryDelay:120});
}
function folder(dir){
  fs.mkdirSync(dir);return fs.realpathSync.native(dir);
}
const appGoal="编写用时节省率函数。输入是一个字符串，先按英文逗号分割，必须恰有两项，分别转为数字 a,b。若项数不是2，或任意数字不是有限正数（非数字、零或负数），只返回字符串「输入无效」。其他情况只返回 (b-a)/b*100 保留两位小数并加 % 的字符串。不要解释。";
const checks=["16,20","24,20","3,6","9,0","5,-2","x,2","2,3,4",",20","4"].map((input,i)=>({input,expected:["20.00%","-20.00%","50.00%"][i]||"输入无效"}));
const artifact="结果回传";
const groups=["apps","resources","boards"];
async function connect(phase,base,password){
  const remote=path.join(base,"peer");
  if(phase==="send"){
    assert.equal(fs.readdirSync(base).length,0,"请用新建空测试目录。");
    folder(remote);folder(path.join(base,"windows"));folder(path.join(base,"documents"));
  }
  const receiver=phase==="receive";
  const dir=receiver?newRoot():path.join(base,"windows");
  const docs=path.join(base,"documents");
  const files=["本轮.xlsx","上次.js"];
  let now=Date.now();
  // Neither host is allowed to share its local vault or external capabilities.
  const opts={vault:{directory:dir,password:receiver?randomUUID():password+"-a"},
    clock:()=>now,sync:{directory:remote,password},...(!receiver?{
      handoff:{directory:docs,inputs:files,write:true},programs:["diff","archive","syntax"]
    }:{})};
  let h=openEngine(opts);
  const dispatch=(op,args={})=>h.dispatch({op,...args});
  const confirm=({token})=>{assert(token);return dispatch("confirm",{token})};
  const accept=async(op,args)=>confirm(await dispatch(op,args));
  try{
    if(phase==="send"){
      await accept("settings",{learn:true,level:3,memory:true});
      await accept("remember",{text:"仅本机保留合成记忆。"});
      const {board}=await accept("design",{text:"生态复现和实验记录"});
      const proposal=await dispatch("invent",{name:"用时节省率",text:appGoal,tests:checks});
      assert(proposal.preview.app.steps.some(s=>s.kind==="js"));
      assert.equal(proposal.preview.proof.passed,checks.length);
      assert.equal((await dispatch("software")).apps.length,0);
      const {id}=await confirm(proposal);
      const {app}=await dispatch("softwareInfo",{id});
      console.log("generated",app.name,app.steps.map(s=>s.kind),proposal.preview.proof);
      const write=(name,body)=>fs.writeFileSync(path.join(docs,name),body,{flag:"wx"});
      write(files[1],"function compare(input){return input}\n");
      const syntax=await accept("program",{action:"syntax",software:id});
      assert.equal(syntax.valid,true);
      const patch=await accept("program",{action:"diff",files:files.slice(1),software:id,write:true});
      assert.equal(patch.changed,true);assert.match(patch.text,/diff --git/);
      const table=await dispatch("exchange",{title:"合成实验",format:"xlsx",text:"",rows:[["A毫秒","B毫秒"],["14","20"],["16","20"]]});
      write(files[0],Buffer.from(table.base64,"base64"));
      const task=await accept("mission",{files:[files[0]],board,software:id,archive:true,formats:["json","docx","xlsx"],
        compare:{source:files[0],left:"A毫秒",right:"B毫秒"},text:"比较 A 和 B 两列的平均耗时。",model:false});
      assert.equal((await dispatch("tick",{id:task.id,singleStage:true})).stage,"choose");
      h.close();h=openEngine(opts);
      const completed=await dispatch("tick",{id:task.id});
      assert.equal(completed.completed,1);
      assert.match(completed.last.tool,/25\.00%/);
      assert.equal(completed.last.changes[0].percent,-25);
      const receipt=completed.last.receipt;
      const zip=fs.readFileSync(path.join(docs,receipt.folder,"bundle.zip"));
      assert.equal(zip.readUInt16LE(0),0x4b50);
      assert.equal(receipt.files.length,4);
      console.log("Node syntax, Git diff, Python/SQLite, 7-Zip",completed.last.tool,receipt.files.map(v=>v.name));
      await accept("syncLink",{groups});
      const sent=await dispatch("syncNow");
      assert.equal(sent.sent.length,3);
      const encrypted=fs.readFileSync(path.join(remote,"dongbean-sync-v4.bin"));
      assert(!encrypted.includes(Buffer.from(app.name)));
      if(destination)fs.writeFileSync(path.join(base,"software.json"),JSON.stringify(app,null,2),{flag:"wx"});
      console.log(process.platform,"encrypted outbound",sent.sent.length,"revision",sent.revision);
    }else if(receiver){
      await accept("syncLink",{groups});
      const data=await dispatch("syncNow");
      assert.equal(data.pending.length,3);
      assert.equal((await dispatch("software")).apps.length,0);
      await accept("syncReview");
      const local=await dispatch("status");
      assert.equal(local.entries,0);assert.equal(local.learn,false);
      assert.equal((await dispatch("continuity")).missions.length,0);
      assert.equal(local.boards[0].runs,1);
      assert.deepEqual(await dispatch("programs"),[]);
      const [app]=(await dispatch("software")).apps;
      assert.equal(app.enabled,false);
      await assert.rejects(dispatch("useSoftware",{id:app.id,text:"7,8"}));
      await accept("enableSoftware",{id:app.id});
      h.close();h=openEngine(opts);
      assert.equal((await accept("useSoftware",{id:app.id,text:"7,0"})).text,"输入无效");
      const result=await accept("useSoftware",{id:app.id,text:"7,8",keep:true});
      assert.equal(result.text,"12.50%");
      const sent=await dispatch("syncNow");
      assert.deepEqual(sent.sent,["resources/"+result.resource]);
      console.log(process.platform,"received, revalidated, independently ran",app.name,result.text,"return revision",sent.revision);
    }else{
      assert.equal(phase,"finish");
      const pending=await dispatch("syncNow");
      assert.equal(pending.pending.length,1);
      await accept("syncReview");
      const rows=await dispatch("status");
      assert.equal(rows.resources.length,2);
      const answer=await dispatch("read",{resource:rows.resources[0].id});
      assert.equal(answer.text,"12.50%");assert.equal(rows.entries,1);
      assert.equal((await dispatch("syncNow")).pending.length,0);
      console.log("PASS",process.platform,artifact,answer.text,"local grants unchanged");
    }
  }finally{h.close();if(receiver)clean(dir)}
}
async function main(){
  if(mode!=="all"){
    assert(["send","receive","finish"].includes(mode)&&destination);
    return connect(mode,fs.realpathSync.native(destination),fs.readFileSync(0,"utf8").trim());
  }
  const root=newRoot(),secret=randomUUID();
  try{
    await connect("send",root,secret);
    const child=spawnSync(process.execPath,[__filename,runtime,"receive",root],
      {input:secret,encoding:"utf8",timeout:90000,windowsHide:true});
    if(child.error)throw child.error;
    assert.equal(child.status,0,child.stderr);
    console.log(child.stdout.trim());
    await connect("finish",root,secret);
  }finally{clean(root)}
}
main().catch(e=>{console.error(e);process.exitCode=1});
