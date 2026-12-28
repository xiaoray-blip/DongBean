"use strict";
// Two separately encrypted vaults and one transport. Only the clock advances
// synthetically. Dispatch, checkpointing, approvals and the poll timer are real.
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {compile}=require("./compile-engine.cjs");
const parent=fs.realpathSync.native(os.tmpdir());
const create=()=>fs.mkdtempSync(path.join(parent,"dongbean-replica-"));
function check(root){
  const real=fs.realpathSync.native(root);
  assert.equal(real,root);
  assert.equal(path.dirname(real),parent);
  assert.match(path.basename(real),/^dongbean-replica-[a-zA-Z0-9_-]{6}$/);
  assert(!fs.lstatSync(real).isSymbolicLink());
  return real;
}
function clean(root){fs.rmSync(check(root),{recursive:true,maxRetries:5,retryDelay:120})}
let build,openEngine,createTransport;
before(async()=>{
  build=create();
  await compile(check(build));
  ({openEngine}=require(path.join(build,"engine.cjs")));
  ({createTransport}=require(path.join(build,"syncTransportV4.cjs")));
});
after(()=>{if(build)clean(build)});
function pair(t){
  const root=create();
  const sub=name=>{
    const dir=path.join(check(root),name);
    fs.mkdirSync(dir);
    return dir;
  };
  const sync={directory:sub("combined"),password:randomUUID()};
  const alternate=sub("unrelated");
  let now=new Date(2026,1,2,9,0).getTime();
  const handles=new Set();
  t.after(()=>{for(const h of handles)h.close();clean(root)});
  function device(id){
    const vault={directory:sub(id),password:randomUUID()};
    let engine;
    function start(options={}){
      if(engine){engine.close();handles.delete(engine)}
      engine=openEngine({vault,sync,clock:()=>now,scheduler:false,pollMs:1000,...options});
      handles.add(engine);
    }
    start();
    const run=(op,fields={})=>engine.dispatch({op,...fields});
    const confirm=proposal=>run("confirm",{token:proposal.token});
    const approve=async(op,fields)=>{
      const proposal=await run(op,fields);
      assert(proposal.token,op);
      return confirm(proposal);
    };
    const link=(groups,other={})=>approve("syncLink",{groups,...other});
    const add=async(op,fields)=>{
      const proposal=await run(op,fields);
      await confirm(proposal);return proposal.preview;
    };
    return {vault,start,run,confirm,approve,link,add,snapshot:()=>engine.snapshot(),
      resource:name=>add("resource",{name,text:"材料正文 "+name}),
      sync:()=>run("syncNow"),accept:fields=>approve("syncReview",fields),status:()=>run("syncStatus")};
  }
  return {a:device("machine-a"),b:device("machine-b"),sync,alternate,
    remote:createTransport(sync),advance:minutes=>now+=minutes*60000};
}
async function until(predicate){
  const deadline=Date.now()+15000;
  do{
    try{if(await predicate())return}
    catch(e){if(!/请先结束上一项操作/.test(e.message))throw e}
    await delay(70);
  }while(Date.now()<deadline);
  assert.fail("调度器未在时限内完成同步。");
}
const ids=rows=>rows.map(x=>x.id).sort();

