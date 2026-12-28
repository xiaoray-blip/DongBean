"use strict";
// Real hidden Studio with the service running in-process. No model, network or file dialogs.
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const tmp=fs.realpathSync.native(os.tmpdir());
function checked(dir){
  const real=fs.realpathSync.native(dir);
  assert.equal(path.dirname(real),tmp);
  assert.equal(real,path.resolve(dir));
  assert.match(path.basename(real),/^dongbean-goals-ui-[\w-]{6}$/);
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
    'import {createServiceAgent} from "./lib/serviceAgent";',
    'const service=createServiceAgent();',
    'window.calls=[];window.runs=[];',
    'const host={id:()=>crypto.randomUUID(),guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,read:async()=>({}),',
    '  platform:{inventory:async()=>{if(window.fail)throw Error("模拟清单读取失败");return []},run:async()=>""},',
    '  feedback:async req=>({enabled:true,items:[],platform:{persistent:false,research:false,paused:false,level:3,actions:{}}})};',
    'window.dongBeanEngine={dispatch:async req=>{',
    '  window.calls.push(req.event||req.action||req.op);',
    '  if(req.op!=="serviceAgent")return null;',
    '  const answer=await service.handle(req,host);',
    '  if(req.event==="run")window.runs.push({verified:answer.verified,allow:req.allowPartial,',
    '    stream:!!req.progressId,elapsed:answer.cycle?.elapsedMs,compared:answer.cycle?.compared,',
    '    goal:answer.cycle?.evaluation?.goalVersion,version:answer.cycle?.version});',
    '  if(req.event==="run"&&window.drift){',
    '    if(window.drift==="goal")answer.cycle.evaluation.goalVersion=answer.cycle.version;',
    '    if(window.drift==="version")answer.cycle.version=answer.cycle.evaluation.goalVersion;',
    '  }',
    '  return answer;',
    '}};',
    'function Start(){const modules=useGenerated();useEffect(()=>{modules.launch({goal:"统计字数，同时计算平均值"})},[]);return null;}',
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
  test("Studio 实际输入、两项交付、独立材料、修订与未覆盖请求",()=>run(false));
  test("Studio 撤销后沿用原目标，部分、失败和完整回执独立核对双版本",()=>run(true));
  async function run(revisions){
    const source=await bundle();
    const dir=checked(fs.mkdtempSync(path.join(tmp,"dongbean-goals-ui-")));
    const env={...process.env};
    for(const name of Object.keys(env))if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_)/.test(name))delete env[name];
    env.APPDATA=env.LOCALAPPDATA=env.TEMP=env.TMP=env.TMPDIR=dir;
    env.ELECTRON_LOG_FILE=path.join(dir,"renderer.log");
    try{
      const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src '+
        "'none'; style-src 'unsafe-inline'"+'"><div id="root"></div>';
      fs.writeFileSync(path.join(dir,"entry.html"),html);
      fs.writeFileSync(path.join(dir,"entry.js"),source);
      const run=spawnSync(require("electron"),[__filename,dir,...(revisions?["--check-revisions"]:[]),"--disable-gpu","--disable-background-networking",
        "--user-data-dir="+dir],{env,stdio:"inherit",windowsHide:true,timeout:45000});
      if(run.error)throw run.error;
      assert.equal(run.status,0);
    }finally{fs.rmSync(checked(dir),{recursive:true,maxRetries:8,retryDelay:120})}
  }
  return;
}
const {app,BrowserWindow,session}=require("electron");
const dir=fs.realpathSync.native(process.argv[2]);
assert.equal(dir,tmp);
assert.match(path.basename(dir),/^dongbean-goals-ui-[\w-]{6}$/);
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
  const revisions=process.argv.includes("--check-revisions");
  const result=await view.executeJavaScript("("+async function verify(revisions){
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
    async function setField(text,selector="[data-module-field]"){
      const field=await until(selector);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,text);
      field.dispatchEvent(new Event("input",{bubbles:true}));
      await tick();
    }
    async function next(){
      await click("[data-module-close]");
      await click("[data-module-discard]");
      await until("[data-module-session]",false);
      await click("[data-module-new]");
    }
    if(revisions){
      await until("[data-module-run]");
      await next();
      await setField("按行拆分，再统计字数，再汇总数值","[data-module-goal]");
      await click("[data-module-plan]");
      await setField("AbC\nAbC\nZxy");
      const version=()=>Number(q("[data-generated-module]").dataset.moduleVersion);
      const original=version(),evidence=[];
      await setField("再去重","[data-module-revision]");
      await click("[data-module-revise]");
      await until("[data-module-undo]");
      const changed=version();
      await click("[data-module-undo]");
      await until("[data-module-undo]",false);
      const restored=version();
      for(const state of ["partial","failed","verified"]){
        if(state==="partial")await click("[data-module-allow-partial]");
        if(state==="verified")await setField("1\n2\n3");
        await click("[data-module-run]");
        const receipt=await until("[data-module-attempt="+state+"]");
        const actual=window.runs.at(-1);
        if(!receipt.querySelector("[data-module-elapsed]").textContent.includes("处理耗时 "+actual.elapsed+" 毫秒")||
           actual.goal!==original||actual.version!==restored||
           !!q("[data-module-satisfied]")!==(state==="verified"))throw Error("wrong receipt after undo");
        evidence.push(receipt.querySelector("[data-module-evidence]").textContent);
      }
      await click("[data-module-satisfied]");
      await until("[data-module-outcome=met]");
      for(const drift of ["goal","version"]){
        window.drift=drift;
        await setField(drift==="goal"?"a\nb":"4\n5");
        if(drift==="goal")await click("[data-module-allow-partial]");
        await click("[data-module-run]");
        const alert=await until("[role=alert]");
        if(!alert.textContent.includes("目标或方案不符")||q("[data-module-attempt]")||
           q("[data-module-satisfied]")||q("[data-module-partial]")||q("[data-module-result]"))
          throw Error("stale receipt or output accepted");
      }
      return {original,changed,restored,evidence};
    }
    await setField("1\n2\n3");
    await click("[data-module-run]");
    const first=await until("[data-module-evidence]");
    const show=()=>Array.from(document.querySelectorAll("[data-module-result]"),el=>el.textContent);
    const numeric=show();
    const before=q("[data-generated-module]").dataset.moduleVersion;
    await setField("再去重，然后翻译成英文","[data-module-revision]");
    await click("[data-module-revise]");
    await until("[data-module-clarify]");
    if(before!==q("[data-generated-module]").dataset.moduleVersion||q("[data-module-field]").value!=="1\n2\n3")
      throw Error("revision replaced the confirmed version");
    await next();
    await setField("第一份转为大写，第二份转为小写","[data-module-goal]");
    await click("[data-module-plan]");
    await setField("abc","[data-module-field=f1]");
    await setField("XYZ","[data-module-field=f2]");
    await click("[data-module-run]");
    const second=await until("[data-module-evidence]");
    const independent=show();
    await next();
    await setField("按行拆分，然后用微信发送","[data-module-goal]");
    await click("[data-module-plan]");
    const clarify=(await until("[data-module-clarify]")).textContent;
    if(q("[data-module-run]")||q("[data-generated-module]")||q("[data-module-satisfied]"))
      throw Error("incomplete goal received an executable design");
    await next();
    await setField("按行拆分，再统计字数，再汇总数值","[data-module-goal]");
    await click("[data-module-plan]");
    const consent="[data-module-allow-partial]";
    const inspect=async state=>{
      const receipt=await until("[data-module-attempt="+state+"]");
      if(q(consent)?.checked)throw Error("permission crossed a submission");
      const host=window.runs.at(-1);
      if(!receipt.querySelector("[data-module-elapsed]").textContent.includes("处理耗时 "+host.elapsed+" 毫秒"))
        throw Error("elapsed time was not copied from the host");
      if(host.compared!==Number(receipt.querySelector("[data-module-orders]").dataset.moduleOrders))
        throw Error("incorrect execution count");
      if(state!=="verified"&&(q("[data-module-outcome]")||q("[data-module-satisfied]")||
         q("[data-module-research]")||receipt.textContent.includes("结果核验通过")))throw Error("false success");
      return receipt.querySelector("[data-module-evidence]").textContent;
    };
    await setField("AbC\nAbC\nZxy");
    if(q(consent).checked)throw Error("partial by default");
    await click(consent);
    await setField("New\ntext");
    if(q(consent).checked)throw Error("permission crossed a material edit");
    await click(consent);await click(consent);
    if(q(consent).checked)throw Error("could not cancel");
    await click(consent);
    await click("[data-module-run]");
    const partial=await inspect("partial");
    if(show().length!==1||!q("[data-module-partial]")||!q("[data-module-first]"))
      throw Error("partial result or first response missing");
    await setField("changed\nagain");
    if(q("[data-module-attempt]")||q("[data-module-partial]"))throw Error("stale attempt after edit");
    await click("[data-module-run]");
    const failed=await inspect("failed");
    if(show().length||q("[data-module-first]"))throw Error("unapproved delivery on failure");
    await setField("1\n2\n3");
    await click("[data-module-run]");
    const full=await inspect("verified");
    const valid=show();
    window.fail=true;
    await click("[data-module-run]");
    await until("[role=alert]");
    if(!q("[data-module-history]")||q("[data-module-attempt]")||q("[data-module-satisfied]")||
       JSON.stringify(show())!==JSON.stringify(valid))throw Error("stale results presented as current");
    window.fail=false;
    await next();
    await setField("按行拆分，再去重","[data-module-goal]");
    await click("[data-module-plan]");
    await setField("a\nb\na");
    await click("[data-module-run]");
    await inspect("verified");
    const orders=q("[data-module-orders]").textContent;
    return {calls:window.calls,runs:window.runs,numeric,independent,clarify,partial,failed,full,orders,
      evidence:[first.textContent,second.textContent]};
  }.toString()+")("+JSON.stringify(revisions)+")");
  assert.deepEqual(errors,[]);
  if(revisions){
    assert.ok(result.original<result.changed&&result.changed<result.restored);
    for(const text of result.evidence)assert.ok(text.includes("目标版本 "+result.original+" ·"));
    assert.match(result.evidence[0],/1\s*\/\s*3/);
    assert.match(result.evidence[1],/0\s*\/\s*3/);
    assert.match(result.evidence[2],/3\s*\/\s*3/);
    win.destroy();app.exit(0);return;
  }
  assert.deepEqual(result.runs.map(r=>r.verified),[true,true,false,false,true,true]);
  assert.deepEqual(result.runs.map(r=>r.allow===true),[false,false,true,false,false,false]);
  assert.deepEqual(result.runs.map(r=>r.stream),[false,false,true,false,false,false]);
  assert.match(result.partial,/1\s*\/\s*3/);
  assert.match(result.failed,/0\s*\/\s*3/);
  assert.match(result.full,/3\s*\/\s*3/);
  assert.match(result.orders,/候选执行顺序 1 种/);
  assert.doesNotMatch(result.orders,/已比较/);
  assert.equal(result.numeric.length,2);
  assert.match(result.numeric[0],/字符数5/);
  assert.match(result.numeric[1],/均值2/);
  assert.equal(result.independent.length,2);
  assert.match(result.independent[0],/ABC/);
  assert.match(result.independent[1],/xyz/);
  for(const row of result.evidence)assert.match(row,/2\s*\/\s*2/);
  assert.ok(result.clarify);
  assert.ok(!result.calls.includes("ask"));
  win.destroy();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
