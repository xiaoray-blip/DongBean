"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs"),os=require("node:os");
const {randomUUID}=require("node:crypto");
const {EventEmitter}=require("node:events");
const {buildSync}=require("esbuild");
const details=require("../electron/detailMemory.cjs");
const {privateText}=require("../electron/feedbackCenter.cjs");
const code=buildSync({entryPoints:[path.resolve(__dirname,"../src/lib/serviceAgent.ts")],
  bundle:true,platform:"node",format:"cjs",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const loaded={exports:{}};
new Function("module","require",code)(loaded,require);
const {createServiceAgent}=loaded.exports;

function fixture(t){
  const service=createServiceAgent(),journal=details.create(),model={detailMemory:true,details:{purpose:1,rows:{}}};
  t.after(()=>service.reset());
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:privateText,read:async()=>({}),id:randomUUID,
    feedback:async req=>{
      const updated=req.action==="experience"||req.action==="detail"?journal.update(model,req,Date.now()):false;
      return {enabled:true,items:[],changed:req.action==="experience"||updated,detailMemory:model.detailMemory};
    }};
  const send=req=>service.handle(req,host);
  const row=scene=>service.activity().find(r=>r.scene===scene);
  return {send,host,row,service,model};
}
const choices={order:"original",view:"all"};
const compare={action:"execute",kind:"compare",left:"item,qty\na,1",right:"item,qty\na,2",choices};
const study={action:"execute",kind:"study",text:"合成测试资料一。\n\n合成测试资料二。",choices:{width:"standard",hints:"shown"}};

test("U2 / N / S 明确规划记录已验证的任务类型，不把用户已表达的目标归为探索",async t=>{
  const {send,row,service}=fixture(t);
  for(const [text,target,action] of [["专注15分钟","focus","task"],["清单去重","create","create"],["对比表格","compare","task"]]){
    const plan=await send({action:"plan",text});
    assert.equal(plan.kind,target);
    const event=row("plan");
    assert.equal(event.action,action);
    assert.equal(event.target,target);
    assert.equal(event.intent,"new");
    assert.equal(event.execution,"observed");
    assert.equal(event.outcome,"unknown");
    assert.ok(!JSON.stringify(event).includes(text));
  }
  await send({action:"plan",text:"专注15分钟",private:true});
  assert.deepEqual(service.activity(),[]);
});

test("U5 / S / E 阅读与对照的真实设置回执维持同一目标，修改和回退不会充当新核验",async t=>{
  const {send,row,service}=fixture(t);
  for(const [req,key,value] of [[compare,"view","changes"],[study,"width","wide"]]){
    const {kind}=req;
    const run=await send(req),session=run.session;
    const {goal}=run.editorVersion;
    const version=revision=>({goal,revision,verifiedRevision:1});
    assert.deepEqual(run.editorVersion,version(1));
    const change=(event,value,owner=session)=>send({action:"detail",kind,event,session:owner,choices:{[key]:value}});
    const before=row(kind);
    assert.equal((await change("change",value,randomUUID())).recorded,false);
    assert.equal((await change("change",req.choices[key])).recorded,false);
    assert.deepEqual(row(kind),before);
    const adjusted=await change("change",value);
    assert.deepEqual(adjusted.editorVersion,version(2));
    assert.equal(row(kind).experience,"adjusted");
    assert.equal(row(kind).execution,"observed");
    assert.equal(row(kind).outcome,"unknown");
    assert.equal((await change("keep",value)).recorded,true);
    assert.equal(row(kind).revision,2);
    assert.equal(row(kind).experience,"kept");
    assert.equal(row(kind).attention,"quiet");
    assert.equal((await change("undo",value)).recorded,false);
    assert.equal(row(kind).revision,2);
    const reverted=await change("undo",req.choices[key]);
    assert.deepEqual(reverted.editorVersion,version(3));
    assert.equal(row(kind).experience,"reverted");
    assert.equal(row(kind).attention,"observe");
    assert.equal(row(kind).outcome,"unknown");
    const trace=JSON.stringify(service.activity());
    assert.ok(!trace.includes(session)&&!trace.includes("合成测试")&&!trace.includes("item,qty"));
    assert.ok(!trace.includes('"choices"')&&!trace.includes('"layout"')&&!trace.includes('"width"'));
    const again=await send(req);
    assert.notEqual(again.editorVersion.goal,goal);
    assert.equal(again.editorVersion.revision,1);
    assert.equal((await change("change",value)).recorded,false);
    assert.equal(row(kind).revision,1);
  }
});

test("E1 / K / W 旧导出、离开页面、迟到的编辑都不能替新布局确认完成或保留",async t=>{
  const {send,row,host}=fixture(t);
  const run=await send(compare);
  const detail=(event,choices)=>send({action:"detail",kind:"compare",session:run.session,event,choices});
  await detail("change",{view:"changes"});
  const revised=row("compare");
  const save=snapshot=>send({action:"outcome",kind:"compare",session:run.session,event:"export",snapshot,method:snapshot.view});
  await save(choices);
  assert.deepEqual(row("compare"),revised);
  await detail("finish");
  assert.deepEqual(row("compare"),revised);
  assert.equal((await save({...choices,view:"changes"})).recorded,true);
  assert.equal(row("compare").attention,"quiet");
  assert.equal(row("compare").outcome,"unknown");
  const began=Promise.withResolvers(),late=Promise.withResolvers(),original=host.feedback;
  host.feedback=req=>req.event==="change"?(began.resolve(),late.promise):original(req);
  const pending=detail("change",{order:"name"});
  await began.promise;
  const fresh=await send(compare);
  late.resolve({enabled:true,detailMemory:true,changed:true,items:[]});
  const receipt=await pending;
  assert.equal(receipt.recorded,false);
  assert.equal(receipt.editorVersion,undefined);
  assert.equal(row("compare").goal,fresh.editorVersion.goal);
  assert.equal(row("compare").revision,1);
});

test("N2 / E 制作工具撤回原步骤须经记录确认，撤回不等于通过核验",async t=>{
  const {send,row,model}=fixture(t);
  const create={action:"execute",kind:"create",text:"a\nb\na",rules:["sort"],baselineRules:["unique"]};
  const run=await send(create);
  const revert=()=>send({action:"detail",kind:"create",event:"undo",session:run.session});
  const adjusted=await revert();
  assert.deepEqual(adjusted.editorVersion,{...run.editorVersion,revision:2});
  assert.equal(row("create").execution,"observed");
  assert.equal((await revert()).recorded,false);
  assert.equal(row("create").revision,2);
  model.detailMemory=false;
  const next=await send(create);
  assert.ok(!next.editorVersion&&!next.detail);
  assert.notEqual(row("create").goal,run.editorVersion.goal);
  for(const patch of [{private:true},{demo:true},{restored:true},{quiet:true},{text:"synthetic-secret"}]){
    const result=await send({...create,...patch});
    assert.ok(!result.session&&!result.editorVersion);
    assert.equal(row("create"),undefined);
  }
});

test("A2 / E 资源保留后拒绝再撤销，恢复真实的原偏好且不推断任务满意",async t=>{
  const {send,row,service}=fixture(t);
  const key=randomUUID();
  const plan=await send({action:"resources",key,kind:"compare",text:"图表 合成筛选条件"});
  const event=event=>send({action:"resourceOutcome",session:plan.session,id:plan.items[0].id,event});
  const first=row("resources");
  assert.equal(first.revision,1);
  assert.equal((await event("keep")).recorded,true);
  assert.equal(row("resources").revision,2);
  assert.equal(row("resources").experience,"kept");
  assert.equal((await event("dismiss")).recorded,true);
  assert.equal(row("resources").experience,"dismissed");
  const restored=await event("undo");
  assert.ok(restored.recorded&&restored.kept&&!restored.dismissed);
  assert.equal(row("resources").experience,"kept");
  assert.equal(row("resources").goal,first.goal);
  assert.equal(row("resources").revision,4);
  assert.equal(row("resources").outcome,"unknown");
  assert.equal((await event("undo")).recorded,false);
  assert.equal(row("resources").revision,4);
  service.leaveResources(key);
  assert.equal(row("resources"),undefined);
});

function project(t){
  const parent=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(parent,"dongbean-activity-"));
  t.after(()=>{
    assert.equal(fs.realpathSync.native(root),root);
    assert.equal(path.dirname(root),parent);
    assert.match(path.basename(root),/^dongbean-activity-[\w-]{6}$/);
    assert.ok(!fs.lstatSync(root).isSymbolicLink());
    fs.rmSync(root,{recursive:true,maxRetries:3});
  });
  for(const dir of ["left","right"]){
    const base=path.join(root,dir,"same-label");
    fs.mkdirSync(base,{recursive:true});
    for(const name of ["first.md","second.md"])fs.writeFileSync(path.join(base,name),"synthetic-"+name);
  }
  return dir=>path.join(root,dir,"same-label");
}

