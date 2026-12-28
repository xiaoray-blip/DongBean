"use strict";
// Run against an engine directory, with --native for a freshly built Win32
// sample, or --winrar for the same isolated list test in another desktop app.
// There are no caller-supplied executable paths, process IDs, text or actions.
const assert=require("node:assert/strict"),path=require("node:path");
const {setTimeout:wait}=require("node:timers/promises");
const {withList}=require("./verify-controls.cjs");

async function scope(root,pid,name,title,actions,exercise){
  const engine=require(path.join(root,"engine.cjs")).openEngine({desktop:true,approveDesktop:async(kind,p)=>{
    assert.equal(p.pid??p.from?.pid,pid);
    return true;
  }});
  const run=(op,fields)=>engine.dispatch({op,...fields});
  const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
  try{
    let windows=[];
    for(let i=0;i<6&&!windows.length;i++){
      if(i)await wait(500);
      windows=await run("windowList",{pid});
    }
    assert.equal(windows.length,1);
    const [app]=windows;
    assert.equal(app.pid,pid);assert.equal(app.app,name);assert(app.title.includes(title));
    const grant=await confirm(await run("windowGrant",{id:app.id,actions}));
    const {id}=grant;assert(!("programKey" in grant));
    const inspect=async(filter={})=>(await run("windowInspect",{id,...filter})).controls;
    const step=(target,action,params={})=>({window:id,control:target.id,action,...params});
    const act=(target,action,params)=>run("windowAction",step(target,action,params)).then(confirm);
    const value=async c=>(await act(c,"readValue")).text;
    await exercise({run,confirm,inspect,step,act,value,id});
    await run("windowRevoke",{id});
    await assert.rejects(run("windowInspect",{id}));
  }finally{engine.close()}
}
async function exerciseList(root,rar){
  await withList(async pid=>{
    const name=rar?"winrar.exe":"7zfm.exe";
    await scope(root,pid,name,"SyntheticRows.zip",
      ["readValue","readSelected","select","addSelection","removeSelection"],async({inspect,act,value,run,confirm,step})=>{
        const items=await inspect();
        const a=items.find(c=>c.name==="row-001.txt"),b=items.find(c=>c.name==="row-002.txt");
        const grid=items.find(c=>c.actions.includes("readSelected"));
        assert(a&&b&&grid);assert(b.actions.includes("addSelection"));
        await act(a,"select");
        const stale=await run("windowAction",step(b,"addSelection"));
        await act(b,"addSelection");await assert.rejects(confirm(stale));
        assert.equal(await value(a),"true");assert.equal(await value(b),"true");
        assert.deepEqual((await act(grid,"readSelected")).text.split("\n").sort(),["row-001.txt","row-002.txt"]);
        await act(a,"removeSelection");assert.equal(await value(a),"false");
        assert.equal((await act(grid,"readSelected")).text,"row-002.txt");
        console.log("PASS",name,"addSelection / removeSelection / readValue / selected labels");
      });
  },rar);
}
async function exerciseNative(root){
  // Build a fixed form twice via the same trusted compiler and replay used
  // by the production engine. Do not launch an imported or user-named file.
  const {buildNative,openGui}=require(path.join(root,"nativeBuildV7.cjs"));
  const {createWindows}=require(path.join(root,"windowsV5.cjs"));
  const title="Local trial";
  const gui={title,action:"Calculate",fields:[
    {kind:"text",label:"Trial"},
    {kind:"choice",label:"Time unit",options:["Minutes","Seconds","Hours"]},
    {kind:"check",label:"Include mean"}
  ]};
  const app={v:1,version:1,name:"Measurement",stateful:false,steps:[{kind:"upper"}],tests:[
    {input:"beta,Hours,0",expected:"BETA,HOURS,0"},{input:"delta,Minutes,1",expected:"DELTA,MINUTES,1"}
  ]};
  const made=await buildNative(app,new AbortController().signal,{gui});
  assert(made.checks.includes("win32-gui")&&made.checks.includes("reproducible-build")&&made.checks.includes("native-replay"));
  const child=await openGui(app,new AbortController().signal,{gui,expectedSha256:made.sha256});
  try{
    await wait(900);
    const local=createWindows();
    try{
      const [app]=await local.list({pid:child.pid});
      assert.equal(app.pid,child.pid);assert.equal(app.app,"program.exe");assert.equal(app.title,title);
      const grant=await local.grant(app.id,["read"]);
      assert.equal(grant.programKey,made.sha256);
      console.log("PASS generated window identity matches accepted EXE SHA256");
    }finally{local.close()}
    await scope(root,child.pid,"program.exe",title,
      ["read","write","invoke","readValue","checkOn","checkOff","readOptions","chooseOption","expand","collapse",
       "layoutLeft","layoutRight","layoutCenter","maximize","restore"],async({run,confirm,inspect,step,act,value})=>{
      for(const action of ["layoutRight","layoutLeft","layoutCenter","maximize","restore"]){
        const [surface]=await inspect({type:"Window"});
        assert(surface.actions.includes(action),action);
        await act(surface,action);
        await assert.rejects(run("windowAction",step(surface,action)));
        await wait(400);
      }
      console.log("PASS exact child window only, five layout actions and forced re-inspection");
      let items=await inspect();
      const box=items.find(c=>c.type==="CheckBox");
      assert(box);await act(box,"checkOn");await act(box,"checkOn");assert.equal(await value(box),"On");
      await act(box,"checkOff");assert.equal(await value(box),"Off");await act(box,"checkOn");
      console.log("PASS idempotent check state");
      const combo=items.find(c=>c.type==="ComboBox");
      assert(combo);
      await act(combo,"expand");await wait(250);
      const [expanded]=await inspect({type:"ComboBox"});
      assert(expanded?.actions.includes("readOptions"));
      const options=await act(expanded,"readOptions");
      assert.deepEqual(options.text.split("\n"),["Minutes","Seconds","Hours"]);
      console.log("PASS visible choices");
      await assert.rejects(act(expanded,"chooseOption",{query:"Minute"}));
      await act(expanded,"chooseOption",{query:"Seconds"});
      const [changed]=await inspect({type:"ComboBox"});
      if(changed.actions.includes("readValue"))assert.equal(await value(changed),"Seconds");
      if(changed.actions.includes("collapse"))await act(changed,"collapse");
      console.log("PASS visible options, exact matching, selection");
      items=await inspect();
      const field=key=>items.find(c=>c.name.includes("["+key+"]"));
      const input=field(1000),output=field(1300),calculate=items.find(c=>c.type==="Button"&&c.name==="Calculate");
      assert(input&&output&&calculate);assert(!output.actions.includes("write"));
      const actions=[step(input,"write",{text:"alpha"}),step(calculate,"invoke"),step(output,"read")];
      let job=await run("windowSequence",{actions});
      for(const [index,req] of actions.entries()){
        assert.equal(job.preview.pid,child.pid);assert.equal(job.preview.action,req.action);
        job=await confirm(job);assert.equal(job.completed,index+1);
      }
      assert.equal(job.result.text,"ALPHA,SECONDS,1");
      const transfer=await confirm(await run("desktopTransfer",{source:step(output,"read"),steps:["lower"]}));
      assert.equal((await confirm(transfer)).text,"alpha,seconds,1");
      console.log("PASS Win32 write / invoke / result / independent transfer",job.result.text);
    });
  }finally{child.close();await child.closed}
}
async function verify(folder,mode){
  const root=path.resolve(folder||"release/engine");
  assert.equal(process.platform,"win32");
  if(mode==="--native")return exerciseNative(root);
  assert(mode===undefined||mode==="--winrar");
  return exerciseList(root,mode==="--winrar");
}
if(require.main===module)verify(process.argv[2],process.argv[3]).catch(e=>{console.error(e);process.exitCode=1});
module.exports={verify};
