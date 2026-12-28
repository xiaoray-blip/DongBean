const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { bindLearning } = require("../electron/learningIpc.cjs");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"dongbean-learning-ipc-"));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const url = "file:///app/index.html";
  const wc = Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:{url}});
  const win = Object.assign(new EventEmitter(),{isDestroyed:()=>false,webContents:wc});
  const main = {sender:wc,senderFrame:wc.mainFrame};
  const calls = [];
  const controller = Object.fromEntries(["setPrivate","grant","revoke","removeHost","clear","restore"]
    .map(op=>[op,arg=>calls.push([op,arg])]));
  const recorded=Buffer.from("opaque fixture");
  controller.status = ()=>({available:true,granted:true,active:true,since:4,counts:{},bytes:12});
  controller.backup = ()=>recorded;
  const filePath=path.join(root,"demo.dbean");
  const dialog = {
    showMessageBox:async()=>({response:1}),
    showSaveDialog:async()=>({filePath,canceled:false}),
    showOpenDialog:async()=>({filePaths:[filePath],canceled:false})
  };
  const invoke=bindLearning({win,entry:url,controller,dialog});
  const ready=()=>wc.emit("did-navigate",{},url,200);
  return {invoke,ready,win,wc,main,dialog,calls,controller,filePath,recorded};
}

test("only the committed local main frame can request learning operations",async t=>{
  const {invoke,ready,main,wc,calls}=fixture(t);
  assert.equal(await invoke(main,"privacy",false),null);
  ready();
  for (const event of [{...main,sender:{}},{...main,senderFrame:{url:wc.mainFrame.url}}])
    assert.equal(await invoke(event,"reset"),null);
  assert.equal(await invoke(main,"status"),null);
  assert.equal(await invoke(main,"privacy","false"),null);
  assert.equal(await invoke(main,"privacy",false),true);
  assert.equal((await invoke(main,"status")).bytes,12);
  assert.equal(await invoke(main,"replace",[]),null);
  wc.emit("did-start-navigation",{isMainFrame:true,isSameDocument:false});
  assert.equal(await invoke(main,"reset"),null);
  assert.equal(calls.at(-1)[1],true);
  assert.ok(!calls.some(([op])=>op==="clear"));
});

test("confirmation cancellation, withdrawal, privacy change and navigation invalidate pending dialogs",async t=>{
  const {invoke,ready,main,wc,calls,dialog}=fixture(t);
  ready();
  await invoke(main,"privacy",false);
  dialog.showMessageBox=async()=>({response:0});
  assert.equal(await invoke(main,"grant"),null);
  for(const stop of ["revoke","privacy","removeHost","reset","navigate"]) {
    let resolve;
    dialog.showMessageBox=()=>new Promise(done=>{resolve=done});
    const pending=invoke(main,"grant");
    assert.equal(await invoke(main,"grant"),null);
    if(stop==="navigate") wc.emit("render-process-gone");
    else await invoke(main,stop,stop==="privacy"?true:stop==="removeHost"?"a.test":undefined);
    resolve({response:1});
    assert.equal(await pending,null);
    if(stop==="navigate")ready();
    await invoke(main,"privacy",false);
  }
  assert.ok(!calls.some(([op])=>op==="grant"));
  dialog.showMessageBox=async()=>({response:1});
  assert.ok(await invoke(main,"grant"));
  assert.equal(calls.filter(([op])=>op==="grant").length,1);
});

test("only native dialogs supply backup paths, no overwrite and no path or data in responses",async t=>{
  const {invoke,ready,main,dialog,calls,filePath,recorded,controller}=fixture(t);
  ready();
  await invoke(main,"privacy",false);
  assert.ok(await invoke(main,"backup"));
  assert.deepEqual(fs.readFileSync(filePath),recorded);
  fs.writeFileSync(filePath,"existing");
  await assert.rejects(invoke(main,"backup"),/Learning operation failed$/);
  assert.equal(fs.readFileSync(filePath,"utf8"),"existing");
  await invoke(main,"restore");
  assert.deepEqual(calls.at(-1),["restore",Buffer.from("existing")]);
  dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});
  assert.equal(await invoke(main,"restore"),null);
  controller.removeHost=()=>{throw Error(filePath)};
  await assert.rejects(invoke(main,"removeHost","demo.example"),/Learning operation failed$/);
  await invoke(main,"privacy",true);
  assert.equal(await invoke(main,"backup"),null);
  assert.equal(await invoke(main,"reset"),true);
  assert.equal(calls.at(-1)[0],"clear");
});
