"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {buildWindows}=require("../electron/buildWindowsV5.cjs");
const {createWindows}=require("../electron/windowsV5.cjs");

test("window API has no implicit current window, arbitrary handles or launch arguments",async()=>{
  const w=createWindows();
  for(const filter of [{pid:-1},{pid:"123"},{pid:0},{pid:1.2},{pid:2147483648},{hwnd:123},{path:"cmd.exe"},{command:"anything"}])
    await assert.rejects(w.list(filter));
  await assert.rejects(w.grant("123",["read"]));
  await assert.rejects(w.inspect(123));
  await assert.rejects(w.prepare({window:"123",control:"anything",action:"read"}));
  await assert.rejects(w.prepare({window:"123",control:"anything",action:"invoke",command:"anything"}));
  w.close();
  await assert.rejects(w.list(),/关闭/);
});

test("cancel before launch and stop immediately",async()=>{
  const w=createWindows();
  const abort=new AbortController();
  abort.abort();
  await assert.rejects(w.list({pid:process.pid},abort.signal),/取消/);
  w.close();w.close();
});

test("real helper restricts enumeration to test PID, rejects changes to its binary and sidecar",
  {skip:process.platform!=="win32"},async()=>{
    const out=fs.mkdtempSync(path.join(os.tmpdir(),"dongbean-win-"));
    const helper=path.join(out,"windowsV5.exe"),checksum=path.join(out,"windowsV5.sha256"),moduleFile=path.join(out,"windowsV5.cjs");
    try{
      buildWindows(out);
      fs.copyFileSync(require.resolve("../electron/windowsV5.cjs"),moduleFile);
      const w=require(moduleFile).createWindows();
      assert.deepEqual(await w.list({pid:process.pid}),[]);
      const digest=fs.readFileSync(checksum);
      fs.writeFileSync(checksum,"0".repeat(64));
      await assert.rejects(w.list({pid:process.pid}),/校验失败/);
      fs.writeFileSync(checksum,digest);
      fs.appendFileSync(helper,"corrupt");
      await assert.rejects(w.list({pid:process.pid}),/校验失败/);
      w.close();
    }finally{
      for(const file of [helper,checksum,moduleFile])if(fs.existsSync(file))fs.unlinkSync(file);
      fs.rmdirSync(out);
    }
  }
);

// Stub only the native process at the private transport boundary. Real desktop
// coverage lives in verify-windows.cjs and is never launched by the test runner.
function fixture(options={}){
  const source=fs.readFileSync(require.resolve("../electron/windowsV5.cjs"),"utf8");
  const {compileFunction}=require("node:vm");
  const bytes=Buffer.from("test");
  const sum=require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  const calls=[],row={app:options.app||"sample.exe",title:"Sample",pid:53,hwnd:9,identity:"a".repeat(64)};
  const control={id:"b".repeat(64),type:"Edit",name:"Edit @3,4",actions:["read","write"],...options.control};
  let changed=false;
  function invoke(opts){
    calls.push(opts);
    switch(opts.op){
      case "list":return [row];
      case "grant":return changed?false:{programKey:options.key??"d".repeat(64)};
      case "inspect":return options.inspect?options.inspect(opts,control):{controls:[control],page:opts.page,more:false,truncated:false};
      case "prepare":return {stamp:"c".repeat(64)};
      case "run":return options.reply?options.reply(opts):opts.action==="read"?{text:"sample"}:{done:true};
    }
    throw Error("unknown op");
  }
  function spawn(file,args,options){
    assert.equal(options.shell,false);
    assert.equal(options.windowsHide,true);
    assert.deepEqual(args,[]);
    const {PassThrough}=require("node:stream");
    const child=new (require("node:events").EventEmitter)();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.kill=()=>{};
    child.stdin.on("data",buf=>{
      const value=invoke(JSON.parse(buf));
      setImmediate(()=>{
        child.stdout.write(JSON.stringify({ok:true,value}));
        child.emit("close",0);
      });
    });
    return child;
  }
  const stub=id=>{
    if(id==="node:child_process")return {spawn};
    if(id==="node:fs")return {
      lstatSync:()=>({isDirectory:()=>true,isFile:()=>true,nlink:1,size:4}),existsSync:()=>false,
      realpathSync:{native:file=>file===__dirname?"C:/engine":file},readFileSync:file=>file.endsWith(".exe")?bytes:Buffer.from(sum)
    };
    return require(id);
  };
  const mod={};
  compileFunction(source,["module","require","__dirname","process"])(mod,stub,__dirname,{platform:"win32"});
  const w=mod.exports.createWindows({isOpenGui:options.isOpenGui});
  async function choose(){
    const [entry]=await w.list({pid:53});
    assert.deepEqual(Object.keys(entry),["id","app","pid","title"]);
    return entry.id;
  }
  async function start(actions){
    const id=await choose();
    await w.grant(id,actions);
    const result=await w.inspect(id);
    return {id,result,field:{window:id,control:result.controls[0].id}};
  }
  return {w,choose,start,calls,change(){changed=true}};
}

