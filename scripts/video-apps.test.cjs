"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const fs=require("node:fs");
const vm=require("node:vm");

// Run the production module with a synthetic Windows environment. Neither the
// scanner nor any external application may actually be launched by this suite.
const source=fs.readFileSync(require.resolve("../electron/videoApps.cjs"),"utf8");
const dir=["C:","Users","Test","AppData","Roaming"].join("\\");
const profile=dir+"\\Mozilla\\Firefox\\Profiles\\sample.default";
const firefox={
  file:"C:\\Apps\\Firefox\\firefox.exe",publisher:"Mozilla Corporation",shortcut:true,
  certificate:"A".repeat(40),modified:"621355968000000001",bytes:"123",
  args:'"-taskbar-tab" "00000000-1111-2222-3333-444444444444" "-new-window" "https://www.bilibili.com" "-profile" "'+profile+'" "-container" "0" '
};
const native={...firefox,file:"C:\\Apps\\bilibili.exe",publisher:"上海宽娱数码科技有限公司",args:"",shortcut:false};
function setup(...rows) {
  const state={scans:0,rows,spawns:[],ino:2n};
  const module={exports:{}};
  const fake={
    "node:child_process":{
      execFile(exe,args,options,done) {
        assert.equal(exe,"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
        assert.equal(options.shell,false);
        assert.equal(options.windowsHide,true);
        state.scans++;
        const stdin=new EventEmitter();
        stdin.end=()=>queueMicrotask(()=>done(state.error,JSON.stringify(state.rows)));
        return {stdin};
      },
      spawn(exe,args,options) {
        state.spawns.push({exe,args,options});
        const child=new EventEmitter();
        child.unref=()=>{};
        queueMicrotask(()=>child.emit(state.failedLaunch?"error":"spawn"));
        return child;
      }
    },
    "node:fs/promises":{
      async realpath(file){return state.remap===file?"C:\\Link":file},
      async lstat(file){return {
        isFile:()=>file!==profile,isDirectory:()=>file===profile,isSymbolicLink:()=>false,
        dev:1n,ino:state.ino,size:123n,mtimeNs:100n
      }}
    },
    "node:path":require("node:path"),"node:crypto":require("node:crypto")
  };
  vm.runInNewContext(source,{module,require:key=>fake[key],Buffer,
    process:{platform:"win32",env:{SystemRoot:"C:\\Windows",APPDATA:dir,TOKEN:"never pass this"}}});
  const api=module.exports.createVideoApps();
  state.list=async refresh=>JSON.parse(JSON.stringify(await api.list(refresh)));
  state.open=api.open;
  return state;
}
test("coalesces scans, exposes no local details, prefers one native app per site",async()=>{
  const s=setup(firefox,native,firefox);
  const [a,b]=await Promise.all([s.list(),s.list(true)]);
  assert.deepEqual(a,[{id:"bili",kind:"native"}]);
  assert.deepEqual(b,a);
  await s.list();
  assert.equal(s.scans,1);
  assert.equal(s.spawns.length,0);
  assert.equal(await s.open("bili"),true);
  assert.equal(s.scans,2);
  assert.equal(s.spawns[0].exe,native.file);
  assert.equal(s.spawns[0].args.length,0);
  assert.equal(s.spawns[0].options.shell,false);
  assert.equal(s.spawns[0].options.env.TOKEN,undefined);
});
test("valid Firefox web app reconstructs the exact taskbar launch, once",async()=>{
  const s=setup(firefox);
  assert.deepEqual(await s.list(),[{id:"bili",kind:"webapp"}]);
  assert.deepEqual(await Promise.all([s.open("bili"),s.open("bili")]),[true,false]);
  assert.equal(s.spawns.length,1);
  assert.deepEqual(Array.from(s.spawns[0].args),["-taskbar-tab","00000000-1111-2222-3333-444444444444",
    "-new-window","https://www.bilibili.com","-profile",profile,"-container","0"]);
});
test("reject commands, untrusted signers, profile overrides and URLs outside known roots",async()=>{
  const s=setup({...native,args:"--debug"},{...native,publisher:"untrusted"},{...native,certificate:null},
    {...native,file:"\\\\remote\\share\\bilibili.exe"},{...firefox,shortcut:false},
    {...firefox,args:firefox.args+" -private-window"},{...firefox,bytes:"124"},{...firefox,modified:"0"},
    {...firefox,args:firefox.args.replace(profile,"C:\\Other")},
    ...["evil.test","www.bilibili.com.evil.test","www.bilibili.com/path","user@bilibili.com","www.bilibili.com?query"]
      .map(host=>({...firefox,args:firefox.args.replace("www.bilibili.com",host)})));
  assert.deepEqual(await s.list(),[]);
  for(const id of ["__proto__","constructor","unknown",{},["bili"],"bili"]) assert.equal(await s.open(id),false);
  assert.equal(s.spawns.length,0);
});
test("Chromium only recognizes verified root manifest IDs and safe profile names",async()=>{
  const proxy={...firefox,file:"C:\\Apps\\msedge_proxy.exe",publisher:"Microsoft Corporation"};
  const hash=require("node:crypto").createHash("sha256").update("https://www.youtube.com/").digest("hex");
  const app=hash.slice(0,32).replace(/./g,ch=>"abcdefghijklmnop"[parseInt(ch,16)]);
  const s=setup({...proxy,args:"--profile-directory=Default --app-id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"});
  assert.deepEqual(await s.list(),[]);
  s.rows=[{...proxy,args:'"--profile-directory=Profile 1" --app-id='+app}];
  assert.deepEqual(await s.list(true),[{id:"youtube",kind:"webapp"}]);
});
test("changed file, shortcut, signature, missing target and failed spawn all fail closed",async()=>{
  for(const change of [s=>s.ino++,s=>s.rows=[native],s=>s.rows=[],s=>s.error=Error("timeout"),
    s=>s.rows=[{...firefox,certificate:"B".repeat(40)}],s=>s.remap=firefox.file]) {
    const s=setup(firefox);
    await s.list();
    change(s);
    assert.equal(await s.open("bili"),false);
    assert.equal(s.spawns.length,0);
  }
  const fail=setup(native);
  fail.failedLaunch=true;
  assert.equal(await fail.open("bili"),false);
});

test("navigation cancels an in-flight launch",async()=>{const s=setup(native);await s.list();assert.equal(await s.open("bili",()=>false),false);assert.equal(s.spawns.length,0)});