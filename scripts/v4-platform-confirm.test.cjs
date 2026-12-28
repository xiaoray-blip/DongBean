"use strict";
// Exercise the real Electron approval callback and platform gateway together.
// All OS, model, user profile, document and UI dependencies stay in memory.
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const {EventEmitter}=require("node:events");
const {randomUUID}=require("node:crypto");
const {setImmediate:nextTurn}=require("node:timers/promises");

function load(name,modules){
  const file=require.resolve("../electron/"+name+".cjs");
  const target={exports:{}};
  new Function("module","require","__dirname",fs.readFileSync(file,"utf8"))(target,id=>{
    const key=path.isAbsolute(id)?path.basename(id):id;
    assert.ok(Object.hasOwn(modules,key),"unexpected dependency "+key);
    return modules[key];
  },path.dirname(file));
  return target.exports;
}
const platform=load("platformGateway",{
  "node:crypto":require("node:crypto"),
  "./core.cjs":{capabilities39:{read:{domain:"resources"},search:{domain:"resources"}}},
  "./feedbackCenter.cjs":require("../electron/feedbackCenter.cjs"),
  "./search22.cjs":{indexResources(){assert.fail("unexpected index build")}}
});

async function fixture(t,respond,{reader,application}={}){
  const ipc=new Map(),dialogs=[];
  const entry="file:///fixture/index.html",root=path.resolve("synthetic-root");
  const wc=Object.assign(new EventEmitter(),{getURL:()=>entry,isDestroyed:()=>false,mainFrame:{url:entry}});
  const win=Object.assign(new EventEmitter(),{webContents:wc,isDestroyed:()=>false,
    isVisible:()=>true,isMinimized:()=>false,isFocused:()=>true});
  let approval;
  const desktop=load("companion",{
    "node:crypto":require("node:crypto"),"node:path":path,
    "node:fs":{existsSync:()=>false,realpathSync:{native:file=>file},lstatSync(file){
      if(file===root||root.startsWith(file+path.sep))return {isDirectory:()=>true,isSymbolicLink:()=>false};
      throw Object.assign(Error("not present"),{code:"ENOENT"});
    }},
    "./projectRead.cjs":{createReader:()=>reader??{reset(){}}},
    "./modelBridge.cjs":require("../electron/modelBridge.cjs"),
    "serviceAgent.cjs":{createServiceAgent:()=>({handle:async()=>({ok:true}),reset(){},application})},
    "feedbackCenter.cjs":{privateText:()=>false},
    "engine.cjs":{openEngine(options){approval=options.approveDesktop;return {close(){}}}}
  }).installCompanion({
    app:{isPackaged:false,getPath:()=>root},safeStorage:{isEncryptionAvailable:()=>false},
    ipcMain:{handle:(key,fn)=>ipc.set(key,fn)},
    dialog:{showMessageBox:async(w,opts)=>{
      assert.equal(w,win);
      dialogs.push(opts);
      return respond(opts,dialogs.length);
    }}
  });
  t.after(()=>desktop.close());
  desktop.bind(win,entry);
  await ipc.get("dongbean:engine")({sender:wc,senderFrame:wc.mainFrame},
    {op:"serviceAgent",action:"platform",event:"catalog",taskId:randomUUID()},"notice-v1");
  assert.equal(typeof approval,"function");
  const world={skills:[],resources:[{id:"sample",name:"SYNTHETIC",text:"example only"}],boards:[]};
  const design={version:1,title:"合成模块",summary:"临时演示",fields:Array.from({length:16},(_,i)=>({
    id:"f"+i,label:"输入字段".repeat(9),type:"textarea",required:true
  })),steps:[{id:"s1",op:"local.join",label:"连接",from:Array.from({length:16},(_,i)=>"f"+i)}],
  views:[{id:"v",label:"输出",type:"text",from:"s1"}]};
  const saved={id:randomUUID(),design},data={platformModules:[saved]},writes=[];
  const gateway=platform.create({core:{snapshot:()=>({world,shelf:{flows:[]}}),revision:()=>1},data,
    allowed:()=>true,check(){},save(){writes.push(data.platformModules.length)},persistence:true,approve:approval});
  const start={
    async run(signal){
      const read=(await gateway.inventory({signal})).find(row=>row.op==="read");
      return gateway.run(read.id,["SYNTHETIC"],{signal});
    },
    plan:signal=>gateway.prompt("按行拆分",[{id:"local.split",permission:"local",available:true,
      label:"拆行",input:"text",output:"lines"}],signal),
    save:signal=>gateway.save(design,signal),
    forget:signal=>gateway.forget(saved.id,signal)
  };
  const pick=()=>ipc.get("dongbean:engine")({sender:wc,senderFrame:wc.mainFrame},{op:"pickFolder"},"notice-v1");
  return {dialogs,start,data,saved,writes,approval,wc,gateway,pick};
}