test("selection and grant are distinct, stale window cannot be approved",async()=>{
  const {w,choose,change}=fixture();
  const id=await choose();
  await assert.rejects(w.inspect(id));
  for(const actions of [[],["run"],["write","write"],["read","copy"],new Array(1)])await assert.rejects(w.grant(id,actions));
  change();
  await assert.rejects(w.grant(id,["write"]));
  await assert.rejects(w.inspect(id));
  w.close();
});

test("write-only grants do not expose a value or an internal state stamp",async()=>{
  const {w,start,calls}=fixture();
  const {result,field,id}=await start(["write"]);
  assert.deepEqual(result.controls[0].actions,["write"]);
  result.controls[0].actions.push("read");
  await assert.rejects(w.prepare({...field,action:"read"}));
  await assert.rejects(w.grant(id,["read"]));
  for(const text of ["\ud800","\0","\u202e","A".repeat(4001),undefined])await assert.rejects(w.prepare({...field,action:"write",text}));
  const source={...field,action:"write",text:"approved"};
  const p=await w.prepare(source);
  source.text="changed";
  assert.equal(p.preview.text,"approved");
  assert.deepEqual(Object.keys(p.preview).sort(),["app","pid","title","name","control","action","text","type"].sort());
  assert(!calls.some(x=>x.op==="run"));
  await p.run();
  assert.equal(calls.at(-1).text,"approved");
  await assert.rejects(p.run());
  w.close();
});

test("one window cannot inherit the previous grant, including an outstanding proposal",async()=>{
  const {w,start,choose}=fixture();
  const {id,field}=await start(["write"]);
  const p=await w.prepare({...field,action:"write",text:"abc"});
  const next=await choose();
  await w.grant(next,["read"]);
  await assert.rejects(w.inspect(id));
  await assert.rejects(p.run());
  assert.deepEqual((await w.inspect(next)).controls[0].actions,["read"]);
  w.close();
});

test("commands cannot be replayed, escalated, mixed across sessions or raced",async()=>{
  const {w,start,calls}=fixture();
  const {field,id}=await start(["read"]);
  await assert.rejects(w.prepare({...field,action:"write",text:"abc"}));
  await assert.rejects(w.prepare({...field,action:"read",text:"abc"}));
  await assert.rejects(w.prepare({...field,action:"read",control:"d".repeat(64)}));
  const other=fixture();
  await assert.rejects(other.w.prepare({...field,action:"read"}));
  const first=await w.prepare({...field,action:"read"}),second=await w.prepare({...field,action:"read"});
  const responses=await Promise.allSettled([first.run(),second.run()]);
  assert.deepEqual(responses.map(r=>r.status),["fulfilled","rejected"]);
  assert.equal(responses[0].value.text,"sample");
  const third=await w.prepare({...field,action:"read"});
  w.revoke(id);
  await assert.rejects(third.run());
  assert.equal(calls.filter(x=>x.op==="run").length,1);
  w.close();other.w.close();
});

test("an aborted preview or confirmation never reaches the target",async()=>{
  const {w,start,calls}=fixture();
  const {field}=await start(["read"]);
  const signal=new AbortController();
  const p=await w.prepare({...field,action:"read"},signal.signal);
  signal.abort();
  await assert.rejects(p.run());
  await assert.rejects(w.prepare({...field,action:"read"},signal.signal));
  const next=await w.prepare({...field,action:"read"});
  await assert.rejects(next.run(signal.signal));
  assert.equal(calls.filter(x=>x.op==="run").length,0);
  w.close();
});

