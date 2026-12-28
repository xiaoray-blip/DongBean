"use strict";
// Real module, trusted service and host receipts. Only the numerical fault,
// permission data and file dialogs are substituted. No model or network.
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const tmp=fs.realpathSync.native(os.tmpdir());
function checked(dir){
  const real=fs.realpathSync.native(dir);
  assert.equal(path.dirname(real),tmp);
  assert.equal(real,path.resolve(dir));
  assert.match(path.basename(real),/^dongbean-study-ui-[\w-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  const test=require("node:test");
  const {spawnSync}=require("node:child_process");
  const {build}=require("esbuild");
  const contents=[
    'import React,{useEffect} from "react";','import {createRoot} from "react-dom/client";',
    'import {GeneratedHost,useGenerated} from "./platform/generated/GeneratedHost";',
    'window.approved=true;window.calls=[];window.runs=[];window.finished=[];window.damage=false;window.faults=0;',
    'window.dongBeanEngine={dispatch:async req=>{',
    '  window.calls.push(req.event||req.action||req.op);',
    '  if(req.op!=="serviceAgent")return null;',
    '  const damage=req.event==="run"&&window.damage;',
    '  if(damage)window.damage=false;',
    '  const {answer,faults,error}=await window.runFixture(req,window.approved,damage);',
    '  if(error)throw Error(error);',
    '  window.faults=faults;',
    '  if(req.event==="run")window.runs.push({verified:answer.verified,price:!!answer.cycle?.researchUse?.inference});',
    '  if(answer.study?.state==="finished")window.finished.push({hasCost:answer.study.verified.includes("RE2"),',
    '    isolated:answer.study.findings.some(x=>x.engine==="RE2"&&x.verdict==="isolated")});',
    '  return answer;',
    '}};',
    'function Start(){const modules=useGenerated();useEffect(()=>{modules.launch({goal:"按行拆分"})},[]);return null;}',
    'createRoot(document.getElementById("root")).render(<GeneratedHost enabled quiet={false}><Start/></GeneratedHost>);'
  ].join("\n");
  async function bundle(){
    const output=await build({stdin:{resolveDir:path.resolve(__dirname,"../src"),contents,loader:"tsx"},
      platform:"browser",bundle:true,format:"iife",write:false,jsx:"automatic",minify:true,
      define:{"import.meta.env":"{}","process.env.NODE_ENV":'"production"'},
      plugins:[{name:"no-external-tools",setup(ctx){
        ctx.onResolve({filter:/(?:\/Portal|\/Companion3D|\?worker&inline)$/},args=>({path:args.path,namespace:"noop"}));
        ctx.onLoad({filter:/.*/,namespace:"noop"},()=>({contents:"export const Portal=()=>null,permissionPage=()=>null,Companion3D=()=>null;export default class Worker{}"}));
      }}],loader:{".css":"empty",".svg":"empty",".png":"empty",".mp3":"empty"}});
    return output.outputFiles[0].text;
  }
  // The desktop scheduler runs in the Node main process. Running it inside
  // hidden Chromium instead can defer each idle slice for up to one second.
  // Use the real clock and unchanged scheduler, deadlines and study evidence.
  async function backend(){
    const output=await build({stdin:{resolveDir:path.resolve(__dirname,"../src"),contents:
      'export {createServiceAgent} from "./lib/serviceAgent"; export {probe} from "fixture-state";'},
      platform:"node",bundle:true,format:"cjs",write:false,external:["*?worker&inline"],
      plugins:[{name:"synthetic-check",setup(ctx){
        ctx.onResolve({filter:/^fixture-state$/},()=>({path:"state",namespace:"fixture"}));
        ctx.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:"export const probe={damage:false,faults:0}"}));
        ctx.onResolve({filter:/^\.\.\/lab\/methods$/},args=>{
          if(/[\\/]research[\\/]pressure\.ts$/.test(args.importer))return {path:"cost",namespace:"synthetic-fault"};
        });
        ctx.onLoad({filter:/.*/,namespace:"synthetic-fault"},()=>{
          const impl=JSON.stringify(path.resolve(__dirname,"../src/lib/service/cycle/lab/methods.ts"));
          return {resolveDir:path.resolve(__dirname,"../src"),contents:[
            'import {probe} from "fixture-state"; export * from '+impl+';',
            'import * as impl from '+impl+';',
            'export function infer(...args){const y=impl.infer(...args);if(probe.damage){probe.damage=false;probe.faults++;return y+1}return y}'
          ].join("\n")};
        });
      }}]});
    return output.outputFiles[0].text;
  }
  test("Q7 真实工作模块绑定同版研究、撤销、隔离和改版",async()=>{
    const source=await bundle();
    const dir=checked(fs.mkdtempSync(path.join(tmp,"dongbean-study-ui-")));
    const env={...process.env};
    for(const name of Object.keys(env))if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_)/.test(name))delete env[name];
    env.APPDATA=env.LOCALAPPDATA=env.TEMP=env.TMP=env.TMPDIR=dir;
    env.ELECTRON_LOG_FILE=path.join(dir,"renderer.log");
    try{
      const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src '+
        "'none'; style-src 'unsafe-inline'"+'"><div id="root"></div>';
      fs.writeFileSync(path.join(dir,"entry.html"),html);
      fs.writeFileSync(path.join(dir,"entry.js"),source);
      fs.writeFileSync(path.join(dir,"backend.cjs"),await backend());
      fs.writeFileSync(path.join(dir,"preload.cjs"),[
        'const {contextBridge,ipcRenderer}=require("electron");',
        'contextBridge.exposeInMainWorld("runFixture",(req,approved,damage)=>ipcRenderer.invoke("fixture:study",req,approved,damage));'
      ].join("\n"));
      const run=spawnSync(require("electron"),[__filename,dir,"--disable-gpu","--disable-background-networking",
        "--user-data-dir="+dir],{env,stdio:"inherit",windowsHide:true,timeout:45000});
      if(run.error)throw run.error;
      assert.equal(run.status,0);
    }finally{fs.rmSync(checked(dir),{recursive:true,maxRetries:8,retryDelay:120})}
  });
  return;
}
const {app,BrowserWindow,session,ipcMain}=require("electron");
const dir=fs.realpathSync.native(process.argv[2]);
assert.equal(dir,tmp);
assert.match(path.basename(dir),/^dongbean-study-ui-[\w-]{6}$/);
app.setPath("userData",dir);app.setPath("sessionData",dir);app.setPath("crashDumps",dir);
app.disableHardwareAcceleration();app.enableSandbox();
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.whenReady().then(async()=>{
  const entry=path.join(dir,"entry.html");
  session.defaultSession.webRequest.onBeforeRequest((request,done)=>done({cancel:request.url!==pathToFileURL(entry).href}));
  const win=new BrowserWindow({width:1300,height:800,show:false,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(dir,"preload.cjs")}});
  const view=win.webContents;
  const {createServiceAgent,probe}=require(path.join(dir,"backend.cjs"));
  const service=createServiceAgent();
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  let approved=true;
  const host={id:()=>require("node:crypto").randomUUID(),guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async req=>({enabled:true,items:[],changed:true,detailMemory:true,platform:{persistent:true,
      research:approved,researchSample:sample,actions:{flow:sample},paused:req.event==="pause",level:4}})};
  ipcMain.handle("fixture:study",async(event,req,consent,damage)=>{
    assert.ok(event.sender===view&&event.senderFrame===view.mainFrame&&view.getURL()===pathToFileURL(entry).href);
    assert.equal(req.op,"serviceAgent");
    approved=consent===true;
    if(damage===true&&req.event==="run")probe.damage=true;
    try{return {answer:await service.handle(req,host),faults:probe.faults}}
    catch(error){
      // Cleanup addresses the old run and may arrive after the new one.
      // Preserve the refusal instead of retrying against the new ticket.
      if(req.event!=="studyStop"||!/已失效|模块已更改/.test(String(error)))throw error;
      return {error:String(error)};
    }
  });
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
      throw Error("missing "+selector+" / "+window.calls.join(",")+" / "+document.body.innerText.slice(0,250));
    }
    async function click(selector){
      const node=await until(selector);
      if(node.matches(":disabled"))throw Error("disabled "+selector);
      node.click();await tick();
    }
    const panel="[data-module-research]";
    const button=panel+" .gm-actions button";
    const stops=()=>window.calls.filter(x=>x==="studyStop").length;
    async function setField(text,selector="[data-module-field]"){
      const field=await until(selector);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,text);
      field.dispatchEvent(new Event("input",{bubbles:true}));
      await tick();
    }
    async function start(){
      await click("[data-module-run]");
      await until(panel);
      await until("[data-module-satisfied]");
    }
    async function study(){
      const before=window.finished.length;
      if(!(await until(panel)).open)await click(panel+" summary");
      await click(button);
      for(let i=0;i<500;i++){
        if(window.finished.length>before&&q(panel)?.textContent.includes("本轮已结束"))return window.finished.at(-1);
        await tick();
      }
      throw Error("study did not finish "+q(panel)?.textContent+" / "+window.calls);
    }
    await setField(" z   9 \nz 9\n  a    1 \nx 3");
    await start();
    if(q("[data-module-effort]"))throw Error("no baseline for an effort comparison");
    if(!(await study()).hasCost)throw Error("missing initial verification");
    const count=stops();
    await setField(" y   8 \ny 8\n  b    2 \nz 4");
    await setField(" y   8 \ny 8\n  b    2 \nx 7");
    if(stops()!==count)throw Error("input edit cleared study "+window.calls);
    if(q("[data-module-satisfied]")||q("[data-module-research-use]"))throw Error("stale receipt visible");
    if(document.querySelectorAll(button).length!==1||!q(button)?.textContent.includes("停止并清除"))
      throw Error("stale approval or missing stop control");
    if(q(panel+" li"))throw Error("old findings visible on edited inputs");
    await start();
    if(!window.runs.at(-1).price||!q("[data-module-research-use]"))throw Error("same-version result lost");
    if((await until("[data-module-effort]")).value)throw Error("effort was not optional");
    await study();
    const contrast=await until("[data-module-comparison]");
    if(contrast.querySelectorAll("tbody tr").length!==4||!contrast.textContent.includes("未测量实际节省时间"))
      throw Error("missing paired control results");
    await setField(" q   7 \nq 7\n  b    2 \nx 3");
    window.damage=true;
    await start();
    if(window.faults!==1||window.runs.at(-1).price)throw Error("failed live check was not withdrawn");
    const second=await study();
    if(!second.isolated||second.hasCost||!q(panel)?.textContent.includes("同方案复核失配，已隔离"))
      throw Error("unchanged method received a new version");
    await setField(" b   3 \nb 3\n  a    9 \nx 5");
    await start();
    if(window.runs.at(-1).price||!(await study()).isolated)throw Error("isolation lost after another edit");
    const before=q("[data-generated-module]").dataset.moduleVersion;
    await setField("再按自然顺序排序","[data-module-revision]");
    await click("[data-module-revise]");
    if(q("[data-generated-module]").dataset.moduleVersion===before||q(panel))throw Error("revision not reset");
    await start();
    if(window.runs.at(-1).price)throw Error("new version inherited old results");
    if(!(await study()).hasCost)throw Error("changed version not rechecked");
    await setField(" t   1 \nt 1\n  a    2 \nx 5");
    const previous=stops();
    await click(button);
    if(stops()!==previous+1)throw Error("duplicate or ignored explicit stop");
    await start();
    if(window.runs.at(-1).price)throw Error("stopped study reused");
    await study();
    await setField(" x    3\nx 3\nb 2\nc 5");
    window.approved=false;
    window.dispatchEvent(new CustomEvent("dongbean:platform-permission"));
    await until(panel,false);
    await tick();
    if(stops()<=previous+1)throw Error("withdrawal did not release study");
    await click("[data-module-run]");
    await until("[data-module-satisfied]");
    if(q(panel)||window.runs.at(-1).price)throw Error("withdrawn study reused");
    window.approved=true;
    await start();
    if(q("[data-module-effort]"))throw Error("prior comparison crossed permission change");
    await start();
    const option=await until("[data-module-effort]");
    option.value="harder";
    const active=await until("[data-module-tab][aria-pressed=true]");
    await click("[data-module-new]");
    if(active.getAttribute("aria-pressed")!=="false")throw Error("workspace did not switch");
    active.click();await tick();
    const reset=await until("[data-module-effort]");
    if(reset.value)throw Error("draft vote crossed a tab switch");
    reset.value="harder";
    await click("[data-module-unsatisfied]");
    if(!(await until("[data-module-effort-receipt]")).textContent.includes("更费事"))throw Error("explicit comparison lost");
    await start();
    if((await until("[data-module-effort]")).value)throw Error("effort replayed");
    await study();
    if(!(await until("[data-module-signals]")).textContent.includes("用户反馈更费事"))throw Error("missing report for this revision");
    await start();
    const final=stops();
    await click(panel+" summary");
    await click(button);
    await click("[data-module-close]");
    await click("[data-module-discard]");
    await until("[data-generated-module]",false);
    await tick();
    if(stops()<=final||!window.calls.includes("leave"))throw Error("leaving did not stop active study");
    return {calls:window.calls,runs:window.runs,finished:window.finished,faults:window.faults};
  }.toString()+")()");
  assert.deepEqual(errors,[]);
  assert.equal(result.faults,1);
  assert.equal(probe.faults,1);
  assert.ok(result.runs.length>=8&&result.runs.every(x=>x.verified));
  assert.ok(!result.calls.some(x=>["ask","studyTrain"].includes(x)));
  service.reset();win.destroy();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
