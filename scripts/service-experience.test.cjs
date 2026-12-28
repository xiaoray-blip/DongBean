"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {openVault}=require("../electron/vaultV3.cjs");
const {create}=require("../electron/feedbackCenter.cjs");

const full={enabled:true,habits:true,memory:true,includePreferences:true};
const disabled={enabled:false,order:[],items:[],taste:{}};
function setup({vault,persistence=true}={}){
  const data=vault?.initial?.jobs??{examples:[],paused:false};
  const config={learningAllowed:true,needsAllowed:true,quiet:false,approvals:[],writes:0};
  let day=0;
  const center=create({data,persistence,now:()=>new Date(2026,1,10+day,9).valueOf(),context:()=>config,
    quiet:()=>config.quiet,approve:async kind=>{config.approvals.push(kind)},
    save:()=>{config.writes++;vault?.save({version:3,jobs:data})}});
  const send=(action,args)=>center.handle({op:"feedbackCenter",action,...args});
  const event=(service,event,session=randomUUID())=>send("experience",{service,event,session});
  async function use(service,outcome="success"){
    const session=randomUUID();
    await event(service,"open",session);return event(service,outcome,session);
  }
  return {send,event,use,center,data,config,enable:(opts)=>send("configure",{...full,...opts}),later:(n=1)=>{day+=n}};
}

test("档案、学习、记忆和会话各自控制读写，暂停与隐私不采样",async()=>{
  const noVault=setup({persistence:false});
  assert.deepEqual(await noVault.use("study"),disabled);
  assert.equal(noVault.config.writes,0);
  const {send,event,enable,use,data,config,center}=setup();
  assert.deepEqual(await send("suggestions"),disabled);
  assert.deepEqual(await use("study"),disabled);
  assert.equal(data.feedback,undefined);
  await enable({memory:false});
  assert.deepEqual(await use("study"),disabled);
  await enable();
  assert.deepEqual(config.approvals,["feedbackConsent","feedbackConsent"]);
  await send("taste",{role:"student",intent:"learn",time:"morning"});
  const before=structuredClone(data),writes=config.writes;
  await assert.rejects(send("experience",{private:true,event:"keep",service:"create",session:randomUUID()}));
  for(const [target,flag] of [[config,"learningAllowed"],[config,"needsAllowed"],[config,"quiet"],[data,"paused"]]){
    const session=randomUUID();
    await event("study","open",session);
    target[flag]=!target[flag];
    assert.deepEqual(await send("suggestions"),disabled);
    assert.deepEqual(await event("study","success",session),disabled);
    assert.deepEqual(await send("taste",{role:"creator"}),disabled);
    assert.equal(center.recall("needs","怎么学习？"),null);
    target[flag]=!target[flag];
    await event("study","success",session);
  }
  assert.equal(config.writes,writes);assert.deepEqual(data,before);
});

test("仅接受固定类别，偏好先影响建议，只有主动保留决定起点，忘记后恢复",async()=>{
  const {send,enable,event,config}=setup();
  await enable();
  const args={service:"study",event:"open",session:randomUUID()};
  const writes=config.writes;
  for(const invalid of [{service:"__proto__"},{event:"exposure"},{service:"constructor"},{session:"abc"},{path:"file:///x"},{title:"text"}]){
    await assert.rejects(send("experience",{...args,...invalid}));
  }
  for(const invalid of [{},{role:"student",intent:"unknown"},{role:"constructor"},{time:"08:15"},{role:"student",draft:"text"},{clear:true,time:"morning"}]){
    await assert.rejects(send("taste",invalid));
  }
  assert.equal(config.writes,writes);
  await send("taste",{role:"creator"});
  const picked=await send("taste",{intent:"learn",time:"morning"});
  assert.equal(picked.order[0],"study");assert.equal(picked.resume,undefined);
  assert.equal(picked.preferredService,"study");
  assert.deepEqual(picked.taste,{role:"creator",intent:"learn",time:"morning"});
  const pinned=await event("focus","keep");
  assert.equal(pinned.order[0],"focus");assert.equal(pinned.resume,"focus");
  assert.equal(pinned.items[0].positive,0);
  const moved=await event("media","keep");
  assert.equal(moved.resume,"media");assert.equal(moved.items.filter(x=>x.kept).length,1);
  const removed=await event("media","forget");
  assert.equal(removed.resume,undefined);assert.equal(removed.order[0],"study");
  assert.deepEqual((await send("taste",{clear:true})).taste,{});
});