test("page and selection are independent grants; page cannot change after approval",async()=>{
  const {w,start,calls}=fixture({
    control:{actions:["write","read","readSelection","readPage"]},
    reply:({page})=>({text:"excerpt",page,more:page<63,other:"drop"})
  });
  try{
    const {field,result}=await start(["readPage"]);
    assert.deepEqual(calls.at(-1).allowed,["readPage"]);
    assert.deepEqual(result.controls[0].actions,["readPage"]);
    for(const action of ["read","write","readSelection"])
      await assert.rejects(w.prepare({...field,action}));
    const request={...field,action:"readPage"};
    await assert.rejects(w.prepare(request));
    for(const page of [-1,64,0.5,null,"0",undefined,NaN,Infinity])
      await assert.rejects(w.prepare({...request,page}));
    for(const extra of [{text:undefined},{limit:999},{path:"a.txt"},{offset:2}])
      await assert.rejects(w.prepare({...request,page:0,...extra}));
    assert.equal(calls.filter(c=>c.op==="prepare").length,0);
    request.page=0;
    const p=await w.prepare(request);
    request.page=40;
    assert.equal(p.preview.page,0);assert.equal(p.preview.action,"readPage");
    assert(Object.isFrozen(p.preview));assert(!("text" in p.preview));
    assert.deepEqual(await p.run(),{app:"sample.exe",pid:53,action:"readPage",page:0,text:"excerpt",more:true});
    assert.equal(calls.at(-1).page,0);
    const last=await (await w.prepare({...request,page:63})).run();
    assert.equal(last.more,false);
  }finally{w.close()}
});

test("invalid provider results are not forwarded to downstream software",async()=>{
  let response;
  const actions=["readSelection","readPage","readState"];
  const {w,start}=fixture({control:{actions},reply:()=>response});
  try{
    const {field}=await start(actions);
    const run=async(action,value)=>{
      response=value;
      return (await w.prepare({...field,action,...(action==="readPage"?{page:63}:{})})).run();
    };
    for(const val of [{},{text:""},{text:"\udfff"},{text:"x\0y"},{text:"x".repeat(4001)}])
      await assert.rejects(run("readSelection",val));
    for(const val of [{text:"x",page:0,more:false},{text:"x",page:63,more:true},{text:"x",page:63}])
      await assert.rejects(run("readPage",val));
    for(const state of [{},{value:null},{value:1},{minimum:1,value:11,maximum:10},{vertical:10},
      {vertical:-1},{horizontalView:101},{selected:"no"},
      {expansion:"maybe"},{toggle:false},{selected:true,text:"secret"}])
      await assert.rejects(run("readState",{state}));
    const state={minimum:1,maximum:10,value:4};
    assert.deepEqual(await run("readState",{state,text:"omit"}),{app:"sample.exe",pid:53,action:"readState",state});
    assert.deepEqual(await run("readSelection",{text:"范围",other:"omit"}),{app:"sample.exe",pid:53,action:"readSelection",text:"范围"});
  }finally{w.close()}
});

test("scroll and tree grants do not authorize clicks or writes; one-shot and revocable",async()=>{
  for(const action of ["scrollDown","scrollUp","scrollLeft","scrollRight","expand","collapse"]){
    const {w,start,calls}=fixture({control:{type:"TreeItem",actions:[action,"invoke","select","readState"]}});
    try{
      const {id,field}=await start([action]);
      for(const bad of [{action:"invoke"},{action:"select"},{action:"readState"},{action:"write",text:"x"},
        {action,text:"x"},{action,page:2},{action,amount:12},{action,x:5,y:7}])
        await assert.rejects(w.prepare({...field,...bad}));
      const request={...field,action};
      const p=await w.prepare(request);
      assert.equal(p.preview.action,action);
      await p.run();await assert.rejects(p.run());
      const revoked=await w.prepare(request);
      w.revoke(id);
      await assert.rejects(revoked.run());
      assert.equal(calls.filter(c=>c.op==="run").length,1);
    }finally{w.close()}
  }
});