test("只有确认的类别双向传输。隐私请求、设备权限、任务、纠正和未选记忆均不外发",async t=>{
  const {a,b,sync,remote}=pair(t);
  const groups=["resources","patterns","plans","skills","boards"];
  const memory="只在甲机记录的偏好",correction="请附上本机复测记录。",goal="本机待办研究";
  await a.approve("settings",{memory:true,learn:true,level:3});
  await a.approve("remember",{text:memory});
  await a.approve("correction",{question:"怎样提交实验结果？",answer:correction});
  const x=await a.resource("甲机实验");
  await a.approve("mission",{ids:[x.id],text:goal,model:false,delayMinutes:120});
  await a.run("visit",{app:"code"});
  await a.run("visit",{app:"play",private:true});
  await a.run("visit",{app:"lab"});
  assert.equal((await a.status()).linked,false);
  await assert.rejects(a.sync());
  for(const bad of [[],["memory","memory"],["mission"],["training"],["settings"],["archive"]])
    await assert.rejects(a.run("syncLink",{groups:bad}));
  const initial=await a.run("syncLink",{groups});
  assert(!JSON.stringify(initial).includes(sync.password));
  await assert.rejects(a.run("confirm",{token:initial.token,private:true}));
  await a.run("discard");
  assert.equal((await a.status()).linked,false);
  await a.link(groups);
  for(const op of ["syncLink","syncNow","syncReview","syncUnlink","syncStatus"])
    await assert.rejects(a.run(op,{private:true,groups}));
  assert.deepEqual(await remote.read(),{data:null,version:""});
  const result=await a.sync();
  assert.deepEqual(result.sent.sort(),["patterns/local","resources/"+x.id].sort());
  const raw=(await remote.read()).data;
  assert.deepEqual(Object.keys(raw).sort(),["rows","seq","space","v"]);
  assert.deepEqual(raw.rows.map(row=>row.key).sort(),result.sent);
  const model=raw.rows.find(x=>x.key==="patterns/local").value.model;
  assert.equal(model.tail,null);
  assert(model.days[0].hours.lab);
  assert.equal(model.days[0].hours.play,undefined);
  for(const s of [a.vault.directory,a.vault.password,sync.password,goal,correction,memory])
    assert(!JSON.stringify(raw).includes(s));
  await b.link(groups);
  const y=await b.resource("乙机实验");
  const exchange=await b.sync();
  assert.deepEqual(exchange.sent,["resources/"+y.id]);
  assert.deepEqual(exchange.pending.map(x=>x.key).sort(),result.sent);
  assert.deepEqual(ids((await b.run("status")).resources),[y.id]);
  assert.equal((await b.accept()).applied,2);
  const state=await b.run("status");
  assert.equal(state.learn,false);assert.equal(state.memory,false);assert.equal(state.entries,0);
  assert.deepEqual(ids(state.resources),[x.id,y.id].sort());
  assert.deepEqual((await b.run("continuity")).missions,[]);
  assert.equal((await b.run("growth")).available,0);
  assert.deepEqual((await a.sync()).pending.map(x=>x.key),["resources/"+y.id]);
  await a.accept();
  a.start();b.start();
  assert.deepEqual((await a.sync()).sent,[]);
  assert.deepEqual((await b.sync()).pending,[]);
  assert.equal((await a.run("continuity")).missions.length,1);
  assert.equal((await a.run("growth")).available,1);
  assert.equal((await a.run("status")).entries,1);
  assert.equal((await a.run("syncUnlink")).linked,false);
  a.start();
  await assert.rejects(a.sync());
  assert.deepEqual(ids((await a.run("status")).resources),[x.id,y.id].sort());
});

test("计划在两端独立勾选不同步骤，冲突只可逐个决定，保留两份与本机优先都能收敛",async t=>{
  const {a,b}=pair(t);
  await a.link(["plans"]);await b.link(["plans"]);
  const plans=[];
  for(const name of ["复现实验","核对数据"])
    plans.push(await a.add("plan",{apps:["study","code","lab"],name}));
  const [first,second]=plans;
  const key=p=>"plans/"+p.id;
  const steps=async client=>(await client.snapshot()).shelf.flows.filter(x=>x.steps.length)
    .map(f=>({id:f.id,name:f.name,done:f.steps.map(x=>x.done)})).sort((x,y)=>x.id.localeCompare(y.id));
  await a.sync();await b.sync();await b.accept();
  for(const p of plans){
    await a.approve("finish",{plan:p.id,key:p.steps[0].key});
    await b.approve("finish",{plan:p.id,key:p.steps[1].key});
  }
  await a.sync();
  const divergent=await b.sync();
  assert.deepEqual(divergent.sent,[]);
  assert.equal(divergent.pending.length,2);
  assert(divergent.pending.every(x=>x.conflict&&!x.removed));
  await assert.rejects(b.run("syncReview"));
  await assert.rejects(b.run("syncReview",{key:key(first)}));
  const copy=await b.accept({key:key(first),choice:"both"});
  assert.equal(copy.keys.length,2);
  await b.accept({key:key(second),choice:"local"});
  const rows=await steps(b);
  assert.equal(rows.length,3);
  assert.deepEqual(rows.find(r=>r.id===first.id).done,[true,false,false]);
  assert.deepEqual(rows.find(r=>!plans.some(p=>p.id===r.id)).done,[false,true,false]);
  assert.deepEqual(rows.find(r=>r.id===second.id).done,[false,true,false]);
  assert.equal((await b.sync()).sent.length,2);
  assert.equal((await a.sync()).pending.length,2);
  await a.accept();
  assert.deepEqual(await steps(a),rows);
  const final=await b.sync();
  assert.deepEqual(final.pending,[]);assert.deepEqual(final.sent,[]);
});

