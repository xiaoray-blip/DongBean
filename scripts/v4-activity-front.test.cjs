"use strict";
// Local, disposable browser. Real Compare editor, service and detail journal.
// The host and its permission response are local fixtures.
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const tmp=fs.realpathSync.native(os.tmpdir());
function checked(dir){
  const real=fs.realpathSync.native(dir);
  assert.equal(path.dirname(real),tmp);
  assert.equal(real,path.resolve(dir));
  assert.match(path.basename(real),/^dongbean-ledger-[\w-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  const test=require("node:test");
  const {spawnSync}=require("node:child_process");
  const {build}=require("esbuild");
  const contents=[
    'import React from "react"; import {createRoot} from "react-dom/client";',
    'import {Compare} from "./platform/serviceDesk/Compare";',
    'import {createServiceAgent} from "./lib/serviceAgent";',
    'import {create} from "../electron/detailMemory.cjs";',
    'import {setAppLocale} from "./lib/appLocale";',
    'const service=createServiceAgent(),log=create(),memory={detailMemory:true,details:{purpose:1,rows:{}}};',
    'const feedback=async req=>({enabled:true,items:[],detailMemory:true,changed:log.update(memory,req,Date.now())});',
    'const host={id:()=>crypto.randomUUID(),guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,read:async()=>({}),feedback};',
    'window.dongBeanEngine={dispatch:async req=>req.op==="serviceAgent"?service.handle(req,host):req.op==="feedbackCenter"?{ok:true,feedback:await feedback(req)}:null};',
    'const root=createRoot(document.getElementById("root"));',
    'const props={files:[],report(){},checkpoint:{},fillTable:{},drafts:{edit(){},replace(_,f){f()},savedVersion(){}}};',
    'window.locale=value=>{setAppLocale(value,{persistedFromUser:true});root.render(<Compare {...props}/>)};',
    'window.locale("zh-CN");'
  ].join("\n");
  async function bundle(){
    const output=await build({stdin:{resolveDir:path.resolve(__dirname,"../src"),contents,loader:"tsx"},
      platform:"browser",bundle:true,format:"iife",write:false,jsx:"automatic",minify:true,
      define:{"import.meta.env":"{}","process.env.NODE_ENV":'"production"'},
      plugins:[{name:"no-external-tools",setup(ctx){
        ctx.onResolve({filter:/(?:\?worker&inline)$/},args=>({path:args.path,namespace:"noop"}));
        ctx.onLoad({filter:/.*/,namespace:"noop"},()=>({contents:"export default class Worker{}"}));
      }}],loader:{".css":"empty",".svg":"empty",".png":"empty",".mp3":"empty"}});
    return output.outputFiles[0].text;
  }
  test("U4 / U5 / S / E 双语回执和真实表格视图同步，撤权后不再展示版本",async()=>{
    const source=await bundle();
    const dir=checked(fs.mkdtempSync(path.join(tmp,"dongbean-ledger-")));
    const env={...process.env};
    for(const name of Object.keys(env))if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_)/.test(name))delete env[name];
    env.APPDATA=env.LOCALAPPDATA=env.TEMP=env.TMP=env.TMPDIR=dir;
    env.ELECTRON_LOG_FILE=path.join(dir,"renderer.log");
    try{
      const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src '+
        "'none'; style-src 'unsafe-inline'"+'"><div id="root"></div>';
      fs.writeFileSync(path.join(dir,"entry.html"),html);
      fs.writeFileSync(path.join(dir,"entry.js"),source);
      const run=spawnSync(require("electron"),[__filename,dir,"--disable-gpu","--disable-background-networking",
        "--user-data-dir="+dir],{env,stdio:"inherit",windowsHide:true,timeout:30000});
      if(run.error)throw run.error;
      assert.equal(run.status,0);
    }finally{fs.rmSync(checked(dir),{recursive:true,maxRetries:8,retryDelay:120})}
  });
  return;
}
const {app,BrowserWindow,session}=require("electron");
const dir=fs.realpathSync.native(process.argv[2]);
assert.equal(dir,tmp);
assert.match(path.basename(dir),/^dongbean-ledger-[\w-]{6}$/);
app.setPath("userData",dir);app.setPath("sessionData",dir);app.setPath("crashDumps",dir);
app.disableHardwareAcceleration();app.enableSandbox();
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.whenReady().then(async()=>{
  const entry=path.join(dir,"entry.html");
  session.defaultSession.webRequest.onBeforeRequest((request,done)=>done({cancel:request.url!==pathToFileURL(entry).href}));
  const win=new BrowserWindow({width:1300,height:800,show:false,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const view=win.webContents;
  const errors=[];
  view.on("console-message",event=>{if(event.level==="error")errors.push(event.message);});
  await win.loadFile(entry);
  await view.executeJavaScript(fs.readFileSync(path.join(dir,"entry.js"),"utf8"));
  const result=await view.executeJavaScript("("+async function verify(){
    const q=selector=>document.querySelector(selector);
    const tick=()=>new Promise(resolve=>setTimeout(resolve,12));
    async function until(selector,present=true){
      for(let i=0;i<230;i++){
        const node=q(selector);
        if(!!node===present)return node;
        await tick();
      }
      throw Error("missing "+selector+" / "+selector+" / "+document.body.innerText.slice(0,250));
    }
    async function click(selector){
      const node=await until(selector);
      if(node.matches(":disabled"))throw Error("disabled "+selector);
      node.click();await tick();
    }
    const input=async(index,text)=>{
      const node=await until("#sd-sheet"+index);
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(node,text);
      node.dispatchEvent(new Event("input",{bubbles:true}));
      await tick();
    };
    const label=async pattern=>{
      for(let i=0;i<150;i++){
        const node=q("[data-agent-version]");
        if(node&&pattern.test(node.textContent)&&node.offsetWidth)return node.textContent;
        await tick();
      }
      throw Error("unexpected receipt: "+document.body.innerText.slice(0,220));
    };
    await input(0,"item,qty\na,1\nb,4");
    await input(1,"item,qty\na,2\nb,4");
    await click("[data-service-run]");
    await click("[data-agent-route] summary");
    const initial=await label(/本次目标 \d+ · 已确认设置第 1 版 · 计算结果核验于第 1 版/);
    const rows=()=>document.querySelectorAll("tbody tr").length;
    if(rows()!==2)throw Error("wrong opening view");
    await click("[data-service-changes]");
    const edited=await label(/已确认设置第 2 版 · 计算结果核验于第 1 版/);
    if(rows()!==1)throw Error("filter missing");
    await click("[data-detail-keep]");
    await until("[data-detail-notice]");
    await click("[data-detail-undo]");
    const restored=await label(/已确认设置第 3 版 · 计算结果核验于第 1 版/);
    if(rows()!==2)throw Error("undo did not restore table");
    window.locale("en-US");
    await label(/Confirmed settings v3 · Calculation verified on v1/);
    window.dispatchEvent(new Event("dongbean:detail-permission"));
    await until("[data-agent-version]",false);
    return [initial,edited,restored];
  }.toString()+")()");
  assert.deepEqual(errors,[]);
  assert.equal(new Set(result.map(v=>v.split(" · ")[0])).size,1);
  win.destroy();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