test("浏览、沉默和重复上报不计分，跨日实际成果才调整建议，联用偏好需授权入池",async()=>{
  const {enable,send,use,event,center,later,data,config}=setup();
  await enable({includePreferences:false});
  const session=randomUUID(),writes=config.writes;
  await event("study","export");
  await event("study","open",session);
  await event("study","export",session);
  await event("study","reuse",session);
  assert.equal(config.writes,writes);
  const single=await event("study","success",session);
  assert.equal(single.items[0].positive,1);assert.notEqual(single.order[0],"study");
  for(let i=0;i<6;i++)await event("study","export",session);
  assert.equal(config.writes,writes+2);
  assert.equal((await send("suggestions")).items[0].positive,1);
  later();
  await event("study","success",session);
  assert.equal(config.writes,writes+2);
  const twice=await use("study","reuse");
  assert.equal(twice.order[0],"study");assert.equal(twice.resume,undefined);
  assert.deepEqual(center.recall("needs","阅读学习").keys,[]);
  later();
  const repeat=await use("study");
  assert.equal(repeat.resume,undefined);
  assert.equal(repeat.items[0].positive,3);
  assert.deepEqual(center.recall("needs","阅读学习").keys,["service:study"]);
  assert.deepEqual(center.recall("crawler","阅读学习").keys,[]);
  assert.equal(data.examples.length,0);
  await enable();
  assert.equal(data.examples.length,1);
  const example=data.examples[0];
  assert.equal(example.preferenceKey,"service:study");
  assert.equal(example.sourceEngine,"learning");assert.equal(center.usable(example),true);
  assert.equal(data.policy,undefined);
  later(46);
  assert.deepEqual((await send("suggestions")).items,[]);
  assert.equal(center.usable(example),false);
  assert.deepEqual(center.recall("needs","阅读学习").keys,[]);
  await use("study");
  assert.equal(data.examples.length,0);
});

test("首次成功执行导入的工具可以记作复用，没有任务成果的下载不计分",async()=>{
  const {use,enable,send}=setup();
  await enable();
  await use("study","export");
  await use("compare","export");
  await use("create","reuse");
  const items=(await send("suggestions")).items;
  assert.equal(items.length,1);assert.equal(items[0].service,"create");
  assert.equal(items[0].positive,1);
});

test("专注撤回只回退本轮，跨日证据、主动固定、已入池样例与计划均保留",async()=>{
  const a=setup();await a.enable();
  await a.event("focus","keep");
  for(let i=0;i<3;i++){await a.use("focus");a.later()}
  const example=a.data.examples.find(x=>x.preferenceKey==="service:focus");
  assert.ok(example);a.data.policy={enabled:true};
  const before=structuredClone(a.data),session=randomUUID();
  await a.event("focus","open",session);
  assert.equal((await a.event("focus","success",session)).items[0].positive,4);
  const undone=await a.event("focus","undo",session);
  assert.equal(undone.resume,"focus");
  assert.deepEqual(a.data,before);assert.ok(a.center.usable(example));
  const writes=a.config.writes;
  for(const event of ["undo","success","export"])await a.event("focus",event,session);
  assert.equal(a.config.writes,writes);
  assert.equal((await a.use("focus")).items[0].positive,4);
  const duplicate=randomUUID();
  await a.event("focus","open",duplicate);await a.event("focus","success",duplicate);
  assert.equal((await a.event("focus","undo",duplicate)).items[0].positive,4);
  assert.equal((await a.send("suggestions")).resume,"focus");
});

test("首次专注撤回移除本轮新增记录，撤回不可逆转之后主动更换的起点",async()=>{
  const a=setup();await a.enable();
  const session=randomUUID();await a.event("focus","open",session);
  await a.event("focus","success",session);
  assert.deepEqual((await a.event("focus","undo",session)).items,[]);
  await a.event("focus","keep");
  const next=randomUUID();await a.event("focus","open",next);
  await a.event("focus","success",next);await a.event("study","keep");
  const undone=await a.event("focus","undo",next);
  assert.equal(undone.resume,"study");assert.equal(undone.items.some(s=>s.service==="focus"),false);
});

