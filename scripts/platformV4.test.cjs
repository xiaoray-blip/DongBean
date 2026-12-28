"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {randomUUID}=require("node:crypto");
const {compile}=require("./compile-engine.cjs");
const temp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(temp,"dongbean-platform-"));
let open;
before(async()=>{await compile(root);open=require(path.join(root,"engine.cjs")).openEngine});
after(()=>{
  const real=fs.realpathSync.native(root);
  assert.equal(real,root);assert.equal(path.dirname(real),temp);
  assert.match(path.basename(real),/^dongbean-platform-[A-Za-z0-9_-]{6}$/);
  fs.rmSync(real,{recursive:true,maxRetries:5,retryDelay:160});
});
function folder(){return fs.mkdtempSync(path.join(root,"profile-"))}
function host(t,opts={}){
  const vault={directory:folder(),password:randomUUID()};
  let h;
  function start(extra={}){h?.close();h=open({vault,...opts,...extra})}
  start();t.after(()=>h.close());
  const run=(op,args={})=>h.dispatch({op,...args});
  const confirm=({token})=>run("confirm",{token});
  const accept=async(op,args)=>confirm(await run(op,args));
  return {run,start,accept,confirm};
}
const app={v:1,version:1,name:"英文大写",stateful:false,steps:[{kind:"upper"}],tests:[{input:"hi",expected:"HI"}]};
const diary={v:1,version:1,name:"笔记",stateful:true,steps:[{kind:"clean"},{kind:"append"}],
  tests:[{input:" a ",expected:"a",expectedState:"a"},{input:"b",state:"a",expected:"a\nb",expectedState:"a\nb"}]};
