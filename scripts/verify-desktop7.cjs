"use strict";
// Use only new child processes owned by these test fixtures. No existing
// application, clipboard, shell arguments, user files or model are needed.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {setTimeout:delay}=require("node:timers/promises");
const {withCharacterMap}=require("./verify-windows.cjs");
const {withList}=require("./verify-controls.cjs");
async function bind(w,pid,app,actions){
  let list=[];
  for(let i=0;i<5&&!list.length;i++){
    if(i)await delay(500);
    list=await w.list({pid});
  }
  assert.equal(list.length,1);
  assert.equal(list[0].pid,pid);
  assert.equal(list[0].app,app);
  if(app!=="charmap.exe")assert(list[0].title.includes("SyntheticRows.zip"));
  const {id}=list[0];
  await w.grant(id,actions);
  const plan=(control,action,fields={})=>w.prepare({window:id,control:control.id,action,...fields});
  const act=async(...args)=>(await plan(...args)).run();
  const inspect=async(filter={})=>(await w.inspect(id,undefined,filter)).controls;
  return {id,plan,act,inspect};
}
async function listView(w,pid,rar){
  const name=rar?"winrar.exe":"7zfm.exe";
  const {id,plan,act,inspect}=await bind(w,pid,name,["readState","readVisible","readSelected","scrollVertical","select"]);
  const [entry]=await inspect({query:"ROW-003",action:"select"});
  assert.equal(entry.name,"row-003.txt");
  await act(entry,"select");
  const current=await inspect({action:"readVisible"});
  const grid=current.find(c=>c.actions.includes("scrollVertical"));
  assert(grid);
  const selected=await act(grid,"readSelected");
  assert.equal(selected.text,"row-003.txt");
  const before=await act(grid,"readVisible");
  assert(before.text.split("\n").includes(selected.text));
  const stale=await plan(grid,"readVisible");
  await act(grid,"scrollVertical",{value:50});
  await assert.rejects(stale.run(),/变化|控件/);
  const middle=(await act(grid,"readState")).state.vertical;
  assert(Math.abs(middle-50)<=2);
  const after=await act(grid,"readVisible");
  assert(!after.text.includes("row-003.txt"));
  await assert.rejects(act(grid,"readSelected"),/选|控件/);
  assert.equal((await inspect({query:"row-003"})).length,0);
  const [moved]=await inspect({action:"scrollVertical"});
  await act(moved,"scrollVertical",{value:0});
  assert.equal((await act(moved,"readState")).state.vertical,0);
  const discard=await plan(moved,"readVisible");
  w.revoke(id);
  await assert.rejects(discard.run());
  console.log("PASS",name,"filtered lookup, select, read selected, visible items, percentage, stale read, revoke",middle);
}
const text="Trial A 0.083,0.094,0.092 end",query="0.083,0.094,0.092";
async function document(w,pid){
  const {act,inspect}=await bind(w,pid,"charmap.exe",["readSelection","selectText","readMatches","write"]);
  const [edit]=await inspect({type:"Edit",action:"selectText"});
  assert(edit);
  await act(edit,"write",{text});
  assert.equal((await act(edit,"readMatches",{query:"Trial A"})).text,text);
  await assert.rejects(act(edit,"readMatches",{query:"Trial B"}),/定位/);
  await assert.rejects(act(edit,"selectText",{query:"0.0"}),/定位/);
  await act(edit,"selectText",{query});
  assert.equal((await act(edit,"readSelection")).text,query);
  console.log("PASS charmap.exe literal match, no match, ambiguity denial, select and read back");
}
async function workflow(entry,pid){
  const approvals=[];
  const engine=require(entry).openEngine({desktop:true,approveDesktop:async(kind,p)=>{
    if(p.pid!==pid&&p.from?.pid!==pid)throw Error("Unexpected target");
    approvals.push([kind,p.action]);return true;
  }});
  const run=(op,x)=>engine.dispatch({op,...x});
  const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
  try{
    const [test]=await run("windowList",{pid});
    assert.equal(test.app,"charmap.exe");assert.equal(test.pid,pid);
    const {id}=await confirm(await run("windowGrant",{id:test.id,actions:["readSelection","write","selectText","readMatches"]}));
    const {controls}=await run("windowInspect",{id,type:"Edit",action:"selectText"});
    assert.equal(controls.length,1);
    const obj={window:id,control:controls[0].id};
    await confirm(await run("windowAction",{...obj,action:"write",text}));
    const seq={actions:[{...obj,action:"selectText",query},{...obj,action:"readSelection"}]};
    const one=await run("windowSequence",seq);
    assert.equal(one.preview.step,1);assert.equal(one.preview.query,query);
    const two=await confirm(one);
    assert.equal(two.completed,1);assert.equal(two.result.action,"selectText");
    assert.equal(two.preview.step,2);assert.equal(two.preview.action,"readSelection");
    assert.equal(two.result.text,undefined);
    const complete=await confirm(two);
    assert.equal(complete.completed,2);assert.equal(complete.result.text,query);assert(!complete.token);
    assert.deepEqual(approvals.slice(-2),[["windowAction","selectText"],["windowAction","readSelection"]]);
    const transfer=await confirm(await run("desktopTransfer",{source:{...obj,action:"readMatches",query:"Trial A"},steps:["upper"]}));
    assert.equal(transfer.preview.text,text.toUpperCase());
    assert.equal((await confirm(transfer)).text,text.toUpperCase());
    const pending=await confirm(await run("windowSequence",seq));
    assert(pending.token);
    await run("windowRevoke",{id});
    await assert.rejects(confirm(pending));
    console.log("PASS openEngine literal search, windowSequence selectText and readSelection, distinct approvals, transfer, revocation");
  }finally{engine.close()}
}
async function verify(dir,rar=false){
  const folder=path.resolve(dir),{createWindows}=require(path.join(folder,"windowsV5.cjs"));
  const w=createWindows();
  try{
    await withList(pid=>listView(w,pid,rar),rar);
    if(!rar){
      await withCharacterMap(pid=>document(w,pid));
      const entry=path.join(folder,"engine.cjs");
      if(fs.existsSync(entry))await withCharacterMap(pid=>workflow(entry,pid));
    }
  }finally{w.close()}
}
if(require.main===module)verify(process.argv[2]||"release/engine",process.argv[3]==="--winrar")
  .catch(error=>{console.error(error);process.exitCode=1});
module.exports={verify};