test("失败、撤销与忘记及时撤回候选、起点和关联自动计划，其他样例不受影响",async()=>{
  for(const stop of ["failed","undo","forget"]){
    const {enable,send,use,event,center,later,data}=setup();
    await enable();
    data.examples.push({question:"独立的问题",answer:"无关样例。"});
    for(let i=0;i<3;i++){later();await use("compare")}
    assert.equal(data.examples.length,1);
    await event("compare","keep");
    assert.equal(data.examples.length,2);
    const example=data.examples[1];
    data.policy={enabled:true};
    const after=await use("compare",stop);
    assert.equal(after.resume,undefined);assert.equal(data.examples.length,1);
    assert.equal(data.policy,null);assert.equal(center.usable(example),false);
    assert.deepEqual(center.recall("needs","对比数据").keys,[]);
    if(stop!=="forget"){
      assert.equal(after.items[0].negative,1);assert.equal(after.order.at(-1),"compare");
      assert.equal((await use("compare","export")).items[0].positive,0);
      await event("compare","forget");
    }
    assert.deepEqual((await send("suggestions")).items,[]);
  }
});

test("本机加密档案跨重启仅保留类别和计数，旧会话无法重放，清除后不恢复",async t=>{
  const parent=fs.realpathSync.native(os.tmpdir());
  const directory=fs.mkdtempSync(path.join(parent,"dongbean-service-"));
  const options={directory,password:randomUUID()};
  let vault=openVault(options);
  t.after(()=>{
    vault.close();
    assert.equal(path.dirname(fs.realpathSync.native(directory)),parent);
    assert.match(path.basename(directory),/^dongbean-service-[\w-]{6}$/);
    fs.rmSync(directory,{recursive:true,maxRetries:6,retryDelay:200});
  });
  const fixture=setup({vault}),session=randomUUID();
  await fixture.enable();
  await fixture.send("taste",{role:"creator",intent:"create"});
  await fixture.event("create","open",session);
  await fixture.event("create","success",session);
  await fixture.send("experience",{session,service:"create",event:"export",method:"stats"});
  fixture.later();
  await reuseRecipe(fixture,"stats");
  await fixture.event("create","keep");
  const before=await fixture.send("suggestions");
  assert.equal(before.items[0].method,"stats");
  vault.close();
  const disk=fs.readFileSync(path.join(directory,"profile-v3.sqlite"));
  assert.equal(disk.includes("service:create"),false);assert.equal(disk.includes("creator"),false);
  vault=openVault(options);
  assert.equal(JSON.stringify(vault.initial).includes(session),false);
  const next=setup({vault});next.later();
  assert.deepEqual(await next.send("suggestions"),before);
  await next.event("create","export",session);
  assert.equal(next.config.writes,0);
  await next.send("forget",{key:"service:create"});
  assert.equal((await next.send("suggestions")).resume,undefined);
  await next.send("clear");vault.close();
  vault=openVault(options);
  assert.equal(vault.initial.jobs.feedback,undefined);
  assert.deepEqual(await setup({vault}).send("suggestions"),disabled);
});

test("需求引擎已采纳的安排能影响入口排序，引导预览和静默不自动设为起点",async()=>{
  const {enable,send,center,later}=setup();
  await enable({includePreferences:false});
  const preview={flows:[{day:1,mode:"grid",steps:[{kind:"library"},{kind:"pad"}]}]};
  const staged=()=>{const token=randomUUID();center.record({op:"needApply"},{token,preview});return token};
  const ignored=staged();center.record({op:"discard",token:ignored},{});
  assert.equal((await send("suggestions")).order[0],"compare");
  for(let i=0;i<2;i++){
    const token=staged();
    center.record({op:"confirm",token},{applied:true});
    later();
  }
  const suggestions=await send("suggestions");
  assert.equal(suggestions.order[0],"study");assert.equal(suggestions.resume,undefined);
  assert.equal(suggestions.preferredService,"study");
  assert.deepEqual(suggestions.items,[]);
  assert.equal(JSON.stringify(suggestions).includes("library"),false);
});

test("类别池达到上限时仍保留主动设置的起点，隐私会话切断旧任务",async()=>{
  const {send,event,enable,center,data}=setup();
  const {limit}=require("../electron/feedbackSignals.cjs");
  await enable({includePreferences:false});
  await event("focus","keep");
  const rows=data.feedback.signals.rows;
  for(let i=1;i<limit;i++)rows.push({key:"unknown:"+i});
  center.record({op:"visit",app:"media"},{recorded:true});
  const session=randomUUID();
  await event("study","open",session);
  center.record({op:"visit",private:true},{});
  const result=await event("study","success",session);
  assert.equal(result.items.length,1);assert.equal(result.resume,"focus");
  assert.equal((await send("suggestions")).order[0],"focus");
  assert.equal(rows.length,limit);
});

