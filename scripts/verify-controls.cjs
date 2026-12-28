"use strict";
// No pre-existing window is inspected. Real adapters and disposable content,
// never a caller-supplied file, URL, target process, executable or keypress.
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {spawn,execFileSync}=require("node:child_process"),{once}=require("node:events");
const {setTimeout:delay}=require("node:timers/promises");
const {createHash}=require("node:crypto");
const assert=require("node:assert/strict");
const {withCharacterMap}=require("./verify-windows.cjs");

// Fixture setup only, outside the shipping engine. Select six characters in
// our dedicated child using TextPattern, after checking its path and content.
// No focus changes, clipboard, keyboard, mouse, or arbitrary script arguments.
function selectSample(pid){
  assert(Number.isSafeInteger(pid)&&pid>0);
  const dir="C:\\Windows\\System32";
  execFileSync(path.join(dir,"WindowsPowerShell","v1.0","powershell.exe"),[
    "-NoProfile","-NonInteractive","-Command",String.raw`
      $ErrorActionPreference="Stop"
      Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
      $process=[Diagnostics.Process]::GetProcessById([int]$env:DONGBEAN_SAMPLE_PID)
      if($process.MainModule.FileName -ne "C:\Windows\System32\charmap.exe"){throw "unexpected target"}
      $win=[Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
      if($win.Current.ProcessId -ne $process.Id -or !$win.Current.IsEnabled){throw "unexpected window"}
      $walker=[Windows.Automation.TreeWalker]::RawViewWalker
      $field=$walker.GetFirstChild($win)
      while($null -ne $field -and $field.Current.ClassName -ne "RICHEDIT50W"){$field=$walker.GetNextSibling($field)}
      if(!$field -or $field.Current.ProcessId -ne $process.Id -or $field.Current.IsOffscreen -or
         $field.Current.IsPassword -or !$field.Current.IsEnabled){throw "unexpected field"}
      $doc=$field.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern)
      $range=$doc.DocumentRange
      if($range.GetText(100).TrimEnd([char]13,[char]10) -cne "A 0.5s, 0.750s, 1s"){throw "unexpected sample"}
      $end=[Windows.Automation.Text.TextPatternRangeEndpoint]::End
      $range.MoveEndpointByRange($end,$range,[Windows.Automation.Text.TextPatternRangeEndpoint]::Start)
      [void]$range.MoveEndpointByUnit($end,[Windows.Automation.Text.TextUnit]::Character,6)
      if($range.GetText(100) -cne "A 0.5s"){throw "unexpected selection"}
      $range.Select()
    `],{windowsHide:true,shell:false,cwd:dir,timeout:6000,env:{...process.env,DONGBEAN_SAMPLE_PID:String(pid)}});
}