test("同一材料两地改写，逐项查看双方正文后采用远端，未选择的记忆保持原样",async t=>{
  const {a,b,remote}=pair(t);
  await a.approve("settings",{memory:true});
  const note=await a.add("remember",{text:"步进扫频实验需保留原始输出"});
  const {id}=await a.resource("观察记录");
  const key="resources/"+id;
  await a.link(["memory","resources"]);await b.link(["resources"]);
  await a.sync();
  assert.deepEqual((await b.sync()).pending.map(x=>x.key),[key]);
  await b.accept();
  await a.approve("editResource",{id,text:"甲机复测了三个样本"});
  await b.approve("editResource",{id,text:"乙机复测了四个样本"});
  await a.sync();
  const {pending,sent}=await b.sync();
  assert.deepEqual(sent,[]);
  assert.equal(pending.length,1);assert(pending[0].conflict);
  const proposal=await b.run("syncReview",{key,choice:"incoming"});
  const [{local,incoming}]=proposal.preview.edits;
  assert.equal(local.text,"乙机复测了四个样本");
  assert.equal(incoming.text,"甲机复测了三个样本");
  assert.equal((await b.run("read",{resource:id})).text,local.text);
  await b.confirm(proposal);
  assert.equal((await b.run("read",{resource:id})).text,incoming.text);
  await b.resource("新增实验");
  assert.equal((await b.sync()).sent.length,1);
  assert.equal((await b.snapshot()).memory.entries.length,0);
  const {data}=await remote.read();
  assert.deepEqual(data.rows.find(x=>x.key==="memory/"+note.id).value,note);
});

test("删除记忆必须单项明确批准，批量核对不会删除，撤销确认不会改动本机",async t=>{
  const {a,b,remote}=pair(t);
  await a.approve("settings",{memory:true});
  const x=await a.add("remember",{text:"本周使用周报模板"});
  await a.link(["memory"]);await b.link(["memory"]);
  await a.sync();await b.sync();await b.accept();
  const key="memory/"+x.id;
  await a.approve("forget",{id:x.id});
  const y=await a.add("remember",{text:"本周改用演示文稿"});
  await a.sync();
  assert.equal((await remote.read()).data.rows.find(r=>r.key===key).value,null);
  const diff=await b.sync();
  assert.equal(diff.pending.length,2);
  assert(diff.pending.find(i=>i.key===key).removed);
  const batch=await b.accept();
  assert.deepEqual(batch.keys,["memory/"+y.id]);
  assert.deepEqual(ids((await b.snapshot()).memory.entries),[x.id,y.id].sort());
  await assert.rejects(b.run("syncReview"));
  await assert.rejects(b.run("syncReview",{key}));
  const preview=await b.run("syncReview",{key,choice:"incoming"});
  assert.equal(preview.preview.edits[0].incoming,null);
  await b.run("discard");await assert.rejects(b.confirm(preview));
  assert.equal((await b.snapshot()).memory.entries.length,2);
  await b.accept({key,choice:"incoming"});
  await assert.rejects(b.run("undo"));
  b.start();
  assert.deepEqual(ids((await b.snapshot()).memory.entries),[y.id]);
  assert.equal((await b.run("status")).memory,false);
  assert.deepEqual((await b.sync()).sent,[]);
});