test("catalog paging and literal filters remain scoped to the window and grant; previous inspections expire",async()=>{
  const {w,choose,calls}=fixture({inspect:({page,query},item)=>{
    const controls=Array.from({length:page===0?80:1},(_,i)=>({...item,id:(80*page+i+1).toString(16).padStart(64,"0")}));
    return {controls:query?controls.slice(0,1):controls,page,more:page===0&&!query,truncated:page===9};
  }});
  try{
    const id=await choose();
    await w.grant(id,["read"]);
    for(const filter of [{page:10},{page:-1},{page:1.5},{page:"1"},{query:"\n"},{query:"x".repeat(129)},
      {query:"\u202e"},{action:"write"},{type:"Password"},{pid:53},{limit:100},{pattern:"*"}])
      await assert.rejects(w.inspect(id,undefined,filter));
    assert(!calls.some(c=>c.op==="inspect"));
    const first=await w.inspect(id);assert(first.more);assert.equal(first.controls.length,80);
    const request={window:id,control:first.controls[0].id,action:"read"};
    const pending=await w.prepare(request);
    const second=await w.inspect(id,undefined,{page:1});
    assert(!second.more);assert.equal(second.controls.length,1);
    await assert.rejects(pending.run());await assert.rejects(w.prepare(request));
    const filter={type:"Edit",action:"read",page:9,query:"@3"};
    const last=await w.inspect(id,undefined,filter);
    assert(last.truncated&&!last.more);assert.equal(last.page,9);
    for(const [key,val] of Object.entries(filter))assert.equal(calls.at(-1)[key],val);
    assert(!calls.some(c=>c.op==="run"));
  }finally{w.close()}
});

test("grid reads freeze bounded coordinates, reject malformed cells, and never imply other actions",async()=>{
  let text="Name\tValue\nA\t42";
  const {w,start,calls}=fixture({control:{type:"DataGrid",actions:["readGrid","readState","readVisible","select"]},
    reply:p=>p.action==="readState"?{state:{rows:12,columns:4}}:{text}});
  try{
    const {field}=await start(["readGrid","readState"]);
    const grid={row:0,column:1,rows:2,columns:2};
    const req={...field,action:"readGrid",grid};
    for(const value of [undefined,{},[],{...grid,row:9999},{...grid,column:-1},{...grid,rows:9},
      {...grid,columns:0},{...grid,row:"2"},{...grid,column:1.2},{...grid,output:"file.csv"}])
      await assert.rejects(w.prepare({...req,grid:value}));
    for(const action of ["readVisible","select"])await assert.rejects(w.prepare({...field,action}));
    assert(!calls.some(c=>c.op==="prepare"));
    const p=await w.prepare(req);
    assert(!JSON.stringify(p.preview).includes("Name"));
    grid.column=0;assert(Object.isFrozen(p.preview.grid));
    assert.equal(p.preview.grid.column,1);
    assert.equal((await p.run()).text,text);
    assert.equal(calls.at(-1).grid.column,1);await assert.rejects(p.run());
    const state=await (await w.prepare({...field,action:"readState"})).run();
    assert.deepEqual(state.state,{rows:12,columns:4});
    for(text of ["only one cell","one\nline","A\tB\nC","a\tb\nc\td\te","a\tb\nc\td\r","a\tb\nc\t\u202e","A\tB\nC\t"+"x".repeat(513)])
      await assert.rejects((await w.prepare(req)).run());
  }finally{w.close()}
});

test("value and positional actions are finite, bounded, separate and one-shot",async()=>{
  for(const action of ["setRange","scrollVertical","scrollHorizontal"]){
    const {w,start,calls}=fixture({control:{type:"Slider",actions:[action,"readState"]}});
    try{
      const {field}=await start([action]);
      const req={...field,action};
      const bad=[NaN,Infinity,"3",undefined,null,2**54,...(action==="setRange"?[]:[-0.2,100.01])];
      for(const value of bad)await assert.rejects(w.prepare({...req,value}));
      await assert.rejects(w.prepare({...field,action:"readState"}));
      for(const extra of [{text:"x"},{grid:{}},{page:1},{x:0,y:0},{query:"a"}])
        await assert.rejects(w.prepare({...req,value:77,...extra}));
      assert(!calls.some(c=>c.op==="prepare"));
      req.value=action==="setRange"?-1.5:23.5;
      const p=await w.prepare(req);req.value=1;
      const result=await p.run();assert(!("state" in result));assert.equal(calls.at(-1).value,p.preview.value);
      await assert.rejects(p.run());
    }finally{w.close()}
  }
});