// Fixed, empty .txt entries only. No paths, attachments or executable content.
function emptyZip(){
  const files=[],central=[];
  let length=0;
  for(let i=1;i<=180;i++){
    const name=Buffer.from("row-"+String(i).padStart(3,"0")+".txt","ascii");
    const local=Buffer.alloc(30+name.length),record=Buffer.alloc(46+name.length);
    local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(33,12);
    local.writeUInt16LE(name.length,26);name.copy(local,30);
    record.writeUInt32LE(0x02014b50);record.writeUInt16LE(20,4);
    local.copy(record,6,4,30);record.writeUInt32LE(length,42);name.copy(record,46);
    length+=local.length;files.push(local);central.push(record);
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);
  end.writeUInt32LE(Buffer.concat(central).length,12);end.writeUInt32LE(length,16);
  return Buffer.concat([...files,...central,end]);
}
async function withList(test,rar=false){
  const exe=rar?"C:\\Program Files\\WinRAR\\WinRAR.exe":"C:\\Program Files\\7-Zip\\7zFM.exe";
  assert.equal(path.relative(exe,fs.realpathSync.native(exe)),"");
  assert.equal(createHash("sha256").update(fs.readFileSync(exe)).digest("hex"),
    rar?"b986ce83c61d26ce37045dcdf7fb18658d8d4e1daf41eb11fc1533b06475faa0":"d3fdf47212c7afb2aa35331914af228d6e6ff15ed18705f58c426b0036f1d82c");
  if(rar){
    // Single-instance settings can redirect to an existing session.
    const running=execFileSync("C:\\Windows\\System32\\tasklist.exe",
      ["/FI","IMAGENAME eq WinRAR.exe","/NH","/FO","CSV"],{windowsHide:true,timeout:5000});
    assert(!/winrar\.exe/i.test(running.toString("ascii")),"WinRAR is already running");
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dongbean-grid-"));
  const file=path.join(dir,"SyntheticRows.zip");
  let child;
  try{
    fs.writeFileSync(file,emptyZip(),{flag:"wx"});
    child=spawn(exe,[file],{cwd:path.dirname(exe),shell:false,windowsHide:false,stdio:"ignore"});
    await once(child,"spawn");await delay(1150);
    assert.equal(child.exitCode,null);
    await test(child.pid);
  }finally{
    if(child?.pid&&child.exitCode===null){
      const ended=once(child,"exit");
      child.kill();await ended;
    }
    if(fs.existsSync(file))fs.unlinkSync(file);
    fs.rmdirSync(dir);
  }
}
async function verify(folder,rar=false){
  assert.equal(process.platform,"win32");
  const {createWindows}=require(path.resolve(folder,"windowsV5.cjs"));
  const w=createWindows();
  async function bind(pid,app,actions){
    let entries=await w.list({pid});
    // Some applications spend a few seconds loading their accessibility
    // provider. Only retry discovery, never the actual approved action.
    for(let i=0;i<3&&!entries.length;i++){
      await delay(600);entries=await w.list({pid});
    }
    assert.equal(entries.length,1);
    const {id,app:which,title}=entries[0];
    assert.equal(which,app);assert.equal(entries[0].pid,pid);
    if(app==="7zfm.exe"||app==="winrar.exe")assert(title.includes("SyntheticRows.zip"));
    await w.grant(id,actions);
    const controls=async()=>(await w.inspect(id)).controls;
    const plan=(c,action,fields={})=>w.prepare({window:id,control:c.id,action,...fields});
    const act=async(...args)=>(await plan(...args)).run();
    return {id,controls,plan,act};
  }
  try{
    await withList(async pid=>{
      const {id,controls,plan,act}=await bind(pid,rar?"winrar.exe":"7zfm.exe",["readState","scrollUp","scrollDown","select"]);
      const before=await controls();
      const grid=before.find(c=>c.actions.includes("scrollDown"));
      assert(grid,"no visible scrollable grid");
      assert(before.every(c=>["List","DataGrid","ListItem","DataItem","Table"].includes(c.type)));
      const top=before.find(c=>c.name==="row-001.txt");
      assert(top,"expected first synthetic row");
      const position=async c=>(await act(c,"readState")).state.vertical;
      const start=await position(grid);
      assert.equal(start,0);
      await assert.rejects(act(grid,"scrollUp"),/边界/);
      await act(top,"select");
      assert.equal((await act(top,"readState")).state.selected,true);
      const stale=await plan(grid,"scrollDown");
      await act(grid,"scrollDown");
      await assert.rejects(stale.run(),/状态已变化/);
      const next=await controls();
      const moved=next.find(c=>c.actions.includes("scrollUp"));
      const at=await position(moved);
      assert(at>start&&!next.some(c=>c.id===top.id));
      await assert.rejects(plan(top,"select"));
      await act(moved,"scrollUp");
      const back=await position(moved);
      assert(back<at);
      w.revoke(id);await assert.rejects(plan(moved,"scrollDown"));
      console.log("PASS",rar?"WinRAR":"7-Zip","180 entries, selection, viewport, stale approval, offscreen refusal, revoke",start,at,back);
    },rar);
    if(rar)return;
    await withCharacterMap(async pid=>{
      const {id,controls,plan,act}=await bind(pid,"charmap.exe",["readState","write","readPage","readSelection","invoke"]);
      const items=await controls();
      const edit=items.find(c=>c.type==="Edit"&&c.actions.includes("write"));
      const checkbox=items.find(c=>c.type==="CheckBox");
      assert(edit&&checkbox);
      const state=await act(checkbox,"readState");
      assert(["On","Off","Indeterminate"].includes(state.state.toggle));
      const text="A 0.5s, 0.750s, 1s";
      await act(edit,"write",{text});
      const proposal=await plan(edit,"readPage",{page:0});
      assert.equal(proposal.preview.page,0);assert(!("text" in proposal.preview));
      const value=await proposal.run();
      assert.equal(value.text,text);assert.equal(value.more,false);
      assert(edit.actions.includes("readSelection"));
      selectSample(pid);
      const excerpt=await act(edit,"readSelection");
      assert.equal(excerpt.text,text.slice(0,6));
      await assert.rejects(plan(edit,"readPage",{page:1}),/页码/);
      await assert.rejects(plan(edit,"read"));
      const select=items.find(c=>c.type==="Button"&&/选择|select/i.test(c.name));
      assert(select);
      const long="X".repeat(4000);
      await act(edit,"write",{text:long});
      const stale=await plan(edit,"readPage",{page:0});
      await act(select,"invoke");
      await assert.rejects(stale.run(),/状态已变化/);
      const front=await act(edit,"readPage",{page:0});
      const last=await act(edit,"readPage",{page:1});
      assert(front.more&&!last.more&&last.text.length>0);
      assert((front.text+last.text).includes(long));
      w.revoke(id);await assert.rejects(plan(edit,"readPage",{page:0}));
      console.log("PASS Character Map excerpt, multi-page readback, stale document, no implicit full read, switch state, bounds, revoke");
    });
  }finally{w.close()}
}
if(require.main===module)verify(process.argv[2]||"release/engine",process.argv[3]==="--winrar").catch(e=>{console.error(e);process.exitCode=1});
module.exports={verify,withList};
