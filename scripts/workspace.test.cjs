const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const path=require("node:path");

function load(file,window={}) {
  const {outputFiles}=buildSync({
    entryPoints:[path.resolve(__dirname,"../src/lib/"+file+".ts")],
    bundle:true,platform:"node",format:"cjs",write:false,
    define:{"import.meta.env":"{}"}
  });
  const module={exports:{}};
  new Function("module","window","localStorage",outputFiles[0].text)(module,window,window.localStorage);
  return module.exports;
}
const {byId,initial,memoryId,fromMemory,safeLayout,restoreWorkspace}=load("workspace");
const {site}=load("workflows");
const web=site("论文","https://example.test/paper?id=123");
const space={id:"read-code",name:"阅读实验",ratio:40,apps:[byId("code"),web],project:"project-1"};

test("桌面首次打开不记录习惯，不自动进入网站或打开项目",()=>{
  const w=restoreWorkspace();
  assert.equal(w.learn,false);
  assert.equal(w.start,"desktop");
  assert.deepEqual(w.spaces,[]);
  const defaults=["study","code","home","play"];
  assert.deepEqual(w.shortcuts,defaults);
  w.shortcuts.pop();
  assert.deepEqual(initial().shortcuts,defaults);
  assert.deepEqual(restoreWorkspace().shortcuts,defaults);
});
test("恢复空间、内置启动项与绑定项目，丢失启动项时回到桌面",()=>{
  const w=restoreWorkspace({...initial(),spaces:[space],start:space.id});
  assert.deepEqual(w.spaces[0],space);
  assert.equal(w.start,space.id);
  assert.equal(restoreWorkspace({...w,spaces:[]}).start,"desktop");
  assert.equal(restoreWorkspace({...w,start:"study"}).start,"study");
  assert.equal(restoreWorkspace({...w,start:"javascript:alert(1)"}).start,"desktop");
});
test("阻止重复窗格、伪造应用、非授权协议与附带凭据的空间",()=>{
  for(const apps of [[],[web,web],[web,web,web],[{id:"terminal"}],
      [{...web,url:"file:///C:/"}],[{...web,url:"https://user:pass@example.test"}]]) {
    assert.throws(()=>safeLayout({...space,apps}));
  }
  for(const [ratio,expected] of [[-4,28],[200,72],[NaN,50]]) {
    assert.equal(safeLayout({...space,ratio}).ratio,expected);
  }
});
test("记录使用习惯时只接受内置应用或固定站点来源，同站不同入口无从区分时跳过",()=>{
  assert.equal(memoryId(byId("study"),[]),"study");
  assert.equal(memoryId(web,[]),"");
  const origin=memoryId(web,[web]);
  assert.equal(origin,"https://example.test");
  assert.equal(fromMemory(origin,[web]),web);
  assert.equal(fromMemory(origin,[web,site("其他","https://example.test/other")]),undefined);
});
test("系统加密失败时保留原配置，不把密钥转存到网页存储或切换运行模式",async()=>{
  let writes=0,notifications=0;
  const api=load("serverConfig",{
    playmateDesktop:{getServerConfig:async()=>({serverMode:"local"}),setServerConfig:async()=>({ok:false,error:"无法加密"})},
    localStorage:{setItem(){writes++}}
  });
  await api.initServerConfig();
  api.watchServerMode(()=>notifications++);
  await assert.rejects(api.setServerConfig({serverMode:"remote",adminKey:"synthetic"}),/无法加密/);
  assert.equal(api.getServerConfigSync().serverMode,"local");
  assert.equal(api.getServerConfigSync().adminKey,"");
  assert.equal(notifications+writes,0);
});
test("桌面服务排除普通明文远端和凭据地址，允许本机开发服务",async()=>{
  const api=load("serverConfig",{playmateDesktop:{
    getServerConfig:async()=>({serverMode:"remote",remoteBaseUrl:"http://bad.example",adminKey:"synthetic"}),
    setServerConfig:async()=>({ok:true})
  }});
  assert.equal((await api.initServerConfig()).adminKey,"");
  for(const remoteBaseUrl of ["http://example.test","file:///x","https://u:p@example.test","https://example.test/?q=1"]) {
    await assert.rejects(api.setServerConfig({remoteBaseUrl}),/HTTPS/);
  }
  assert.equal((await api.setServerConfig({remoteBaseUrl:"http://127.0.0.1:8808"})).remoteBaseUrl,"http://127.0.0.1:8808");
});