test("selectText and literal matches use separate grants, exact text and valid output lines",async()=>{
  for(const action of ["selectText","readMatches","readVisible","readSelected"]){
    let text="abc\nabc xyz";
    const actions=["read","selectText","readMatches","readVisible","readSelected","readSelection"];
    const {w,start,calls}=fixture({control:{actions},reply:()=>action==="selectText"?{done:true,text:"private"}:{text}});
    try{
      const {field}=await start([action]);
      const req={...field,action};
      for(const other of actions.filter(a=>a!==action))await assert.rejects(w.prepare({...field,action:other}));
      const query=["selectText","readMatches"].includes(action);
      for(const wrong of [undefined,"",0,"x".repeat(129),"a\nb","a\tb","\u202e"," \r","\ud800",...(query?[]:["abc"])])
        await assert.rejects(w.prepare({...req,query:wrong}));
      if(query)req.query="abc";
      assert(!calls.some(c=>c.op==="prepare"));
      const p=await w.prepare(req);assert.deepEqual(p.preview.query,req.query);
      assert(!JSON.stringify(p.preview).includes("xyz"));
      const response=await p.run();
      if(action==="selectText"){assert(!("text" in response));continue}
      assert.equal(response.text,text);
      for(text of ["","xxx\n","x".repeat(4001),...(query?["abc\nprivate"]:["\tABC","x\u202e","y".repeat(81)])])
        await assert.rejects((await w.prepare(req)).run());
    }finally{w.close()}
  }
});

test("program identity is validated on grant and omitted from controls and action previews",async()=>{
  for(const key of ["sample.exe","A".repeat(63),"QQ".repeat(32),false]){
    const {w,choose}=fixture({key});
    try{await assert.rejects(w.grant(await choose(),["read"]))}finally{w.close()}
  }
  const {w,choose}=fixture();
  try{
    const id=await choose();
    const grant=await w.grant(id,["read"]);
    assert.equal(grant.programKey,"d".repeat(64));
    const view=await w.inspect(id);
    const plan=await w.prepare({window:id,control:view.controls[0].id,action:"read"});
    assert(!JSON.stringify([view,plan.preview,await plan.run()]).includes(grant.programKey));
  }finally{w.close()}
});

test("the generated form exception requires live process and file identity, never an action flag",async()=>{
  let verified=true;
  for(const [app,isOpenGui,open] of [["sample.exe",()=>true,false],["program.exe",undefined,false],
    ["program.exe",()=>1,false],["program.exe",(pid,key)=>verified&&pid===53&&key==="d".repeat(64),true]]){
    const {w,start,calls}=fixture({app,isOpenGui});
    try{
      const {field}=await start(["write"]);
      assert.equal(calls.at(-1).openGui,open);
      const req={...field,action:"write",text:"synthetic"};
      await assert.rejects(w.prepare({...req,openGui:true}));
      const p=await w.prepare(req);
      assert.equal(calls.at(-1).openGui,open);
      assert(!("openGui" in p.preview));
      if(open){
        verified=false;
        await assert.rejects(p.run());assert(!calls.some(c=>c.op==="run"));
      }
    }finally{w.close()}
  }
});

test("layout, check and list upgrades are separate permissions without coordinates or extra fields",async()=>{
  for(const [type,actions] of [
    ["Window",["layoutLeft","layoutRight","layoutCenter","maximize","restore"]],
    ["ListItem",["addSelection","removeSelection"]],["CheckBox",["checkOn","checkOff"]]
  ])for(const action of actions){
    const {w,start,calls}=fixture({control:{type,actions:[...actions,"readValue"]}});
    try{
      const {field}=await start([action]);
      for(const other of actions.filter(a=>a!==action))await assert.rejects(w.prepare({...field,action:other}));
      await assert.rejects(w.prepare({...field,action:"readValue"}));
      const req={...field,action};
      for(const extra of [{x:1},{value:0},{text:"any"},{query:"foo"}])await assert.rejects(w.prepare({...req,...extra}));
      assert(!calls.some(c=>c.op==="prepare"));
      const stale=await w.prepare(req),plan=await w.prepare(req);
      assert.equal((await plan.run()).action,action);
      await assert.rejects(plan.run());
      if(type==="Window"){
        await assert.rejects(stale.run());
        await assert.rejects(w.prepare(req));
      }
    }finally{w.close()}
  }
});