test("个人软件试用不写状态，拒装失败版本，升级及回退后保留本机私有数据",async t=>{
  const a=host(t);
  await assert.rejects(a.run("importSoftware",{app:{...diary,permissions:["shell"]}}));
  await assert.rejects(a.run("importSoftware",{app:diary,private:true}));
  const proposal=await a.run("importSoftware",{app:diary});
  assert.deepEqual((await a.run("software")).apps,[]);
  const {id}=await a.confirm(proposal);
  await assert.rejects(a.confirm(proposal));
  const task=text=>({id,text});
  const first=await a.run("useSoftware",task("私有记录"));
  await a.run("discard");
  await assert.rejects(a.confirm(first));
  assert.equal((await a.accept("useSoftware",task("甲"))).text,"甲");
  a.start();
  const newer={...diary,version:2,steps:[{kind:"trim"},{kind:"append"}]};
  await assert.rejects(a.run("importSoftware",{id,app:{...newer,tests:diary.tests.slice(1)}}));
  await assert.rejects(a.run("importSoftware",{id,app:{...newer,steps:[{kind:"store"}]}}));
  assert.equal((await a.accept("importSoftware",{id,app:newer})).version,2);
  assert.equal((await a.accept("rollbackSoftware",{id})).version,1);
  assert.equal((await a.accept("useSoftware",task("乙"))).text,"甲\n乙");
  await a.accept("disableSoftware",{id});
  await assert.rejects(a.run("useSoftware",task("丙")));
  await a.accept("removeSoftware",{id});
  assert.deepEqual((await a.run("software")).apps,[]);
});
test("软件与测试可迁移，运行授权与软件状态留在本机，升级后重验",async t=>{
  const sync={directory:folder(),password:randomUUID()};
  const a=host(t,{sync}),b=host(t,{sync});
  const {id}=await a.accept("importSoftware",{app:diary});
  await a.accept("useSoftware",{id,text:"不会传输的记录"});
  for(const x of [a,b])await x.accept("syncLink",{groups:["apps"]});
  await a.run("syncNow");
  assert(!JSON.stringify(await require(path.join(root,"syncTransportV4.cjs")).createTransport(sync).read()).includes("不会传输"));
  await b.run("syncNow");await b.accept("syncReview");
  await assert.rejects(b.run("useSoftware",{id,text:"记录"}));
  await b.accept("enableSoftware",{id});
  assert.equal((await b.accept("useSoftware",{id,text:"新"})).text,"新");
  const newer={...diary,version:2,steps:[{kind:"trim"},{kind:"append"}]};
  await a.accept("importSoftware",{id,app:newer});await a.run("syncNow");await b.run("syncNow");
  await b.accept("syncReview");b.start();
  assert.equal((await b.run("softwareInfo",{id})).enabled,false);
  await b.accept("enableSoftware",{id});
  assert.equal((await b.accept("useSoftware",{id,text:"乙"})).text,"新\n乙");
  assert.equal((await b.run("syncNow")).sent.length,0);
});
test("切换环境不继承自动创作许可、软件、终端同步授权和秘密",async t=>{
  const sync={directory:folder(),password:randomUUID()};
  const a=host(t,{sync});
  const password=randomUUID(),saved=await a.run("export",{password});
  await a.accept("importSoftware",{app});
  await a.accept("softwarePolicy",{enabled:true});
  await a.accept("syncLink",{groups:["apps"],automatic:true});
  const meta=await a.run("syncStatus");
  assert(!JSON.stringify(meta).includes(sync.password));
  await a.accept("import",{password,base64:saved.base64});
  a.start();
  assert.equal((await a.run("syncStatus")).linked,false);
  assert.equal((await a.run("software")).policy,null);
  assert.equal((await a.run("software")).apps.length,0);
  await assert.rejects(a.run("syncNow"));
  assert.equal(fs.readdirSync(sync.directory).length,0);
});
test("项目授权绑定已装入的软件版本，中途停用则暂停，不得发布",async t=>{
  const a=host(t);
  const {id:software}=await a.accept("importSoftware",{app});
  await a.accept("resource",{name:"数据",text:"1,2,3"});
  const ids=(await a.run("status")).resources.map(r=>r.id);
  await assert.rejects(a.run("mission",{ids,software,model:false,archive:true,formats:["csv"]}));
  const {id}=await a.accept("mission",{ids,software,model:false});
  await a.run("tick",{singleStage:true});
  await a.accept("disableSoftware",{id:software});
  await assert.rejects(a.run("tick",{id}),/已改变/);
  assert.equal((await a.run("missionStatus",{id})).status,"paused");
  assert.equal((await a.run("status")).resources.length,1);
});
const programs=["syntax","archive","diff"];
const active=require("../electron/programsV4.cjs").createPrograms(programs).describe().every(x=>x.available);
test("实际调用必须在审批后，拒绝过期、调包、路径和未授权操作，输出不覆盖输入",{skip:active?false:"缺少已核验程序"},async t=>{
  const dir=folder(),names=["base.js","next.js"],files=names.map(n=>path.join(dir,n));
  const src=n=>"export function add(x){return x+"+n+"}\n";
  files.forEach((file,i)=>fs.writeFileSync(file,src(i)));
  const a=host(t,{handoff:{directory:dir,inputs:names,write:true}});
  const args={action:"diff",files:names,write:true};
  await assert.rejects(a.run("program",args));
  a.start({programs});
  for(const patch of [{private:true},{action:"launch"},{files:["../base.js","next.js"]},{args:["--version"]}]){
    await assert.rejects(a.run("program",{...args,...patch}));
  }
  const p=await a.run("program",args);
  assert.equal(fs.readdirSync(dir).length,2);
  fs.writeFileSync(files[1],src(7));
  await assert.rejects(a.confirm(p),/改变/);
  const syntax=await a.accept("program",{action:"syntax",files:[names[1]],write:true});
  assert(syntax.valid);
  assert.equal(syntax.receipt.files[0].name,"syntax.txt");
  const diff=await a.accept("program",args);
  assert.match(diff.text,/x\+7/);
  assert.equal(diff.receipt.files[0].name,"changes.txt");
  const zip=await a.accept("program",{...args,action:"archive"});
  assert.equal(zip.receipt.files[0].name,"bundle.zip");
  assert.equal(fs.readFileSync(files[1],"utf8"),src(7));
  assert.equal(fs.readdirSync(dir).length,5);
});
