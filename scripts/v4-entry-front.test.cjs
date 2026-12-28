"use strict";
// Local, disposable browser. Real generated workspace, assistant and service.
// Only the host permissions, file tools, avatar and model are substituted.
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const tmp=fs.realpathSync.native(os.tmpdir());
function checked(dir){
  const real=fs.realpathSync.native(dir);
  assert.equal(path.dirname(real),tmp);
  assert.equal(real,path.resolve(dir));
  assert.match(path.basename(real),/^dongbean-entry-[\w-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  const test=require("node:test");
  const {spawnSync}=require("node:child_process");
  const {build}=require("esbuild");
  const contents=[
    'import React,{useEffect} from "react";','import {createRoot} from "react-dom/client";',
    'import {BeanHelp} from "./platform/BeanHelp";','import {GeneratedHost,useGenerated} from "./platform/generated/GeneratedHost";',
    'import {createServiceAgent} from "./lib/serviceAgent";',
    'const service=createServiceAgent();',
    'const host={id:()=>crypto.randomUUID(),guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,read:async()=>({}),feedback:async req=>({enabled:true,items:[],changed:true,detailMemory:true,platform:{persistent:false,research:false,paused:req.event==="pause",level:3}})};',
    'window.calls=[];window.decisions=[];window.dongBeanEngine={dispatch:async req=>{',
    '  window.calls.push(req.event||req.action||req.op);',
    '  if(window.scene==="routing"&&(req.event||req.action)===window.slow){',
    '    return new Promise(resolve=>window.release=()=>resolve(req.event==="probe"?',
    '      {ok:true,taskId:req.taskId,accepted:true}:{ok:true,kind:"create"}));',
    '  }',
    '  if(req.op==="serviceAgent"){',
    '    const reply=await service.handle(req,host);',
    '    if(reply.selection&&reply.design)window.decisions.push({event:req.event,first:reply.selection.firstMs,',
    '      ops:reply.design.steps.map(row=>row.op),reason:reply.selection.reason});',
    '    return reply;',
    '  }',
    '  if(req.op==="ask")return {response:"fixture"};return null;',
    '}};',
    'function Start(){const modules=useGenerated();useEffect(()=>{if(window.scene==="control")modules.launch({goal:"按行拆分"})},[]);return <BeanHelp identity={{frame:"hidden"}} alias="" route="haven" concealed tucked={false} tuck={()=>{}}/>;}',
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
  test("工作模块里的暂停与结束通过原按钮确认，不转发给问答、覆盖草稿或复用失效意图",()=>run("control"));
  test("首页不用等与模块内别等分别进入当前设计和修订，使用原始首响预算且不会自动运行",()=>run("pace"));
  test("首页在识别与分派两阶段可独立停止，迟到的回执不能启动问答或覆盖原稿",()=>run("routing"));
  test("首页处理带有时间或操作文字的翻译请求时，只发送一次问答且不打开日程或工作模块",()=>run("text"));
  async function run(scene){
    const source=await bundle();
    const dir=checked(fs.mkdtempSync(path.join(tmp,"dongbean-entry-")));
    const env={...process.env};
    for(const name of Object.keys(env))if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_)/.test(name))delete env[name];
    env.APPDATA=env.LOCALAPPDATA=env.TEMP=env.TMP=env.TMPDIR=dir;
    env.ELECTRON_LOG_FILE=path.join(dir,"renderer.log");
    try{
      const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src '+
        "'none'; style-src 'unsafe-inline'"+'"><div id="root"></div>';
      fs.writeFileSync(path.join(dir,"entry.html"),html);
      fs.writeFileSync(path.join(dir,"entry.js"),source);
      const run=spawnSync(require("electron"),[__filename,dir,scene,"--disable-gpu","--disable-background-networking",
        "--user-data-dir="+dir],{env,stdio:"inherit",windowsHide:true,timeout:30000});
      if(run.error)throw run.error;
      assert.equal(run.status,0);
    }finally{fs.rmSync(checked(dir),{recursive:true,maxRetries:8,retryDelay:120})}
  }
  return;
}
const {app,BrowserWindow,session}=require("electron");
const dir=fs.realpathSync.native(process.argv[2]);
const scene=process.argv[3];
assert.equal(dir,tmp);
assert.match(path.basename(dir),/^dongbean-entry-[\w-]{6}$/);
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
  await view.executeJavaScript("window.scene="+JSON.stringify(scene));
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
    async function ask(text){
      if(!q("[data-bean-input]"))await click(q("[data-module-studio]")?"[data-module-studio] [data-bean-help]":"[data-bean-help]");
      const input=await until("[data-bean-input]");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input,text);
      input.dispatchEvent(new Event("input",{bubbles:true}));
      await tick();
      await click("[data-bean-send]");
    }
    if(window.scene==="text"){
      window.addEventListener("dongbean:serve",()=>window.calls.push("serve"));
      window.calls.length=0;
      await ask("请把“明天下午做一个清单去重工具”翻译成英文。");
      if(q("[data-bean-date-choice]"))throw Error("unexpected scheduling");
      await until("[data-bean-reply]");
      return window.calls.filter(x=>["probe","plan","ask","serve","design","run"].includes(x));
    }
    if(window.scene==="routing"){
      const rows=[];
      window.addEventListener("dongbean:serve",()=>window.calls.push("serve"));
      for(const [phase,text] of [["probe","按行拆分"],["plan","窗外的合成花园"]]){
        window.slow=phase;window.release=undefined;
        window.calls.length=0;
        await ask(text);
        await until("[data-cancel-answer]");
        for(let i=0;i<20&&!window.release;i++)await tick();
        if(!window.release)throw Error("routing phase did not start "+phase+" "+window.calls.join(","));
        await click("[data-cancel-answer]");
        await until("[data-cancel-answer]",false);
        if(q("[data-bean-input]")?.value!==text)throw Error("missing draft");
        window.release();
        await tick();await tick();
        if(q("[data-bean-input]")?.value!==text||q("[data-module-studio]"))throw Error("late handoff");
        rows.push(window.calls.filter(x=>["probe","plan","ask","serve","design","run"].includes(x)));
      }
      return rows;
    }
    if(window.scene==="pace"){
      await ask("不用等，按行拆分");
      await until("[data-module-field]");
      await ask("别等，逐行去重");
      await until("[data-module-undo]");
      return {calls:window.calls,decisions:window.decisions};
    }
    const confirm="[data-module-control] button";
    await until("[data-module-pause]");
    const field=await until("[data-module-field]");
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,"未提交的合成草稿");
    field.dispatchEvent(new Event("input",{bubbles:true}));
    await tick();
    await ask("暂停");
    if(!q("[data-bean-error]")||q(confirm)||window.calls.includes("pause"))throw Error("ambiguous control");
    await ask("暂停帮助");
    await until(confirm);
    if(window.calls.includes("pause"))throw Error("premature pause");
    const module=q("[data-generated-module]"),version=module.dataset.moduleVersion;
    module.dataset.moduleVersion="999";
    await click(confirm);
    module.dataset.moduleVersion=version;
    if(!q("[data-bean-error]")||window.calls.includes("pause"))throw Error("stale pause");
    await ask("暂停帮助");
    await click(confirm);
    await until("[data-module-resume]");
    await ask("暂停帮助");
    if(!q("[data-bean-error]")||q(confirm)||window.calls.includes("resume"))throw Error("unexpected resume");
    await ask("取消本次任务");
    await until(confirm);
    if(q("[data-module-discard]"))throw Error("premature end");
    await click(confirm);
    await until("[data-module-discard]");
    if(!q("[data-generated-module]"))throw Error("lost module");
    await click(".gm-confirm button:first-of-type");
    await until("[data-module-discard]",false);
    if(q("[data-module-field]")?.value!=="未提交的合成草稿")throw Error("lost draft");
    await ask("不要继续运行");
    await click(confirm);
    await click("[data-module-discard]");
    await until("[data-generated-module]",false);
    await tick();
    return window.calls;
  }.toString()+")()");
  assert.deepEqual(errors,[]);
  if(scene==="text"){
    assert.deepEqual(result,["ask"]);win.destroy();app.exit(0);return;
  }
  if(scene==="routing"){
    assert.deepEqual(result,[["probe"],["probe","plan"]]);
    win.destroy();app.exit(0);return;
  }
  if(scene==="pace"){
    assert.deepEqual(result.calls.filter(x=>["ask","probe","plan","design","revise","run"].includes(x)),
      ["probe","design","probe","revise"]);
    assert.deepEqual(result.decisions,[
      {event:"design",first:165,ops:["local.split"],reason:"immediate"},
      {event:"revise",first:180,ops:["local.split","local.unique"],reason:"immediate"}
    ]);
    win.destroy();app.exit(0);return;
  }
  assert.equal(result.filter(e=>e==="pause").length,1);
  assert.equal(result.filter(e=>e==="leave").length,1);
  assert.ok(result.includes("design")&&!result.some(e=>["probe","ask","revise","run"].includes(e)));
  win.destroy();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