async function exported(fixture,service,method,staged=false){
  const session=randomUUID();
  await fixture.event(service,"open",session);
  await fixture.send("experience",{event:"success",service,session,...(staged?{method}:{})});
  return fixture.send("experience",{event:"export",service,session,...(staged?{}:{method})});
}
async function reuseRecipe(fixture,method){
  const session=randomUUID();
  await fixture.event("create","open",session);
  return fixture.send("experience",{event:"reuse",service:"create",session,method});
}

test("仅在服务成果导出或执行复用后跨日学习同一方法，单日不预选也不改变起点",async()=>{
  for(const [service,values] of [["compare",["changes","all"]],["study",["recall","excerpt"]],["create",["list","stats","csv","budget","unit"]]]){
    for(const method of values){
      const fix=setup();await fix.enable();
      assert.equal((await fix.send("suggestions")).preferredService,undefined);
      const session=randomUUID();
      await fix.event(service,"open",session);
      await fix.send("experience",{session,service,method,event:"export"});
      assert.deepEqual((await fix.send("suggestions")).items,[]);
      await fix.send("experience",{session,service,method,event:"success"});
      assert.equal(JSON.stringify(fix.data).includes("methodEvidence"),false);
      const act=()=>service==="create"?reuseRecipe(fix,method):exported(fix,service,method);
      const first=await act();
      assert.equal(first.items[0].method,undefined);
      assert.equal(first.preferredService,undefined);
      assert.equal((await act()).items[0].method,undefined);
      fix.later();
      const second=await exported(fix,service,method,true);
      assert.equal(second.preferredService,service);assert.equal(second.resume,undefined);
      assert.equal(second.items[0].method,method);
      assert.equal(fix.data.examples.length,0);
      fix.later();await act();
      assert.equal(fix.data.examples.length,1);
      assert.equal(fix.center.usable(fix.data.examples[0]),true);
      assert.deepEqual(fix.center.recall("needs","下一次怎么安排").keys,["service:"+service]);
    }
  }
});

test("跨类别、自由输入、文件和参数均拒绝，同日冲突使旧建议和旧样例失效",async()=>{
  const fix=setup();await fix.enable();
  const event={service:"compare",event:"export",session:randomUUID()};
  const before=structuredClone(fix.data);
  for(const bad of [{method:"csv"},{method:"constructor"},{method:"toString"},{method:"__proto__"},
    {method:null},{method:["all"]},{method:"file:///private"},{method:"changes",name:"custom"},
    {method:"all",params:["x"]},{service:"focus",method:"recall"},{service:"media",method:"excerpt"}]){
    await assert.rejects(fix.send("experience",{...event,...bad}));
  }
  assert.deepEqual(fix.data,before);
  for(let i=0;i<3;i++){fix.later();await exported(fix,"compare","all")}
  const old=fix.data.examples[0];
  assert.match(old.answer,/全部条目/);
  assert.match(fix.center.recall("needs","对照表格").context,/先展示全部/);
  const conflict=await exported(fix,"compare","changes");
  assert.equal(conflict.items[0].method,undefined);assert.equal(conflict.items[0].positive,3);
  assert.equal(fix.center.usable(old),false);
  assert.doesNotMatch(fix.center.recall("needs","对照表格").context,/先展示全部/);
  await exported(fix,"compare","changes");
  fix.later();
  assert.equal((await exported(fix,"compare","changes")).items[0].method,undefined);
  fix.later();
  assert.equal((await exported(fix,"compare","changes")).items[0].method,"changes");
  assert.match(fix.data.examples[0].answer,/先列出差异项/);
  fix.later(44);await fix.use("compare");
  fix.later(2);
  assert.equal((await fix.send("suggestions")).items[0].method,undefined);
  assert.doesNotMatch(fix.center.recall("needs","对照表格").context,/先列出差异项/);
  assert.equal(fix.center.usable(fix.data.examples[0]),false);
});

test("方法可在失败、撤销和忘记后即时撤回，重新使用须重新跨日积累",async()=>{
  for(const event of ["failed","undo","forget"]){
    const fix=setup();await fix.enable();
    await reuseRecipe(fix,"unit");fix.later();
    assert.equal((await reuseRecipe(fix,"unit")).items[0].method,"unit");
    const after=await fix.use("create",event);
    assert.equal(after.items[0]?.method,undefined);
    assert.equal(after.preferredService,undefined);
    assert.equal(JSON.stringify(fix.data.feedback).includes("methodEvidence"),false);
    fix.later();
    assert.equal((await reuseRecipe(fix,"unit")).items[0].method,undefined);
  }
});
