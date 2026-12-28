"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const root=path.resolve(__dirname,["scripts","work-tests"].includes(path.basename(__dirname))?"../electron":"./electron");
const source=name=>fs.readFileSync(path.join(root,name+".cjs"),"utf8");
const shared=source("videoApps"),work=source("workApps");
const profile="C:\\Data\\Mozilla\\Firefox\\Profiles\\default";
const doc={
  file:"C:\\Apps\\WINWORD.EXE",original:"winword.exe",publisher:"Microsoft Corporation",certificate:"A".repeat(40),
  args:"",shortcut:false,bytes:"42",modified:"621355968000000001"
};
const web={
  ...doc, file:"C:\\Apps\\firefox.exe",original:"firefox.exe",publisher:"Mozilla Corporation",shortcut:true,
  args:'"-taskbar-tab" "00000000-1111-2222-3333-444444444444" "-new-window" "https://github.com/" "-profile" "'+profile+'" "-container" "0" '
};
function setup(...rows) {
  // No process, filesystem or Electron calls from production code can escape this
  // test. The only data supplied about an installation are synthetic records.
  const state={rows,spawns:[],scans:[],inode:11n,profiles:[],removed:[]};
  const fake={
    "node:child_process":{
      execFile(file,flags,options,callback) {
        const stdin=new EventEmitter();
        stdin.end=payload=>{
          state.scans.push({file,flags,options,config:JSON.parse(payload)});
          queueMicrotask(()=>callback(state.error,JSON.stringify(state.rows)));
        };
        return {stdin};
      },
      spawn(file,args,options) {
        state.spawns.push({file,args:[...args],options});
        const handle=new EventEmitter();
        handle.unref=()=>{};
        queueMicrotask(()=>handle.emit(state.fail?"error":"spawn"));
        return handle;
      }
    },
    "node:fs/promises":{
      async realpath(p){return p===state.moved?"C:\\Alias":p},
      async lstat(p){
        const folder=p===profile || p==="C:\\Temp" || p==="C:\\Temp\\dongbean-editor-unique";
        return {isFile:()=>!folder,isDirectory:()=>folder,isSymbolicLink:()=>false,
          dev:1n,ino:state.inode,size:42n,mtimeNs:100n};
      },
      async mkdtemp(p){state.profiles.push(p);return p+"unique"},
      async rmdir(p){state.removed.push(p)}
    },
    "node:crypto":require("node:crypto"),"node:path":path
  };
  function load(source) {
    const module={exports:{}};
    vm.runInNewContext(source,{module,Buffer,require:k=>fake[k],
      process:{platform:"win32",env:{SystemRoot:"C:\\Windows",APPDATA:"C:\\Data",TEMP:"C:\\Temp",TOKEN:"secret"}}});
    return module.exports;
  }
  fake["./videoApps.cjs"]=load(shared);
  const api=load(work).createWorkApps();
  state.list=async refresh=>JSON.parse(JSON.stringify(await api.list(refresh)));
  state.open=api.open;
  state.prepareEmbed=api.prepareEmbed;
  state.video=fake["./videoApps.cjs"].createVideoApps();
  return state;
}