test("U6 / R2 / R6 / S 同名目录、复选、顺序、重开、关闭、失效按真实主机授权隔离",async t=>{
  const location=project(t),ipc=new Map(),entry="file:///fixture/index.html";
  const {service}=fixture(t),projectRead=require("../electron/projectRead.cjs");
  let choice,now=Date.now();
  const wc=Object.assign(new EventEmitter(),{getURL:()=>entry,isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{webContents:wc,isDestroyed:()=>false,isVisible:()=>true,isFocused:()=>true});
  const root=path.resolve("synthetic-root");
  const modules={
    "node:crypto":require("node:crypto"),"node:path":path,
    "node:fs":{existsSync:()=>false,realpathSync:{native:file=>file},lstatSync(file){
      if(file===root||root.startsWith(file+path.sep))return {isDirectory:()=>true,isSymbolicLink:()=>false};
      throw Object.assign(Error("not present"),{code:"ENOENT"});
    }},
    "./projectRead.cjs":{createReader:dialog=>projectRead.createReader(dialog,()=>now)},
    "./modelBridge.cjs":require("../electron/modelBridge.cjs"),
    "serviceAgent.cjs":{createServiceAgent:()=>service},
    "feedbackCenter.cjs":{privateText}
  };
  const source={exports:{}},filename=require.resolve("../electron/companion.cjs");
  new Function("module","require","__dirname",fs.readFileSync(filename,"utf8"))(source,id=>{
    const key=path.isAbsolute(id)?path.basename(id):id;
    if(!Object.hasOwn(modules,key))throw Error("unexpected dependency: "+key);
    return modules[key];
  },path.dirname(filename));
  const desktop=source.exports.installCompanion({
    app:{isPackaged:false,getPath:()=>root},safeStorage:{isEncryptionAvailable:()=>false},
    ipcMain:{handle:(key,fn)=>ipc.set(key,fn)},
    dialog:{showOpenDialog:async()=>({canceled:!choice,filePaths:choice?[location(choice)]:[]})}
  });
  t.after(()=>desktop.close());
  desktop.bind(win,entry);
  const call=(op,data)=>ipc.get("dongbean:engine")({sender:wc,senderFrame:wc.mainFrame},{op,...data},"notice-v1");
  const pick=dir=>{choice=dir;return call("pickFolder")};
  const read=(item,names)=>call("readFiles",{sessionId:item.sessionId,names});
  const close=item=>call("closeFolder",{sessionId:item.sessionId});
  const last=()=>service.activity().at(-1);
  assert.equal(await pick(null),null);
  assert.deepEqual(service.activity(),[]);
  const a=await pick("left"),first=last();
  assert.deepEqual(Object.keys(a).sort(),["files","label","sessionId"]);
  assert.equal(first.revision,1);
  assert.equal(first.execution,"observed");
  const b=await pick("right"),second=last();
  assert.equal(a.label,b.label);
  assert.notEqual(first.goal,second.goal);
  const files=["first.md","second.md"];
  const response=await read(a,files);
  assert.deepEqual(Object.keys(response).sort(),["name","text"]);
  assert.equal(last().goal,first.goal);
  assert.equal(last().revision,2);
  await read(a,files);
  assert.equal(last().revision,2);
  assert.equal(last().intent,"resume");
  await read(a,files.slice().reverse());
  assert.equal(last().revision,3);
  assert.equal(last().intent,"revise");
  await read(b,[files[0]]);
  assert.equal(last().goal,second.goal);
  assert.equal(last().revision,2);
  const trace=JSON.stringify(service.activity());
  assert.ok(![a.sessionId,b.sessionId,...files,"same-label","synthetic-","owner","text"].some(v=>trace.includes(v)));
  assert.equal((await read(a,["missing.md"])).dongBeanRefusal,true);
  assert.equal(JSON.stringify(service.activity()),trace);
  assert.equal(await close(a),true);
  assert.deepEqual(service.activity().map(r=>r.goal),[second.goal]);
  assert.equal((await read(a,files)).dongBeanRefusal,true);
  const c=await pick("left");
  assert.notEqual(c.sessionId,a.sessionId);
  assert.notEqual(last().goal,first.goal);
  now+=15*60*1000;
  assert.deepEqual(service.activity(),[]);
  assert.equal((await read(c,files)).dongBeanRefusal,true);
  await pick("right");
  desktop.privacy(true);
  assert.deepEqual(service.activity(),[]);
  assert.equal((await pick("left")).dongBeanRefusal,true);
});

test("N3 / W 空白转写、取消本机对话及授权关闭后的迟到结果没有交付证据",async t=>{
  const {service}=fixture(t);
  const open=()=>{},allowed=()=>false;
  await service.application("voice",async()=>"",open,allowed);
  await service.application("native",async()=>null,open,allowed);
  assert.deepEqual(service.activity(),[]);
  const late=Promise.withResolvers(),began=Promise.withResolvers();
  const owner={current:true,revision:1};
  const pending=service.application("readFiles",async()=>{began.resolve();return late.promise;},
    open,allowed,()=>({owner,revision:1}));
  await began.promise;
  owner.current=false;late.resolve({text:"synthetic"});
  await assert.rejects(pending,/目录授权/);
  assert.deepEqual(service.activity(),[]);
  await service.application("voice",async()=>"synthetic",open,allowed);
  const event=service.activity()[0];
  assert.equal(event.outcome,"unknown");
  assert.equal(event.execution,"observed");
  assert.equal(event.revision,undefined);
  assert.ok(!JSON.stringify(event).includes("synthetic"));
});