test("V6 目录选择已完成但交付被撤销时，只释放本轮未交付的目录",async t=>{
  const active=new Set(),closed=[];
  const reader={reset(){active.clear()},close(id){closed.push(id);return active.delete(id)},
    async pick(){const sessionId=randomUUID();active.add(sessionId);return {sessionId}}};
  let stop=false;
  const f=await fixture(t,assert.fail,{reader,async application(_,run){
    const value=await run(new AbortController().signal,assert.fail);
    if(stop)throw Error("本机操作已停止。");
    return value;
  }});
  const first=await f.pick();
  assert.equal(active.size,1);
  stop=true;
  assert.equal((await f.pick()).dongBeanRefusal,true);
  assert.deepEqual([...active],[first.sessionId]);
  assert.equal(closed.length,1);
});

for(const name of ["run","plan","save","forget"]){
  test("模块确认与当前操作共享中止信号，迟到的允许无效 · "+name,async t=>{
    const owner=new AbortController(),held=Promise.withResolvers();
    const f=await fixture(t,()=>held.promise);
    const result=assert.rejects(f.start[name](owner.signal),{name:"AbortError"});
    await nextTurn();
    assert.equal(f.dialogs.length,1);
    owner.abort();
    await result;
    held.resolve({response:1});
    await nextTurn();
    assert.equal(f.dialogs[0].signal,owner.signal);
    assert.equal(f.dialogs[0].signal.aborted,true);
    assert.equal(f.dialogs.length,1);
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.data.platformModules,[f.saved]);
  });
}
test("换页后即使旧窗口返回允许，也不得打开下一页或保存模块",async t=>{
  const held=Promise.withResolvers();
  const f=await fixture(t,()=>held.promise);
  const save=f.start.save(new AbortController().signal);
  await nextTurn();
  assert.equal(f.dialogs.length,1);
  f.wc.emit("did-start-navigation",{isMainFrame:true,isSameDocument:false});
  held.resolve({response:1});
  await assert.rejects(save,/取消/);
  assert.equal(f.dialogs.length,1);
  assert.deepEqual(f.writes,[]);
});
test("所有样例已经核对，仍可中止最后一页确认并关闭原生提示",async t=>{
  const owner=new AbortController();
  let closed=false;
  const f=await fixture(t,opts=>opts.buttons[1]==="继续核对"?{response:1}:new Promise(resolve=>{
    opts.signal?.addEventListener("abort",()=>{closed=true;resolve({response:0})},{once:true});
  }));
  const result=assert.rejects(f.start.save(owner.signal),{name:"AbortError"});
  await nextTurn();
  assert.ok(f.dialogs.length>=3);
  assert.equal(f.dialogs.at(-1).buttons[1],"仅本次允许");
  owner.abort();
  await result;
  assert.equal(closed,true);
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.data.platformModules,[f.saved]);
});
test("确认须通过每页并最终允许，中途取消只中止当前操作",async t=>{
  let denyAt=2;
  const f=await fixture(t,(_,n)=>({response:n===denyAt?0:1}));
  const owner=new AbortController();
  await assert.rejects(f.start.save(owner.signal),/取消/);
  assert.equal(f.dialogs.length,2);
  assert.deepEqual(f.writes,[]);
  denyAt=0;
  const signal=new AbortController().signal;
  const saved=await f.start.save(signal);
  assert.equal(saved.title,f.saved.design.title);
  assert.deepEqual(f.writes,[2]);
  const pages=f.dialogs.slice(2);
  assert.ok(pages.length>=3);
  for(const [n,opts] of pages.entries()){
    assert.equal(opts.signal,signal);
    assert.equal(opts.defaultId,0);
    assert.equal(opts.cancelId,0);
    assert.equal(opts.buttons[1],n===pages.length-1?"仅本次允许":"继续核对");
  }
  assert.equal(await f.start.run(signal),"example only");
  assert.equal(JSON.parse((await f.start.plan(signal)).user).goal,"按行拆分");
  assert.equal(await f.start.forget(signal),true);
  assert.deepEqual(f.writes,[2,1]);
  assert.deepEqual(f.data.platformModules.map(x=>x.id),[saved.id]);
});
test("已中止或缺失当前任务信号不能打开模块确认，独立授权流程不采用载荷信号",async t=>{
  const f=await fixture(t,()=>({response:1}));
  const signal=AbortSignal.abort();
  assert.equal(await f.approval("platformRun",{signal}),false);
  assert.equal(await f.approval("platformSave",{audit:["sample"]}),false);
  assert.equal(f.dialogs.length,0);
  assert.equal(await f.approval("feedbackConsent",{signal}),true);
  assert.equal(f.dialogs.length,1);
  assert.equal(f.dialogs[0].signal,undefined);
  assert.equal(f.dialogs[0].buttons[1],"授权并保存");
});

