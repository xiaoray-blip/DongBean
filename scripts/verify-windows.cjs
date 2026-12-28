"use strict";
const path=require("node:path"),assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const {setTimeout:delay}=require("node:timers/promises");

// Sole UI target is a dedicated, unsaved instance of Windows Character Map.
// Use the child process handle, not its title, the foreground window or a PID search.
async function withCharacterMap(test){
  assert.equal(process.platform,"win32");
  const child=spawn("C:\\Windows\\System32\\charmap.exe",[],{
    cwd:"C:\\Windows\\System32",windowsHide:false,shell:false,stdio:"ignore"
  });
  await once(child,"spawn");
  try{
    await delay(900);
    assert.equal(child.exitCode,null,"Character Map did not create an isolated process");
    return await test(child.pid);
  }finally{
    if(child.exitCode===null){
      const exit=once(child,"exit");
      child.kill();
      await exit;
    }
  }
}
async function verify(folder){
  const {createWindows}=require(path.resolve(folder,"windowsV5.cjs"));
  await withCharacterMap(async pid=>{
    const w=createWindows();
    try{
      const windows=await w.list({pid});
      assert.equal(windows.length,1);
      const {id,app}=windows[0];
      assert.equal(app,"charmap.exe");
      await assert.rejects(w.inspect(id));
      await w.grant(id,["read","write","invoke"]);
      const {controls}=await w.inspect(id);
      const edit=controls.find(c=>c.type==="Edit"&&c.actions.includes("write"));
      const select=controls.find(c=>c.type==="Button"&&/选择|select/i.test(c.name));
      assert(edit&&select,"expected one writable field and one Selection button");
      assert(!controls.some(c=>/复制|copy/i.test(c.name)));
      const text="DongBean 15,20";
      const plan=(action,extra={})=>w.prepare({window:id,control:edit.id,action,...extra});
      const read=async()=>(await (await plan("read")).run()).text;
      assert.equal(await read(),"");
      const stale=await plan("write",{text:"must not be written"});
      const proposal=await plan("write",{text});
      assert.equal(proposal.preview.text,text);
      await proposal.run();
      assert.equal(await read(),text);
      await assert.rejects(proposal.run());
      await assert.rejects(stale.run(),/状态已变化/);
      assert.equal(await read(),text);
      const click=await w.prepare({window:id,control:select.id,action:"invoke"});
      await click.run();
      const updated=await read();
      assert.notEqual(updated,text);
      assert(updated.includes(text));
      const cancelled=await plan("write",{text:"must not be written"});
      w.revoke(id);
      await assert.rejects(cancelled.run());
      await assert.rejects(w.inspect(id));
      console.log("PASS",app,"write, read, stale rejection, invoke, revoke",JSON.stringify(updated));
    }finally{w.close()}
  });
}
async function verifyArchive(folder){
  const fs=require("node:fs"),crypto=require("node:crypto"),os=require("node:os");
  const {createPrograms}=require(path.resolve(folder,"programsV4.cjs"));
  const {createWindows}=require(path.resolve(folder,"windowsV5.cjs"));
  const programs=createPrograms(["archive"]);
  const result=await programs.run(programs.plan("archive",[
    {name:"time.txt",base64:Buffer.from("15,20").toString("base64")},
    {name:"other.txt",base64:Buffer.from("25.00%").toString("base64")}
  ]));
  const exe="C:\\Program Files\\7-Zip\\7zFM.exe";
  assert.equal(path.relative(exe,fs.realpathSync.native(exe)),"");
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(exe)).digest("hex"),
    "d3fdf47212c7afb2aa35331914af228d6e6ff15ed18705f58c426b0036f1d82c");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dongbean-archive-"));
  const file=path.join(dir,"synthetic.zip");
  const w=createWindows();
  let child;
  try{
    fs.writeFileSync(file,Buffer.from(result.base64,"base64"),{flag:"wx"});
    child=spawn(exe,[file],{cwd:path.dirname(exe),windowsHide:false,shell:false,stdio:"ignore"});
    await once(child,"spawn");
    await delay(1000);
    assert.equal(child.exitCode,null);
    const windows=await w.list({pid:child.pid});
    assert.equal(windows.length,1);
    const {id,app,title}=windows[0];
    assert.equal(app,"7zfm.exe");
    assert(title.includes("synthetic.zip"));
    await w.grant(id,["select"]);
    const {controls}=await w.inspect(id);
    const item=controls.find(c=>c.name==="manifest.json");
    assert(item,"manifest.json missing; control types "+controls.map(c=>c.type));
    const proposal=await w.prepare({window:id,control:item.id,action:"select"});
    await proposal.run();
    console.log("PASS",app,"selection of synthetic manifest.json");
  }finally{
    w.close();
    if(child?.pid&&child.exitCode===null){
      const exit=once(child,"exit");
      child.kill();
      await exit;
    }
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
  }
}
if(require.main===module){
  const run=process.argv[3]==="--archive"?verifyArchive:verify;
  run(process.argv[2]||"release/engine").catch(e=>{console.error(e);process.exitCode=1});
}
module.exports={withCharacterMap,verify,verifyArchive};
