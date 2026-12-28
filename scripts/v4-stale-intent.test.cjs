"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

function session(t){
  const service=createServiceAgent(),taskId=randomUUID();
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:false,items:[],
      platform:{level:4,persistent:false,paused:false,actions:{}}})};
  const send=(event,args={})=>service.handle({action:"platform",event,taskId,...args},host);
  const design=async goal=>(await send("design",{goal})).design;
  const run=(d,text="b\na\nb")=>send("run",{version:d.version,inputs:{[d.fields[0].id]:text}});
  function holdCatalog(){
    const started=Promise.withResolvers(),done=Promise.withResolvers();
    let first=true;
    host.platform={inventory:async({signal})=>{
      if(first){first=false;started.resolve(signal);await done.promise}
      return [];
    },run:async()=>assert.fail("不应调用宿主工具")};
    t.after(done.resolve);
    return {entered:started.promise,release:done.resolve};
  }
  return {send,design,run,holdCatalog};
}

test("E / K 同版旧评价、建议和收起操作不能打断已开始的新一轮执行",async t=>{
  const f=session(t),d=await f.design("逐行去重"),version=d.version;
  const old=await f.run(d,"3\n2\n1\n1"),last=await f.run(d,"4\n3\n2\n2");
  assert.ok(old.suggestion&&last.suggestion);
  assert.notEqual(old.cycle.runId,last.cycle.runId);
  const gate=f.holdCatalog();
  const pending=f.run(d,"3\n2\n1\n1");
  const signal=await gate.entered;
  try{
    for(const prior of [old,last]){
      for(const event of ["satisfied","unsatisfied"])
        await assert.rejects(f.send(event,{version,runId:prior.cycle.runId}));
      for(const event of ["next","dismiss"])
        await assert.rejects(f.send(event,{version,suggestionId:prior.suggestion.id}));
    }
    await assert.rejects(f.send("complete",{version}));
    assert.equal(signal.aborted,false);
  }finally{
    gate.release();
    await pending.catch(()=>{});
  }
  const result=await pending;
  assert.equal(result.verified,true);
  assert.deepEqual(Object.values(result.outputs),["3\n2\n1"]);
  assert.equal(result.cycle.evaluation.reason,"repeat");
  assert.equal(result.cycle.evaluation.attempt,3);
  const answer=await f.send("satisfied",{version,runId:result.cycle.runId});
  assert.equal(answer.cycle.outcome,"met");
});

test("N3 / TP0 暂停和结束仍可中止本次执行，有效评价仍可取代状态读取",async t=>{
  for(const event of ["pause","leave","satisfied"]){
    const f=session(t),d=await f.design("按行拆分"),version=d.version;
    const last=await f.run(d);
    const gate=f.holdCatalog();
    const pending=event==="satisfied"?f.send("status"):f.run(d);
    const rejected=assert.rejects(pending,/过期|停止|取消/);
    const signal=await gate.entered;
    try{
      if(event==="satisfied"){
        await assert.rejects(f.send("unsatisfied",{version,runId:randomUUID()}));
        assert.equal(signal.aborted,false);
      }
      const result=await f.send(event,event==="leave"?{}:event==="pause"?{version}:{version,runId:last.cycle.runId});
      assert.equal(result.ok,true);
      if(event==="satisfied")assert.equal(result.cycle.outcome,"met");
      if(event==="pause")assert.equal(result.paused,true);
      assert.equal(signal.aborted,true);
    }finally{
      gate.release();
      await rejected;
    }
  }
});