test("coalesces scans, keeps IDs and kinds public, revalidates only the selected executable",async()=>{
  const s=setup(doc,doc);
  const [a,b]=await Promise.all([s.list(),s.list(true)]);
  assert.deepEqual(a,b);
  assert.deepEqual(a,[{id:"word",label:"Word",kinds:["pad","library","record"]}]);
  a[0].kinds.push("mutated");
  assert.deepEqual(await s.list(),b);
  assert.equal(s.scans.length,1);
  assert.equal(s.scans[0].options.windowsHide,true);
  assert.equal(s.scans[0].options.shell,false);
  assert.equal(s.spawns.length,0);
  assert.deepEqual(await Promise.all([s.open("word"),s.open("word")]),[true,false]);
  assert.deepEqual(s.scans[1].config.names,["winword.exe"]);
  assert.deepEqual(s.spawns[0].args,["/safe"]);
  assert.equal(s.spawns[0].options.shell,false);
  assert.equal(s.spawns[0].options.env.TOKEN,undefined);
});
test("unknown paths, certificates, filenames, product names and custom arguments are rejected",async()=>{
  const s=setup({...doc,args:"/macro"},{...doc,file:"\\\\server\\WINWORD.EXE"},{...doc,original:"other.exe"},
    {...doc,publisher:"Other"},{...doc,bytes:"41"},{...doc,certificate:"bad"},{...doc,original:"",product:"Word"},
    {...doc,file:"C:\\Apps\\calc.exe",original:"calc.exe"},{...doc,file:"C:\\Apps\\cmd.exe",original:"cmd.exe"});
  assert.deepEqual(await s.list(),[]);
  for(const id of ["__proto__","constructor",["word"],doc.file,"cmd","word"]) assert.equal(await s.open(id),false);
  assert.equal(s.spawns.length,0);
});
test("valid Firefox web app accepts only a known HTTPS root, exact profile and fixed options",async()=>{
  const s=setup(...["github.com.evil","github.com/account","user@github.com","github.com?q=secret"].map(host=>
    ({...web,args:web.args.replace("github.com",host)})),{...web,args:web.args+"-private-window"},
    {...web,args:web.args.replace(profile,"C:\\Other")},{...web,args:web.args.replace("https:","http:")});
  assert.deepEqual(await s.list(),[]);
  s.rows=[web];
  assert.deepEqual(await s.list(true),[{id:"github",label:"GitHub · 网页应用",kinds:["dev","forge"]}]);
  assert.equal(await s.open("github"),true);
  assert.deepEqual(s.spawns[0].args,["-taskbar-tab","00000000-1111-2222-3333-444444444444",
    "-new-window","https://github.com/","-profile",profile,"-container","0"]);
});
test("validated launcher variants and native preference, no user-supplied arguments",async()=>{
  const wx={...doc,file:"C:\\Apps\\Weixin.exe",original:"",product:"Weixin",shortcut:true,
    publisher:"Tencent Technology (Shenzhen) Company Limited",args:"--scene=startmenu"};
  const fig={...doc,file:"C:\\Apps\\Figma.exe",publisher:"Figma, Inc.",original:"Figma.exe"};
  const s=setup({...web,args:web.args.replace("github.com","figma.com")},fig,wx);
  const apps=await s.list();
  assert.deepEqual(apps.map(x=>x.label),["Figma","微信"]);
  assert.equal(await s.open("wechat"),true);
  assert.deepEqual(s.spawns[0].args,[]);
  s.rows=[{...wx,args:"--scene=other"},{...wx,product:"unknown"}];
  assert.deepEqual(await s.list(true),[]);
});
test("navigation, emergency stop and changed installations prevent spawning",async()=>{
  for(const change of [s=>s.rows=[],s=>s.error=Error("timeout"),s=>s.inode++,
    s=>s.rows=[{...doc,certificate:"B".repeat(40)}],s=>s.moved=doc.file]) {
    const s=setup(doc);
    await s.list();
    change(s);
    assert.equal(await s.open("word"),false);
    assert.equal(s.spawns.length,0);
  }
  const s=setup(doc);
  await s.list();
  assert.equal(await s.open("word",()=>s.scans.length<2),false);
  assert.equal(await s.open("word",()=>false),false);
  assert.equal(await s.open("word",()=>Promise.resolve(true)),false);
  assert.equal(s.spawns.length,0);
});
test("editor starts with isolated profile, cancellation removes the unused empty directory",async()=>{
  const code={...doc,file:"C:\\Apps\\Code.exe",original:"Code.exe"};
  const s=setup(code);
  await s.list();
  assert.equal(await s.open("code",()=>!s.profiles.length),false);
  assert.deepEqual(s.removed,["C:\\Temp\\dongbean-editor-unique"]);
  assert.equal(s.spawns.length,0);
  assert.equal(await s.open("code"),true);
  assert.ok(s.spawns[0].args.includes("--disable-extensions"));
  assert.ok(s.spawns[0].args.includes("--user-data-dir"));
  assert.ok(s.spawns[0].args.includes("C:\\Temp\\dongbean-editor-unique"));
});