// Render only the production Library child with deterministic hook lifetimes
// and an in-memory window. The queue, protocol, task owner, permission checks,
// gateway and native approval callback all execute their production code.
const {buildSync,transformSync}=require("esbuild");
const runtime={exports:{}};
const bundle=buildSync({stdin:{resolveDir:path.resolve("src/lib/service"),
  contents:'export {createServiceAgent} from "../serviceAgent";export {isServiceControl} from "./cycle/ingress";'+
    'export * as bridgeWait from "../../platform/bridgeWait";'},
  bundle:true,write:false,format:"cjs",platform:"node",external:["*?worker&inline"]}).outputFiles[0].text;
new Function("module","exports","require",bundle)(runtime,runtime.exports,require);
function loadUI(file,imports={},window={},suffix=""){
  const text=fs.readFileSync(path.resolve("src/platform",file),"utf8");
  const m={exports:{}};
  const code=transformSync(text+suffix,{format:"cjs",loader:file.endsWith("x")?"tsx":"ts",jsx:"automatic"}).code;
  new Function("module","exports","require","window",code)(m,m.exports,id=>id==="react/jsx-runtime"?require(id):imports[id]??{},window);
  return m.exports;
}
function libraryHooks(){
  const hooks=[],effects=[];
  let index=0;
  const react={
    useState(initial){
      const slot=index++;
      if(!(slot in hooks))hooks[slot]=initial;
      return [hooks[slot],v=>hooks[slot]=typeof v==="function"?v(hooks[slot]):v];
    },
    useRef(initial){return hooks[index++]??={current:initial}},
    useEffect(fn){
      const slot=index++;
      if(!(slot in hooks)){hooks[slot]=fn;effects.push(fn)}
    }
  };
  const find=(node,key)=>{
    if(Array.isArray(node)){for(const n of node){const v=find(n,key);if(v)return v}return}
    if(!node?.props)return;
    if(Object.hasOwn(node.props,key))return node.props;
    return find(node.props.children,key);
  };
  return {react,render(Library){index=0;return Library({quiet:false,start(){}})},effects,find};
}

for(const mode of ["beforePrompt","prompt","approved"]){
  test("正式模块列表移除操作绑定当前视图 · "+mode,async t=>{
    const held=Promise.withResolvers(),gate=Promise.withResolvers(),calls=[];
    const f=await fixture(t,()=>held.promise);
    const service=runtime.exports.createServiceAgent();
    t.after(()=>service.reset());
    const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
      read:async()=>({}),feedback:async()=>({enabled:false,items:[]}),platform:{
        list:()=>f.gateway.list(new AbortController().signal),
        async forget(id,signal,confirming){
          if(mode==="beforePrompt")await gate.promise;
          return f.gateway.forget(id,signal,confirming);
        }}};
    const window={dongBeanEngine:{dispatch:async request=>{
      calls.push(request);
      return service.handle(request,host);
    }}};
    const gateway=loadUI("engineGateway.ts",{"../lib/service/cycle/ingress":runtime.exports,
      "./bridgeWait":runtime.exports.bridgeWait,"./answerQueue":loadUI("answerQueue.ts")},window);
    const data=loadUI("generated/data.ts",{"../../lib/unifiedFeedback":{feedbackHost:()=>true},"../engineGateway":gateway});
    const ui=libraryHooks();
    const {Library}=loadUI("generated/Studio.tsx",{react:ui.react,"./data":data},window,"\nexport {Library};");
    ui.render(Library);
    const unmount=ui.effects.map(start=>start());
    await nextTurn();
    ui.find(ui.render(Library),"data-module-forget").onClick();
    ui.find(ui.render(Library),"data-module-confirm-forget").onClick();
    await nextTurn();
    assert.ok(calls.some(row=>row.event==="forget"));
    assert.equal(f.dialogs.length,mode==="beforePrompt"?0:1);
    if(mode==="approved"){
      held.resolve({response:1});
      await nextTurn();
      assert.deepEqual(f.writes,[0]);
      assert.equal(f.data.platformModules.length,0);
    }
    for(const close of unmount)close?.();
    await nextTurn();
    gate.resolve({});
    await nextTurn();
    held.resolve({response:1});
    await nextTurn();
    assert.equal(new Set(calls.map(row=>row.taskId)).size,1);
    if(mode==="approved")return;
    assert.ok(calls.some(row=>row.event==="leave"));
    if(mode==="beforePrompt")assert.equal(f.dialogs.length,0);
    else assert.equal(f.dialogs[0].signal.aborted,true);
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.data.platformModules,[f.saved]);
  });
}
