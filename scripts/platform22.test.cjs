const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {createRequire}=require("node:module");
const {buildSync}=require("esbuild");
const {indexResources}=require("../electron/search22.cjs");
const {seal,unseal}=require("../electron/world22.cjs");

const platform={exports:{}};
new Function("module",buildSync({stdin:{
  contents:'export * from "./living"; export * from "./profile22"; export * from "./environment22"; export {initial} from "./workspace";',
  resolveDir:path.resolve(__dirname,"../src/lib")
},platform:"node",format:"cjs",bundle:true,write:false,external:["*?worker&inline"]}).outputFiles[0].text)(platform);
const {proposals,initial,addRevision,back,boardFrom,blankWorld,fromModel,profile22,rule22,tune22,readWorld,inspectBundle}=platform.exports;
const code=()=>proposals("创建编程工作区，包含资料、数据表、实验记录、工具和网页",initial())[0];
const row=(id,name,text)=>({id,name,text,type:"文档",at:1,from:"合成数据"});
function sample(){
  const b=boardFrom(code());
  return {...blankWorld(),boards:[b],launch:b.id,last:b.id,adaptive:true,resources:[
    row("a","样本清单","分组统计的 CSV 记录"),row("b","旅行计划","山里徒步")
  ]};
}

test("按显式需求提供三种编程布局，不为网页入口预填站点",()=>{
  const options=proposals("创建编程工作区，包含资料、数据表、实验记录、工具和网页",initial());
  assert.equal(options.length,3);
  assert.equal(options[0].cells[0].kind,"dev");
  for(const d of options){
    for(const k of ["dev","library","data","record","forge","web"])assert(d.cells.some(c=>c.kind===k));
    assert.deepEqual(d.steps,["dev","data","record","publish"]);
    assert.equal(d.cells.find(c=>c.kind==="web").url,undefined);
  }
  assert.equal(new Set(options.map(d=>JSON.stringify(d.cells.map(c=>[c.kind,c.size])))).size,3);
});
test("改造开发环境复用组件标识且不更改旧布局",()=>{
  const d=code(),saved=structuredClone(d);
  const next=proposals("改成深色，移除网页，增加数据表",initial(),d)[0];
  assert.deepEqual(d,saved);
  assert.equal(next.style,"ink");
  assert(!next.cells.some(c=>c.kind==="web"));
  assert(next.cells.some(c=>c.kind==="data"));
  assert.equal(next.cells.find(c=>c.kind==="dev").id,d.cells.find(c=>c.kind==="dev").id);
});
test("撤销和重做仅回退设计，保留面板数据，分叉后清除重做并限制历史长度",()=>{
  const d=code(),b=boardFrom(d);
  b.values[d.cells[0].id]="未丢失";
  const next=addRevision(b,{...d,title:"第二版"},"改名");
  assert.deepEqual(back(next).design,d);
  assert.deepEqual(back(back(next),true).design,next.design);
  assert.equal(back(next).values[d.cells[0].id],"未丢失");
  let current=addRevision(back(next),d,"分叉");
  assert.equal(current.future.length,0);
  for(let i=0;i<30;i++)current=addRevision(current,d,"版"+i);
  assert.equal(current.past.length,24);
});
test("受限模型提案支持已有组件，排除未知组件、外部地址和权限修改",()=>{
  const d=code();
  const next=fromModel(JSON.stringify({cells:["dev","dev","pad"],steps:["install"]}),d);
  assert.equal(next.cells[0].id,d.cells[0].id);
  assert.notEqual(next.cells[1].id,next.cells[0].id);
  assert(!next.steps.includes("install"));
  for(const data of [{cells:["pad"],permissions:["microphone"]},{cells:["unknown"]},
    {cells:[{kind:"web",url:"https://example.test/"}]},{cells:[{kind:"pad",code:"1"}]},
    {cells:["constructor"]},{cells:Array(13).fill("pad")}])assert.throws(()=>fromModel(JSON.stringify(data),d));
});
test("长期布局规则须明确表达，可取消，可自动补齐编程数据面板",()=>{
  assert.equal(rule22("看论文时右侧放笔记"),null);
  assert.equal(rule22("以后看论文右侧放笔记"),"book");
  assert.equal(rule22("以后写代码放一个数据表"),"code");
  assert.equal(rule22("以后取消默认布局"),"manual");
  const p=profile22('{"rule":"code","hidden":["web","fake"],"model":"fake","combo":"unsafe","global":1}');
  assert.equal(p.global,false);
  assert.equal(p.model,"base");
  assert.equal(p.combo,"Ctrl+Space");
  assert.deepEqual(p.hidden,["web"]);
  assert(tune22(code(),p).cells.some(c=>c.kind==="web"));
  const tuned=tune22({...code(),goal:"编程工作区"},p);
  assert.deepEqual(tuned.cells.slice(0,2).map(c=>[c.kind,c.size]),[["dev",8],["data",4]]);
  assert(!tuned.cells.some(c=>c.kind==="web"));
});
test("迁移预览禁用自动启动、自动学习、桌面快捷键和模型切换，恢复操作保留偏好",()=>{
  const world=sample();
  world.profile=JSON.stringify({global:true,model:"auto",minimal:true});
  const data={format:22,world,memory:{version:1,enabled:true,entries:[]}};
  const safe=inspectBundle(data);
  assert.equal(safe.world.launch,"");
  assert.equal(safe.world.adaptive,false);
  assert.equal(safe.memory.enabled,false);
  assert.equal(profile22(safe.world.profile).global,false);
  assert.equal(profile22(safe.world.profile).model,"base");
  assert.equal(inspectBundle(data,true).world.launch,world.launch);
  assert.equal(inspectBundle(data,true).memory.enabled,true);
});
test("环境验证拒绝异常网页、重复资源、非法面板宽度及未知流程动作",()=>{
  for(const change of [
    w=>w.boards[0].design.cells.find(c=>c.kind==="web").url="file:///C:/private",
    w=>w.resources.push(w.resources[0]),
    w=>w.boards[0].design.cells[0].size=99,
    w=>w.boards[0].design.steps.push("unapproved")
  ]){
    const w=sample();change(w);assert.throws(()=>readWorld(w));
  }
});
test("本地索引优先精确中文与大小写无关的英文，返回项不携带原文",()=>{
  const index=indexResources(sample().resources);
  try{
    assert.deepEqual(index.query(" "),[]);
    for(const [q,id] of [["分组统计","a"],["csv","a"],["旅行计划","b"]]){
      const hit=index.query(q)[0];
      assert.equal(hit.id,id);assert.equal(hit.exact,true);
      assert.deepEqual(Object.keys(hit).sort(),["exact","id","score"]);
    }
  }finally{index.close()}
});