test("combo reads and exact selection are independent and reject malformed replies",async()=>{
  const actions=["chooseOption","readOptions","readValue"];
  for(const action of actions){
    let text="Hours\nMinutes";
    const {w,start,calls}=fixture({control:{type:"ComboBox",actions},
      reply:()=>action==="chooseOption"?{done:true,text}:{text}});
    try{
      const {field}=await start([action]);
      for(const other of actions.filter(a=>a!==action))await assert.rejects(w.prepare({...field,action:other}));
      const req={...field,action};
      for(const query of [undefined,"",1,"x\ny","\u202e","a".repeat(129)])await assert.rejects(w.prepare({...req,query}));
      if(action==="chooseOption")req.query="Hours";
      const plan=await w.prepare(req);
      if(action==="chooseOption"){
        req.query="Minutes";
        assert.equal(plan.preview.query,"Hours");
        assert(!("text" in await plan.run()));assert.equal(calls.at(-1).query,"Hours");
      }else{
        assert.equal((await plan.run()).text,text);
        for(text of [42,"x\0y","a".repeat(4001),...(action==="readOptions"?["","a\n","a\tb","a".repeat(81)]:[])])
          await assert.rejects((await w.prepare(req)).run());
      }
    }finally{w.close()}
  }
});

test("openEngine keeps partial reads, state and window transfer approvals separate",async t=>{
  // Plug the native transport fixture into a freshly compiled engine, keeping
  // the actual JS permission checker, desk dispatcher and host approvals.
  const root=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(root,"dongbean-win-engine-"));
  let engine;
  t.after(()=>{
    engine?.close();
    assert.equal(fs.realpathSync.native(dir),dir);assert.equal(path.dirname(dir),root);
    assert.match(path.basename(dir),/^dongbean-win-engine-[\w-]{6}$/);
    fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:100});
  });
  await require("./compile-engine.cjs").compile(dir);
  const actions=["readPage","readSelection","readState","write","scrollDown","readVisible","readSelected",
    "readGrid","readMatches","selectText","setRange","scrollVertical","scrollHorizontal"];
  const {w,calls}=fixture({control:{actions:[...actions,"read"]},reply:req=>{
    if(req.action==="readPage")return {text:"page-"+req.page,page:req.page,more:true};
    if(req.action==="readSelection")return {text:"selection-08"};
    if(req.action==="readGrid")return {text:"A\t42\nB\t84"};
    if(req.action==="readSelected")return {text:"Row 2"};
    if(req.action==="readVisible")return {text:"Row 1\nRow 2"};
    if(req.action==="readMatches")return {text:"Trial 19"};
    if(req.action==="readState")return {state:{vertical:30,verticalView:15}};
    return {done:true};
  }});
  require(path.join(dir,"windowsV5.cjs")).createWindows=()=>w;
  let permit=true;
  const approvals=[];
  engine=require(path.join(dir,"engine.cjs")).openEngine({
    vault:{directory:fs.mkdtempSync(path.join(dir,"vault-")),password:require("node:crypto").randomUUID()},
    desktop:true,approveDesktop:async(kind,preview)=>{approvals.push({kind,preview});return permit}
  });
  const run=(op,req={})=>engine.dispatch({op,...req});
  const confirm=({token})=>run("confirm",{token});
  const allow=async(op,req)=>confirm(await run(op,req));
  const writes=()=>calls.filter(c=>c.op==="run"&&c.action==="write");
  const [{id}]=await run("windowList",{pid:53});
  await allow("windowGrant",{id,actions});
  const [field]=(await run("windowInspect",{id})).controls;
  assert.deepEqual(field.actions,actions);
  const target={window:id,control:field.id};
  const filter={id,type:"Edit",action:"readMatches",query:"Edit",page:0};
  await run("windowInspect",filter);
  for(const k of ["type","action","query","page"])assert.equal(calls.at(-1)[k],filter[k]);
  for(const bad of [{action:"read"},{query:"\n"},{type:"Script"},{page:10}])await assert.rejects(run("windowInspect",{...filter,...bad}));
  const page={...target,action:"readPage",page:2};
  const selection={...target,action:"readSelection"};
  const state={...target,action:"readState"};
  for(const invalid of [{...target,action:"read"},{...target,action:"readPage"},{...page,page:-1},
    {...page,page:64},{...page,page:"1"},{...page,text:"bad"},{...selection,page:0},{...state,page:1},
    {...selection,command:"bad"},{...target,action:"scrollDown",amount:2},
    {...target,action:"readMatches",query:"\n"},{...target,action:"readVisible",grid:{}},
    {...target,action:"readGrid",grid:{row:9999,column:3,rows:2,columns:2}}]){
    await assert.rejects(run("windowAction",invalid));
    await assert.rejects(run("desktopTransfer",{source:invalid}));
  }
  for(const source of [target,state,{...target,action:"scrollDown"},{...target,action:"write"},
    {text:"X",action:"readSelection"},{text:"X",page:0}])
    await assert.rejects(run("desktopTransfer",{source}));
  assert(!calls.some(c=>c.op==="prepare"));
  const prepared=await run("windowAction",page);
  assert.equal(prepared.preview.page,2);assert.equal(prepared.preview.action,"readPage");
  assert(!JSON.stringify(prepared).includes("page-2"));
  permit=false;await assert.rejects(confirm(prepared),/取消/);permit=true;
  assert(!calls.some(c=>c.op==="run"));
  const first=await allow("windowAction",page);
  assert.equal(first.page,2);assert.equal(first.text,"page-2");assert(first.more);
  const observed=await allow("windowAction",state);
  assert.deepEqual(observed.state,{vertical:30,verticalView:15});
  assert.equal(observed.ref,undefined);assert.equal(observed.text,undefined);
  assert.equal((await allow("windowAction",selection)).text,"selection-08");
  assert.equal((await allow("windowAction",{...target,action:"scrollDown"})).action,"scrollDown");
  for(const source of [selection,page]){
    const start=await run("desktopTransfer",{source,to:target,steps:["upper"]});
    assert.equal(start.kind,"windowRead");assert.equal(start.preview.action,source.action);
    assert.equal(start.preview.page,source.page);assert(!start.preview.input);
    const count=writes().length;
    const deliver=await confirm(start);
    assert.equal(deliver.kind,"desktopTransfer");
    assert.equal(deliver.preview.from.action,source.action);
    assert.equal(deliver.preview.from.page,source.page);
    if(source===page)assert.equal(deliver.preview.from.more,true);
    const output=source===page?"PAGE-2":"SELECTION-08";
    assert.equal(deliver.preview.text,output);assert.equal(deliver.preview.to.text,output);
    assert.equal(writes().length,count);
    assert.equal((await confirm(deliver)).text,output);
    assert.equal(writes().at(-1).text,output);
    assert.deepEqual(approvals.slice(-2).map(a=>a.kind),["windowRead","desktopTransfer"]);
    await assert.rejects(confirm(deliver));
  }
  const grid={row:0,column:0,rows:2,columns:2};
  for(const [item,result] of [
    [{action:"readGrid",grid},"A\t42\nB\t84"],
    [{action:"readVisible"},"Row 1\nRow 2"],
    [{action:"readSelected"},"Row 2"],
    [{action:"readMatches",query:"Trial"},"Trial 19"]
  ]){
    const start=await run("desktopTransfer",{source:{...target,...item},steps:["upper"]});
    assert.equal(start.kind,"windowRead");
    for(const [key,val] of Object.entries(item))assert.deepEqual(start.preview[key],val);
    assert(!("text" in start.preview));
    const delivery=await confirm(start);
    assert.equal(delivery.preview.input,result);
    assert.equal((await confirm(delivery)).text,result.toUpperCase());
  }
  for(const [action,key,value] of [["setRange","value",3],["scrollVertical","value",57.5],["scrollHorizontal","value",0],
    ["selectText","query","Trial"]]){
    const item={...target,action,[key]:value};
    await assert.rejects(run("desktopTransfer",{source:item}));
    const step=await run("windowAction",item);
    assert.equal(step.preview[key],value);
    permit=false;await assert.rejects(confirm(step),/取消/);permit=true;
    assert(!calls.some(c=>c.op==="run"&&c.action===action));
    assert.equal((await allow("windowAction",item)).action,action);
  }
  const seq=await run("windowSequence",{actions:[{...target,action:"selectText",query:"08"},selection]});
  const next=await confirm(seq);
  assert.equal(next.completed,1);assert.equal(next.result.action,"selectText");assert(next.token);
  assert.equal((await confirm(next)).result.text,"selection-08");
  const pending=await allow("desktopTransfer",{source:page,to:target});
  await run("windowRevoke",{id});
  await assert.rejects(confirm(pending));
  await assert.rejects(run("windowAction",state));
  await assert.rejects(run("desktopTransfer",{source:selection}));
  assert.equal(writes().length,2);
});