test("已加密的异常远端条目仍需验证，不能借资料传入本机授权或执行权限",async t=>{
  const {a,b,remote}=pair(t);
  const x=await a.resource("公开摘要");
  await a.link(["resources"]);await a.sync();
  await b.link(["resources"]);
  const {data,version}=await remote.read();
  const unknown=structuredClone(data);
  unknown.seq++;
  unknown.rows.push({key:"permissions/active",value:{id:"active",write:true}});
  const changed=await remote.write(unknown,version);
  await assert.rejects(b.sync());
  const extended=structuredClone(data);
  extended.seq+=2;
  extended.rows[0].value.runOnOpen=true;
  await remote.write(extended,changed.version);
  await assert.rejects(b.run("syncReview"));
  assert.deepEqual((await b.run("status")).resources,[]);
  await assert.rejects(b.run("read",{resource:x.id}));
  assert.deepEqual((await b.run("continuity")).missions,[]);
});

test("预览过期和快照回退均不覆盖本机内容，核对后可恢复",async t=>{
  const {a,b,remote}=pair(t);
  await a.link(["resources"]);await b.link(["resources"]);
  const x=await a.resource("第一份");
  await a.sync();
  const older=await remote.read();
  await b.sync();
  const stale=await b.run("syncReview");
  const y=await a.resource("第二份");
  await a.sync();
  await assert.rejects(b.confirm(stale),/改变|重新核对/);
  assert.deepEqual((await b.run("status")).resources,[]);
  await b.sync();await b.accept();
  const current=await remote.read();
  const rollback=await remote.write(older.data,current.version);
  await assert.rejects(b.sync(),/回退/);
  assert.deepEqual(ids((await b.run("status")).resources),[x.id,y.id].sort());
  const altered=structuredClone(current.data);
  altered.rows[0].value.text="同一版本的另一份内容";
  const replaced=await remote.write(altered,rollback.version);
  await assert.rejects(b.sync(),/同一版本/);
  await remote.write(current.data,replaced.version);
  assert.equal((await b.sync()).failures,0);
  assert.equal((await b.run("read",{resource:x.id})).text,x.text);
});

test("授权与目录绑定，失联重试后停用自动发送，恢复口令可再次同步",async t=>{
  const {a,b,sync,alternate,remote}=pair(t);
  await a.link(["resources"],{automatic:true,minutes:1});
  await a.resource("仅在指定位置交换");
  await a.sync();
  const unchanged=await remote.read();
  const other={...sync,directory:alternate};
  a.start({sync:other});
  assert.equal((await a.status()).linked,false);
  await assert.rejects(a.sync());
  assert.deepEqual(fs.readdirSync(alternate),[]);
  a.start({sync:{...sync,password:randomUUID()}});
  for(let i=1;i<=3;i++){
    await assert.rejects(a.sync());
    const status=await a.status();
    assert.equal(status.failures,i);assert(status.error);
  }
  assert.deepEqual(await remote.read(),unchanged);
  a.start();
  assert.equal((await a.status()).automatic,false);
  await b.link(["resources"]);
  const y=await b.resource("另一设备新增");
  await b.sync();
  const recovered=await a.sync();
  assert.equal(recovered.failures,0);assert.equal(recovered.error,"");
  assert.deepEqual(recovered.pending.map(x=>x.key),["resources/"+y.id]);
  await a.accept();
  assert.equal((await a.run("read",{resource:y.id})).text,y.text);
});

test("真实定时器按批准间隔运行，停止及重启不再发送，明确恢复后重新调度",async t=>{
  const {a,b,remote,advance}=pair(t);
  await a.resource("初始记录");
  await a.link(["resources"],{automatic:true,minutes:1});
  a.start({scheduler:true});
  await until(async()=>(await a.status()).revision===1);
  const first=await remote.read();
  await a.resource("下一轮记录");
  await a.run("stop");
  a.start({scheduler:true});
  advance(2);
  await delay(1400);
  assert.deepEqual(await remote.read(),first);
  await a.approve("resumeWork");
  await until(async()=>(await a.status()).revision===2);
  await b.link(["resources"],{automatic:true,minutes:1});
  b.start({scheduler:true});
  await until(async()=>(await b.status()).pending.length===2);
  assert.deepEqual((await b.run("status")).resources,[]);
  await b.accept();
  assert.equal((await b.run("status")).resources.length,2);
  const before=await remote.read();
  await a.resource("本次停止，不发送");
  const pending=assert.rejects(a.sync());
  await a.run("stop");await pending;
  assert.deepEqual(await remote.read(),before);
});