const password="synthetic-test-password-22";
test("真实环境包加密往返和口令输入校验",async()=>{
  const data={format:22,world:sample()};
  const bytes=await seal(data,password);
  assert(bytes.length>0);
  assert.deepEqual(await unseal(bytes,password),data);
  await assert.rejects(seal(data,"short"),/10/);
});

// Run the real migration/rollback state machine with virtual files, dialogs and a
// stand-in for Electron safeStorage. The portable package uses production crypto.
function fixture(){
  const filename=require.resolve("../electron/world22.cjs");
  const req=createRequire(filename),mod={exports:{}},files=new Map();
  const mock={
    readFileSync:k=>files.get(k),existsSync:k=>files.has(k),
    writeFileSync:(k,v)=>files.set(k,Buffer.from(v)),unlinkSync:k=>files.delete(k),
    renameSync:(a,b)=>{files.set(b,files.get(a));files.delete(a)},
    lstatSync:k=>({isFile:()=>true,isSymbolicLink:()=>false,size:files.get(k).length})
  };
  new Function("module","require",fs.readFileSync(filename,"utf8"))(mod,k=>k==="node:fs"?mock:req(k));
  const exportFile=path.resolve("virtual","preview.dongbean");
  const params={app:{getPath:()=>path.resolve("virtual")},safeStorage:{
    isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()
  },dialog:{
    showSaveDialog:async()=>({filePath:exportFile}),showOpenDialog:async()=>({filePaths:[exportFile]})
  }};
  return {files,params,open:()=>mod.exports.install(params).call};
}
test("本机迁移预览不改工作区，默认排除私密样本，导入后重建索引并保留回滚快照",async()=>{
  const {open}=fixture(),call=open();
  const old=sample();
  await call("saveWorld",old);
  await call("saveMemory",{version:1,enabled:true,entries:[]});
  const prior={world:old,memory:null,archive:{version:1,samples:[{question:"synthetic"}]},format:22,shelf:{version:1}};
  await call("replaceWorld",prior);
  assert.equal((await call("search22","样本清单"))[0].id,"a");
  assert.equal(await call("packWorld",{password,includeArchive:true,includeMemory:false}),true);
  const preview=await call("unpackWorld",{password});
  assert.equal(preview.memory,null);assert(!Object.hasOwn(preview.archive,"samples"));
  assert.deepEqual(await call("loadWorld"),old);
  await call("replaceWorld",{...prior,world:blankWorld()});
  assert.deepEqual(await call("search22","样本清单"),[]);
  const saved=await call("previousWorld");
  assert.deepEqual(saved.world,old);
  await call("replaceWorld",saved);
  assert.deepEqual(await call("loadWorld"),old);
});
test("中断恢复先于读取，加密服务不可用时不覆盖现有数据",async()=>{
  const {files,params,open}=fixture(),world=sample();
  const marker=path.resolve("virtual","migration-pending.bin");
  files.set(marker,Buffer.from(JSON.stringify({format:22,world,archive:null,memory:null,shelf:null})));
  const call=open();
  assert.equal(files.has(marker),false);
  assert.deepEqual(await call("loadWorld"),world);
  params.safeStorage.isEncryptionAvailable=()=>false;
  await assert.rejects(call("saveWorld",blankWorld()),/加密服务/);
  assert.deepEqual(await call("loadWorld"),world);
});