test("N1 / N3 / E1 取消唯一旧步骤后只执行替代操作，撤销恢复原目标和实际结果",async t=>{
  const f=session(t),before=await f.design("逐行去重");
  const old=await f.run(before);
  assert.deepEqual(Object.values(old.outputs),["b\na"]);
  const {design,goalVersion}=await f.send("revise",{version:before.version,goal:"不要去重，只排序"});
  assert.equal(goalVersion,design.version);
  assert.notEqual(goalVersion,before.version);
  const changed=await f.run(design);
  assert.deepEqual(Object.values(changed.outputs),["a\nb\nb"]);
  assert.equal(changed.cycle.evaluation.expectedViews,1);
  assert.equal(changed.cycle.evaluation.deliveredViews,1);
  assert.equal(changed.cycle.evaluation.goalVersion,goalVersion);
  assert.deepEqual(design.steps.map(s=>s.op),["local.sort"]);
  await assert.rejects(f.send("satisfied",{version:before.version,runId:old.cycle.runId}));
  const undo=await f.send("undo",{version:design.version});
  assert.equal(undo.goalVersion,before.version);
  assert.ok(undo.design.version>design.version);
  const restored=await f.run(undo.design);
  assert.deepEqual(Object.values(restored.outputs),["b\na"]);
  assert.equal(restored.cycle.evaluation.goalVersion,before.version);
  assert.equal(restored.cycle.evaluation.origin,"undo");
});

test("N3 同一拒绝意图对已有清单和表格的去重都生效，保留其余依赖",async t=>{
  const f=session(t);
  for(const prefix of ["取消","不要","别","不再","不需要","无需","不用","停止","跳过","去掉","移除","删掉","不"]){
    const prior=await f.design("逐行去重，再排序");
    const goal=prefix+"去重，再编号";
    const {design}=await f.send("revise",{version:prior.version,goal});
    assert.deepEqual(design?.steps.map(s=>s.op),["local.sort","local.number"],goal);
    const result=await f.run(design);
    assert.deepEqual(Object.values(result.outputs),["a\nb\nb","1. a\n2. b\n3. b"],goal);
  }
  const table=await f.design("字段为类别、数量，去重，按数量降序");
  const {design}=await f.send("revise",{version:table.version,goal:"不要去重"});
  assert.deepEqual(design?.steps.map(s=>s.op),["local.record","local.orderDesc"]);
  const result=await f.send("run",{version:design.version,rows:[{f1:"a",f2:"1"},{f1:"b",f2:"2"},{f1:"a",f2:"1"}]});
  assert.equal(Object.values(result.outputs).at(-1),"类别\t数量\nb\t2\na\t1\na\t1");
});

test("J / N1 限定唯一清单操作时清除其他步骤，追加操作和删除重复行仍按原意执行",async t=>{
  const f=session(t);
  for(const goal of ["只排序","只保留排序","仅执行排序","取消去重，改为只排序","保留重复行，只排序"]){
    const prior=await f.design("按行拆分，去重，排序");
    const {design}=await f.send("revise",{version:prior.version,goal});
    assert.deepEqual(design?.steps.map(s=>s.op),["local.sort"],goal);
    assert.deepEqual(Object.values((await f.run(design)).outputs),["a\nb\nb"],goal);
  }
  for(const goal of ["删除重复行","去掉重复行","再去重"]){
    const prior=await f.design("按行拆分");
    const {design}=await f.send("revise",{version:prior.version,goal});
    assert.deepEqual(design?.steps.map(s=>s.op),["local.split","local.unique"],goal);
    assert.deepEqual(Object.values((await f.run(design)).outputs),["b\na\nb","b\na"],goal);
  }
  const prior=await f.design("逐行去重");
  for(const goal of ["取消去重","只排序，再翻译成英文","去重，保留重复行"]){
    const reply=await f.send("revise",{version:prior.version,goal});
    assert.ok(!reply.design&&reply.clarify,goal);
  }
  assert.deepEqual(Object.values((await f.run(prior)).outputs),["b\na"]);
  const all=await f.design("逐行去重，再排序");
  const {design}=await f.send("revise",{version:all.version,goal:"取消去重，取消排序，改为编号"});
  assert.deepEqual(design.steps.map(s=>s.op),["local.number"]);
  assert.deepEqual(Object.values((await f.run(design)).outputs),["1. b\n2. a\n3. b"]);
});