const bili={...doc,file:"C:\\Apps\\bilibili.exe",original:"bilibili.exe",publisher:"上海宽娱数码科技有限公司"};
test("embedding only prepares a verified local description and never launches anything",async()=>{
  for(const [row,id] of [[doc,"word"],[bili,"bili"]]){
    const s=setup(row),factory=id==="word"?s:s.video;
    await factory.list();
    const d=await factory.prepareEmbed(id);
    assert.equal(d.id,id);
    assert.equal(d.kind,"native");
    assert.equal(d.file,row.file);
    assert.equal(d.cwd,"C:\\Apps");
    assert.equal(d.certificate,row.certificate);
    assert.equal(d.stamp,"1/11/42/100");
    assert.deepEqual([...d.args],id==="word"?["/safe"]:[]);
    assert.equal(d.env.TOKEN,undefined);
    assert.equal(d.env.PATH,"C:\\Windows\\System32");
    assert.equal(await d.verify(),true);
    assert.ok(Object.isFrozen(d)&&Object.isFrozen(d.args)&&Object.isFrozen(d.env));
    assert.equal(s.scans.length,2);
    assert.equal(s.spawns.length,0);
    s.inode++;
    assert.equal(await d.verify(),false);
    await d.discard();
    assert.equal(s.spawns.length,0);
  }
});
test("a browser, web app, unsupported ID or shortcut arguments cannot turn into an embedded process",async()=>{
  const s=setup(web,{...web,args:web.args.replace("github.com","www.figma.com")},
    {...web,args:web.args.replace("github.com","www.bilibili.com")},
    {...web,args:""},{...doc,args:"/macro"},{...bili,args:"--url"});
  await s.list();
  assert.equal((await s.video.list())[0].kind,"webapp");
  for(const id of ["github","figma","firefox","edge","chrome","word","__proto__",doc.file,["word"]])
    assert.equal(await s.prepareEmbed(id),null);
  assert.equal(await s.video.prepareEmbed("bili"),null);
  assert.equal(await s.video.prepareEmbed("__proto__"),null);
  assert.equal(s.spawns.length,0);
});
test("embedding rejects cancellation, changed files or publishers before handoff and after preparation",async()=>{
  for(const [row,id] of [[doc,"word"],[bili,"bili"]]){
    for(const change of [s=>s.rows=[],s=>s.inode++,s=>s.moved=row.file,
      s=>s.rows=[{...row,certificate:"B".repeat(40)}],s=>s.rows=[{...row,publisher:"Unknown"}]]){
      const s=setup(row),factory=id==="word"?s:s.video;
      await factory.list();
      change(s);
      assert.equal(await factory.prepareEmbed(id),null);
      assert.equal(s.spawns.length,0);
    }
    const s=setup(row),factory=id==="word"?s:s.video;
    assert.equal(await factory.prepareEmbed(id,()=>false),null);
    assert.equal(await factory.prepareEmbed(id,()=>Promise.resolve(true)),null);
    assert.equal(s.scans.length,0);
    await factory.list();
    assert.equal(await factory.prepareEmbed(id,()=>s.scans.length<2),null);
    let live=true;
    const d=await factory.prepareEmbed(id,()=>live);
    assert.equal(await d.verify(),true);
    live=false;
    assert.equal(await d.verify(),false);
    assert.equal(s.spawns.length,0);
  }
});
test("editor embed preparation isolates a blank profile and safely revokes unused descriptors",async()=>{
  const code={...doc,file:"C:\\Apps\\Code.exe",original:"Code.exe"};
  const s=setup(code);
  await s.list();
  const [d,duplicate]=await Promise.all([s.prepareEmbed("code"),s.prepareEmbed("code")]);
  assert.equal(duplicate,null);
  assert.equal(d.profileDir,"C:\\Temp\\dongbean-editor-unique");
  assert.ok(d.args.includes("--disable-extensions"));
  assert.equal(d.args[d.args.indexOf("--user-data-dir")+1],d.profileDir);
  assert.equal(await d.verify(),true);
  await d.discard();
  await d.discard();
  assert.equal(await d.verify(),false);
  assert.deepEqual(s.removed,[d.profileDir]);
  assert.equal(s.spawns.length,0);
  const aborted=setup(code);
  assert.equal(await aborted.prepareEmbed("code",()=>!aborted.profiles.length),null);
  assert.deepEqual(aborted.removed,[d.profileDir]);
  assert.equal(aborted.spawns.length,0);
});
