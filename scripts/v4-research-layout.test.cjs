"use strict";
// Isolated visual test. Only static, server-rendered components and the
// bundled stylesheet. No preload, profile data, external URL or model.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const tmp=fs.realpathSync.native(os.tmpdir());
function checked(dir){
  const real=fs.realpathSync.native(dir);
  assert.equal(path.dirname(real),tmp);
  assert.equal(real,path.resolve(dir));
  assert.match(path.basename(real),/^dongbean-layout-[\w-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
  return real;
}
if(!process.versions.electron){
  const test=require("node:test");
  const {spawnSync}=require("node:child_process");
  const {buildSync}=require("esbuild");
  const {createElement}=require("react");
  const {renderToStaticMarkup}=require("react-dom/server");
  const generated=path.resolve(__dirname,"../src/platform/generated");
  const source=buildSync({stdin:{resolveDir:generated,contents:[
    'export {ResearchUse,ResearchPanel} from "./ResearchPanel";',
    'export {setAppLocale} from "../../lib/appLocale";'
  ].join("\n")},platform:"node",bundle:true,format:"cjs",write:false,jsx:"automatic",
    external:["react","*?worker&inline"],define:{"import.meta.env":"{}"}}).outputFiles[0].text;
  const mod={exports:{}};
  new Function("module","require",source)(mod,require);
  const {ResearchUse,ResearchPanel,setAppLocale}=mod.exports;
  const use={layout:{editor:4,results:8},tsv:{count:1,bytes:35},inference:{calls:1,units:3,referenceUnits:7,reused:4,avoidedUnits:12}};
  const render=usage=>renderToStaticMarkup(createElement(ResearchUse,{use:usage}));
  test("RE2 两种语言区分成本估算与同轮复用，未复用时不显示节省次数",()=>{
    const cold={inference:{calls:2,units:3,referenceUnits:7}};
    assert.match(render(use),/估算试算成本，共推理 1 次/);
    assert.match(render(use),/4 次复用已核对的估算值，省去 12 次隐藏单元计算/);
    assert.doesNotMatch(render(cold),/复用|省去/);
    setAppLocale("en-US",{persistedFromUser:true});
    try{
      assert.match(render(use),/trial cost model ran 1 time using 3 hidden units/);
      assert.match(render(use),/Reused verified estimates 4 times in this run, saving 12 hidden unit calculations/);
      assert.match(render(cold),/trial cost model ran 2 times/);
      assert.doesNotMatch(render(cold),/Reused|saving/);
    }finally{setAppLocale("zh-CN",{persistedFromUser:true})}
  });
  test("RE8 两种语言都显示可还原的临时布局和 UTF-8 核对结果，非法比例隐藏",()=>{
    assert.match(render(use),/取消勾选即可恢复/);
    assert.match(render(use),/35 个 UTF-8/);
    assert.doesNotMatch(render({...use,layout:{editor:1,results:11}}),/data-module-study-layout/);
    setAppLocale("en-US",{persistedFromUser:true});
    try{
      assert.match(render(use),/Clear to restore/);
      assert.match(render(use),/35 UTF-8 bytes/);
      const panel=applied=>renderToStaticMarkup(createElement(ResearchPanel,{
        taskId:"layout",version:1,runId:"study",hidden:false,applied}));
      assert.match(panel(true),/Stop and clear/);assert.doesNotMatch(panel(false),/Stop and clear/);
    }finally{setAppLocale("zh-CN",{persistedFromUser:true})}
  });
  test("RE8 窗口变窄时还原，重新勾选和退出时不改变输入",()=>{
    const dir=checked(fs.mkdtempSync(path.join(tmp,"dongbean-layout-")));
    const env={...process.env};
    for(const name of Object.keys(env))if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|VITE_|BROWSE_|DONGBEAN_|OPENAI_COMPAT_)/.test(name))delete env[name];
    env.APPDATA=env.LOCALAPPDATA=env.TEMP=env.TMP=env.TMPDIR=dir;
    env.ELECTRON_LOG_FILE=path.join(dir,"renderer.log");
    const style=fs.readFileSync(path.join(generated,"studio.css"),"utf8");
    const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src '+
      "'none'; style-src 'unsafe-inline'"+'"><style>'+style+'</style>'+
      '<div class="gm-frame"><article class="gm-body"><div data-generated-module>'+render(use)+
      '<div class="gm-run"><input value="fixture"><span>table</span></div></div></article></div>';
    try{
      fs.writeFileSync(path.join(dir,"render.html"),html);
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
assert.match(path.basename(dir),/^dongbean-layout-[\w-]{6}$/);
app.setPath("userData",dir);app.setPath("sessionData",dir);app.setPath("crashDumps",dir);
app.disableHardwareAcceleration();app.enableSandbox();
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.whenReady().then(async()=>{
  session.defaultSession.webRequest.onBeforeRequest((request,done)=>done({cancel:!request.url.startsWith("data:")}));
  const win=new BrowserWindow({width:1300,height:760,show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  await win.loadURL("data:text/html;charset=utf-8,"+encodeURIComponent(fs.readFileSync(path.join(dir,"render.html"),"utf8")));
  const result=await win.webContents.executeJavaScript("("+function verify(){
    const grid=document.querySelector(".gm-run"),parent=grid.parentElement,box=document.querySelector("[data-module-study-layout]");
    const size=width=>{
      parent.style.width=width+"px";
      const [pad,data]=grid.children;
      return {pad:pad.offsetWidth,data:data.offsetWidth,visible:!!box?.offsetWidth,value:pad.value};
    };
    const initial=size(1010);
    box.click();const pair=size(1010),narrow=size(920),restored=size(1010);
    box.click();const undone=size(1010);
    box.click();box.closest(".gm-applied").remove();
    return {initial,pair,narrow,restored,undone,removed:size(1010)};
  }.toString()+")()");
  assert.ok(result.initial.visible);
  assert.ok(result.pair.pad>=280&&result.pair.data>=650&&result.pair.data>result.initial.data);
  assert.equal(result.narrow.visible,false);
  assert.ok(result.narrow.data<650);
  assert.deepEqual(result.pair,result.restored);
  assert.deepEqual(result.undone,result.initial);
  assert.deepEqual(result.removed,{...result.initial,visible:false});
  win.destroy();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
