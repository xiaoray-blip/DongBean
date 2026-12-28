"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {randomUUID,createHash}=require("node:crypto");
const {test,before,after}=require("node:test"),assert=require("node:assert/strict");
const {compile}=require("./compile-engine.cjs");
const tmp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(tmp,"dongbean-projects-"));
const folder=()=>fs.mkdtempSync(path.join(root,"suite-"));
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
let open,builder,build;
before(async()=>{
  await compile(root);
  builder=require(path.join(root,"nativeBuildV7.cjs"));build=builder.buildNative;
  const bridge=require(path.join(root,"continuityV3.cjs")),connect=bridge.connect;
  bridge.connect=opts=>connect({...opts,ask:opts.options.answer});
  open=require(path.join(root,"engine.cjs")).openEngine;
});
after(()=>{
  assert.equal(fs.realpathSync.native(root),root);assert.equal(path.dirname(root),tmp);
  assert.match(path.basename(root),/^dongbean-projects-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:160});
});
const app={v:1,name:"整理",version:1,steps:[{kind:"upper"}],stateful:false,tests:[{input:"a",expected:"A"}]};
const clean={...app,name:"去掉空白",steps:[{kind:"trim"}],tests:[{input:" c ",expected:"c"}]};
test("只给需求先拟定用例，单独确认后才设计窗口，生成结果没有调用操作系统的授权",async t=>{
  if(!builder.describeNative().available)return t.skip("需要本机的已核验工具链");
  const replies=[JSON.stringify({name:"文献名",tests:[{input:"big",expected:"BIG"},{input:"idea",expected:"IDEA"}]}),
    JSON.stringify({steps:["upper"]})];
  const a=host(t,{answer:async()=>replies.shift()});
  const p=await a.run("inventNative",{text:"把文献名转成全大写"});
  assert.equal(p.kind,"nativeBrief");assert.equal(replies.length,1);
  assert.equal(p.preview.tests.length,2);
  const planning=await a.confirm(p);
  assert.equal(planning.kind,"nativeBuild");assert.equal(planning.preview.gui.title,"文献名");
  assert.deepEqual(fs.readdirSync(a.nativeDir),[]);
  await a.run("discard");assert.equal((await a.run("software")).apps.length,0);
});
test("图形程序从样例推导多字段布局，发布后仍能私有重建，拒绝偷偷降级或调用未授权桌面",async t=>{
  if(!builder.describeNative().available)return t.skip("需要本机的已核验工具链");
  const a=host(t);
  const id=await a.add({...app,name:"算术差",steps:[{kind:"js",code:"const [a,b]=input.split(','); return String(a-b);"}],
    tests:[{input:"8,3",expected:"5"},{input:"5,8",expected:"-3"}]});
  const req={software:[id],gui:"auto"};
  await assert.rejects(a.run("nativeBuild",{...req,gui:{title:"程序",command:"abc"}}));
  const plan=await a.run("nativeBuild",req);
  assert.deepEqual(plan.preview.gui.fields.map(f=>f.kind),["number","number"]);
  const next=await a.confirm(plan);assert(next.preview.checks.includes("win32-gui"));
  const first=await a.confirm(next);assert.equal(first.gui.title,"算术差");
  await assert.rejects(a.run("nativeOpen",{id:first.id}));
  await assert.rejects(a.run("nativeBuild",{previous:first.id,gui:false}));
  assert.equal((await a.run("nativeBuild",{previous:first.id})).preview.gui.fields.length,2);
  a.start();
  const receipt=await a.approve("desktopTransfer",{native:first.id,source:{text:"3,9"}});
  assert.equal(receipt.text,"-6");assert.equal(receipt.nativeProof.sha256,first.sha256);
});
test("从需求直达本机版本，用户取消或试题失败时既不发布也不更改已启用软件",async t=>{
  if(!builder.describeNative().available)return t.skip("需要本机的已核验工具链");
  let block=true;
  const a=host(t,{answer:async()=>JSON.stringify({steps:["upper"]}),
    approveDesktop:async kind=>!(block&&kind==="nativePublish")});
  const request={name:"转大写",text:"将英文转为大写",tests:[{input:"x",expected:"X"},{input:"a",expected:"A"}]};
  await assert.rejects(a.run("inventNative",{...request,command:"bad"}));
  const denied=await a.approve("inventNative",request);
  assert.equal((await a.run("nativeStatus")).releases.length,0);
  await assert.rejects(a.confirm(denied),/取消/);
  assert.equal((await a.run("software")).apps.length,0);assert.deepEqual(fs.readdirSync(a.nativeDir),[]);
  block=false;
  const build=await a.approve("inventNative",request);
  const first=await a.confirm(build),id=first.parts[0].id;
  const update={text:"保持大写，并额外验收",previous:first.id,tests:[{input:"c",expected:"C"}]};
  await assert.rejects(a.approve("inventNative",{...update,trials:[{input:"b",expected:"bad"}]}),/验收/);
  const proposal=await a.approve("inventNative",update);
  const row=await a.run("softwareInfo",{id});
  assert(row.localOnly);assert.equal(row.app.version,1);
  assert.equal((await a.run("nativeStatus")).releases.length,1);
  const second=await a.confirm(proposal);
  assert.equal(second.revision,2);assert.equal(second.passed,3);
  assert.equal((await a.run("softwareInfo",{id})).app.version,2);
  await assert.rejects(a.run("inventNative",update),/更新/);
});
test("教学示例支持明确的回答格式，重启可用，删除示例使其失效",async t=>{
  const a=host(t),id=await a.add(app);
  await a.approve("settings",{learn:true,level:3});
  const shape={id,question:"把输入 {input} 转成大写",prefix:"结果为 ",suffix:"。"};
  await assert.rejects(a.run("answerPattern",shape));
  await a.approve("softwareLessons",{...shape,inputs:["ab","cd","ef"]});
  await assert.rejects(a.run("answerPattern",{...shape,prefix:"错"}));
  await assert.rejects(a.run("answerPattern",{...shape,private:true}));
  const pattern=await a.approve("answerPattern",shape);
  a.start();
  assert.equal((await a.run("answerPatterns"))[0].valid,true);
  const reply=await a.run("ask",{text:"把输入 test 转成大写"});
  assert.equal(reply.via,"software");assert.equal(reply.response,"结果为 TEST。");
  assert.equal((await a.run("growth")).available,3);
  await a.approve("eraseExamples");
  assert.equal((await a.run("answerPatterns"))[0].valid,false);
  await a.approve("forgetPattern",{id:pattern.id});
  assert.deepEqual(await a.run("answerPatterns"),[]);
});
function host(t,opts={}){
  const nativeDir=folder(),adapterDir=folder(),vault={directory:folder(),password:randomUUID()};
  let h;
  const start=(extra={})=>{h?.close();h=open({vault,nativeDir,adapterDir,programs:["table"],...opts,...extra})};
  start();t.after(()=>{h.close();builder.buildNative=build});
  const run=(op,x)=>h.dispatch({op,...x});
  const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
  const approve=async(op,x)=>confirm(await run(op,x));
  const add=async app=>(await approve("importSoftware",{app})).id;
  return {run,start,approve,add,confirm,nativeDir};
}
test("不接受页面指定的路径、命令、执行许可或隐私请求，资料、同步、程序目录不得重合",async t=>{
  const a=host(t,{nativeDir:undefined});
  const id=await a.add(app);
  assert(!(await a.run("nativeStatus")).compiler.available);
  for(const patch of [{},{private:true},{command:"abc"},{nativeDir:folder()},{binary:"program.exe"},{script:"return 1"}])
    await assert.rejects(a.run("nativeBuild",{software:[id],...patch}));
  await assert.rejects(a.run("nativeStatus",{private:true}));
  const d=folder();
  assert.throws(()=>open({nativeDir:d,adapterDir:d}),/独立/);
  assert.throws(()=>open({nativeDir:d,handoff:{directory:d,inputs:[]}}),/独立/);
});
test("生成候选前检查用户的独立样例、旧行为与授权。拒绝额外参数及退化",async t=>{
  const a=host(t);const x=await a.add(app),y=await a.add(clean);
  for(const patch of [{software:[]},{software:[x,x]},{software:[x],tests:[]},{software:[x,y]},
    {software:[x],trials:app.tests},{software:[x],trials:[{input:"apiKey",expected:"A"}]}])
    await assert.rejects(a.run("nativeBuild",patch));
  const p=await a.run("nativeBuild",{software:[x,y],tests:[{input:" b ",expected:"B"},{input:" c ",expected:"D"}]});
  await assert.rejects(a.confirm(p),/验收/);
  assert.deepEqual(fs.readdirSync(a.nativeDir),[]);
  a.start({approveDesktop:async()=>false});
  await assert.rejects(a.approve("nativeBuild",{software:[x]}),/取消/);
  assert.deepEqual(fs.readdirSync(a.nativeDir),[]);
});
test("真实工具链生成两组件程序，双审批、独立复验、重启复用、拒用已交付的被替换程序，回退和撤权",async t=>{
  if(!builder.describeNative().available)return t.skip("需要本机的已核验工具链");
  const calls=[];
  const a=host(t,{approveDesktop:async action=>{calls.push(action);return true}});
  const x=await a.add(app),y=await a.add(clean);
  const request={name:"大写整理",software:[x,y],tests:[{input:" b ",expected:"B"},{input:" d ",expected:"D"}],
    trials:[{input:"e ",expected:"E"}]};
  const first=await a.approve("nativeBuild",request);
  assert.equal(first.kind,"nativePublish");assert.equal(first.preview.passed,3);
  assert.deepEqual(fs.readdirSync(a.nativeDir),[]);
  first.preview.sha256="modified";first.preview.folder="ignored";first.preview.parts.length=0;
  const release=await a.confirm(first);
  assert.deepEqual(calls,["nativeBuild","nativePublish"]);
  await assert.rejects(a.confirm(first));
  assert.equal(release.parts.length,2);
  const filepath=path.join(a.nativeDir,release.folder,"program.exe");
  assert.equal(digest(fs.readFileSync(filepath)),release.sha256);
  assert(!fs.readFileSync(path.join(a.nativeDir,release.folder,"project.json"),"utf8").includes(a.nativeDir));
  fs.writeFileSync(filepath,"replaced");
  a.start();
  const req={source:{text:" team "},native:release.id,programs:["table"]};
  const done=await a.approve("desktopTransfer",req);
  assert.equal(done.text,"TEAM");assert.equal(done.nativeProof.sha256,release.sha256);
  assert.equal(fs.readFileSync(filepath,"utf8"),"replaced");
  const flow=await a.approve("saveDeskRecipe",{ticket:done.ticket,name:"清理"});
  await assert.rejects(a.run("desktopTransfer",{...req,software:[x]}));
  await assert.rejects(a.run("nativeBuild",{previous:release.id,trials:[]}),/移除/);
  await a.approve("importSoftware",{id:x,app:{...app,version:2}});
  await assert.rejects(a.run("runDeskRecipe",{id:flow.id,source:req.source}),/更新/);
  const fresh=await a.approve("nativeBuild",{previous:release.id});
  assert.equal(fresh.preview.revision,2);
  await a.run("discard");await assert.rejects(a.confirm(fresh));
  await a.approve("rollbackSoftware",{id:x});
  assert.equal((await a.run("nativeStatus")).releases[0].matchingSoftware,true);
  await a.approve("nativeForget",{id:release.id});
  assert(fs.existsSync(filepath));await assert.rejects(a.run("desktopTransfer",req));
});
test("经批准的教学操作独立验算，不允许吞入软件测试、私有状态、控制标记或重复答案",async t=>{
  const a=host(t);
  const id=await a.add(app),request={id,question:"整理 {input}",inputs:["bx","cx"]};
  for(const patch of [{inputs:["a"]},{inputs:["b","B"]},{inputs:["secret"]},{inputs:["password"]},{question:"{input}{input}"},
    {inputs:["y"],holdout:true},{private:true},{inputs:["hi"],execute:true},{inputs:[]},{inputs:["\0"]}])
    await assert.rejects(a.run("softwareLessons",{...request,...patch}));
  const p=await a.run("softwareLessons",request);assert.equal(p.kind,"correction");
  assert.deepEqual(p.preview.items.map(r=>r.answer),["BX","CX"]);
  assert.equal((await a.run("growth")).available,0);
  await a.confirm(p);assert.equal((await a.run("growth")).available,2);
  await assert.rejects(a.run("softwareLessons",request));
  const keep=await a.run("softwareLessons",{...request,inputs:["dy","ey"],holdout:true});
  assert(keep.preview.items.every(x=>x.role==="anchor"));await a.confirm(keep);
  assert.equal((await a.run("growth")).checks,2);
  const stateful=await a.add({...app,stateful:true,steps:[{kind:"store"}],tests:[{input:"a",expected:"a",expectedState:"a"}]});
  await assert.rejects(a.run("softwareLessons",{...request,id:stateful}));
  a.start({adapterDir:undefined});await assert.rejects(a.run("softwareLessons",request));
});
test("个人权重须单独选择。模型回复有误时仅建议纠正，取消不训练，匹配时不重复采集",async t=>{
  let response="bad",modes=[];
  const a=host(t,{answer:async(s,q,base)=>{modes.push(base);return response}});
  const id=await a.add(app),req={id,question:"转成大写 {input}",input:"sample"};
  await assert.rejects(a.run("checkAnswer",{...req,private:true}));
  const one=await a.approve("checkAnswer",req);
  assert.equal(one.matched,false);assert.equal(one.answer,"SAMPLE");
  await a.run("discard");await assert.rejects(a.confirm(one));
  a.start({useLearned:true});
  const second=await a.approve("checkAnswer",req);
  assert.equal((await a.run("growth")).available,0);
  assert.equal(second.preview.items[0].answer,"SAMPLE");await a.confirm(second);
  response="NEXT";
  const right=await a.approve("checkAnswer",{...req,input:"next"});
  assert.equal(right.matched,true);assert(!right.token);
  assert.equal((await a.run("growth")).available,1);assert.deepEqual(modes,[true,false,false]);
});
test("程序比对失败时不得发布、写入教学池或将错误答案交给第三方程序",async t=>{
  if(!builder.describeNative().available)return t.skip("需要本机的已核验工具链");
  const a=host(t),id=await a.add(app);
  const item=await a.approve("nativeBuild",{software:[id],trials:[{input:"actual",expected:"ACTUAL"}]});
  const release=await a.confirm(item);
  await assert.rejects(a.run("softwareLessons",{id,question:"验证 {input}",inputs:["actual"]}),/验收题/);
  await assert.rejects(a.run("checkAnswer",{id,release:release.id,question:"验证 {input}",input:" actual "}),/验收题/);
  builder.buildNative=async(_,signal,opts)=>{
    assert.equal(opts.expectedSha256,release.sha256);
    return {sha256:release.sha256,fingerprint:item.preview.fingerprint,passed:2,outputs:["WRONG"]};
  };
  const p=await a.run("softwareLessons",{id,release:release.id,question:"验证 {input}",inputs:["x"]});
  assert.equal(p.kind,"nativeVerify");await assert.rejects(a.confirm(p),/不一致/);
  assert.equal((await a.run("growth")).available,0);
  await assert.rejects(a.approve("desktopTransfer",{native:release.id,source:{text:"x"},programs:["table"]}),/不一致/);
});
