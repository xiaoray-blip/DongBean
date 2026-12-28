"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

function scene(){
  const agent=createServiceAgent(),taskId=randomUUID(),journal=[];
  const profile={persistent:true,paused:false,research:false,level:4,actions:{}};
  const paused=new Set();
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,
    read:async()=>({}),feedback:async req=>{
      journal.push(req);
      if(profile.persistent&&req.event==="pause")paused.add(req.domain);
      if(profile.persistent&&req.event==="resume")paused.delete(req.domain);
      return {enabled:true,items:[],platform:{...structuredClone(profile),paused:paused.has(req.domain)}};
    }};
  const send=(event,args={})=>agent.handle({taskId,action:"platform",event,...args},host);
  async function build(goal="逐行去重",id=taskId){
    const dispatch=(event,args)=>send(event,{taskId:id,...args});
    const {design}=await dispatch("design",{goal});
    assert.ok(design);
    const {version}=design;
    const run=(text="X\nY\nX",more={})=>dispatch("run",{version,inputs:{[design.fields[0].id]:text},...more});
    const confirm=(reply,met=true)=>dispatch(met?"satisfied":"unsatisfied",{version,runId:reply.cycle.runId});
    return {version,run,design,confirm,send:(event,args)=>dispatch(event,{version,...args})};
  }
  return {agent,profile,host,send,build,journal};
}

test("前台只确认本任务本版本最近一次核验的结果，隐藏建议不表示需求满足",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const {run,version,confirm}=await f.build();
  const a=await run(),b=await run();
  assert.equal(a.cycle.depth,"light");
  assert.equal(b.cycle.depth,"reuse");
  assert.equal(b.cycle.reused,1);
  assert.notEqual(a.cycle.runId,b.cycle.runId);
  await assert.rejects(confirm(a));
  assert.equal((await f.send("complete",{version})).cycle.outcome,"unknown");
  assert.equal((await confirm(b)).cycle.outcome,"met");
  await assert.rejects(confirm(b,false));
  const c=await run();
  assert.equal(c.cycle.reused,0);
  assert.equal((await confirm(c,false)).cycle.outcome,"unmet");
  const d=await run();
  assert.equal(d.cycle.depth,"deep");
  assert.ok(d.cycle.finishMs>d.cycle.firstMs);
  assert.equal((await f.send("inspect")).cycle.outcome,"unknown");
  f.agent.resetFeedback();
  await assert.rejects(confirm(d));
  assert.equal((await run()).cycle.reused,0);
  await f.send("leave");
  await assert.rejects(run());
});

test("预计算只依赖公开端口，目录变化使索引失效，输入变化不能命中旧结果",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const {run,version,confirm}=await f.build("先去重，再排序");
  await delay(110);
  const a=await run();
  assert.equal(a.cycle.prepared,true);
  assert.equal(a.cycle.depth,"compare");
  const b=await run("Z\nZ");
  assert.equal(b.cycle.reused,0);
  assert.equal(Object.values(b.outputs).at(-1),"Z");
  assert.equal((await run("Z\nZ")).cycle.reused,2);
  f.host.platform={inventory:async()=>[{id:"host.read.synthetic",op:"read",domain:"resources",label:"合成",
    permission:"sandbox",available:false,input:"text",output:"text",description:"合成"}],run:async()=>{throw Error()}};
  const invalid=await run("Z\nZ");
  assert.equal(invalid.cycle.prepared,false);
  assert.equal(invalid.cycle.reused,2,"新增不可执行的旁路工具只影响端口索引");
  assert.deepEqual(invalid.outputs,b.outputs);
  assert.equal((await run("新输入")).cycle.reused,0);
  await f.send("revise",{version,goal:"增加编号"});
  await assert.rejects(confirm(invalid));
  await assert.rejects(run());
});

test("研究只接受独立授权后的合格快照，撤权后清空策略且不发送原文",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const {run,version}=await f.build();
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  f.profile.actions={flow:sample};
  const text="cycle-private-marker\ncycle-private-marker";
  await run(text);await delay(80);
  assert.equal((await run(text)).cycle.experiments,0);
  f.profile.research=true;
  await run(text);await delay(80);
  assert.equal((await run(text)).cycle.experiments,0);
  f.profile.researchSample=sample;
  const first=await run(text);
  assert.equal(first.cycle.experiments,0);
  await delay(140);
  const result=await run(text);
  assert.ok(result.cycle.experiments>0);
  assert.ok(result.cycle.researchVersion>0);
  assert.doesNotMatch(JSON.stringify([result.cycle,f.journal]),/cycle-private-marker/);
  f.profile.research=false;
  assert.equal((await run(text)).cycle.researchVersion,0);
  await f.send("pause",{version});
  assert.equal((await run(text)).cycle.reused,0);
  f.agent.resetFeedback();
  assert.equal((await run(text)).cycle.experiments,0);
});

test("持久暂停清理同领域其他任务的建议、缓存、准备和研究，恢复后重新计算",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  f.profile.research=true;
  f.profile.researchSample={accepted:4,dismissed:0,failed:0,days:4};
  const a=await f.build(),b=await f.build("逐行去重",randomUUID()),other=await f.build("统计数值",randomUUID());
  const text="3\n2\n1\n1";
  await other.run(text);
  const before=await b.run(text);
  assert.ok(before.suggestion);
  const queued=await f.build("逐行去重",randomUUID());
  await queued.run(text);
  const accept=()=>b.send("next",{suggestionId:before.suggestion.id});
  assert.equal((await a.send("pause")).scope,"local");
  await delay(140);
  assert.equal((await b.send("inspect")).suggestion,undefined);
  await assert.rejects(accept());
  assert.equal((await other.run(text)).cycle.reused,1);
  const fresh=await f.build("转为大写",randomUUID());
  await delay(90);
  for(const current of [b,fresh]){
    const result=await current.run(text);
    assert.equal(result.verified,true);
    assert.equal(result.suggestion,undefined);
    assert.equal(result.cycle.reused,0);
    assert.equal(result.cycle.prepared,false);
    assert.equal(result.cycle.experiments,0);
    assert.equal(result.cycle.researchVersion,0);
    assert.equal((await current.run(text)).cycle.reused,0);
  }
  assert.equal((await b.send("resume")).paused,false);
  await assert.rejects(accept());
  const after=await queued.run(text);
  assert.equal(after.cycle.experiments,0);
  assert.equal(after.cycle.prepared,false);
  assert.equal(after.cycle.reused,0);
  const resumed=await b.run(text);
  assert.equal(resumed.cycle.reused,0);
  assert.equal(resumed.cycle.prepared,false);
  assert.equal(resumed.cycle.experiments,0);
  assert.ok(resumed.suggestion);
  assert.notEqual(resumed.suggestion.id,before.suggestion.id);
  assert.equal((await b.run(text)).cycle.reused,1);
  assert.equal((await a.send("status")).paused,false);
});

test("临时暂停仅限当前任务，同类模块继续使用自己的缓存和建议",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  f.profile.persistent=false;
  const a=await f.build(),b=await f.build("逐行去重",randomUUID());
  const text="3\n2\n1\n1";
  await a.run(text);const before=await b.run(text);
  assert.ok(before.suggestion);
  assert.equal((await a.send("pause")).scope,"session");
  assert.equal((await a.send("status")).paused,true);
  assert.equal((await a.run(text)).cycle.reused,0);
  assert.equal((await b.send("inspect")).suggestion.id,before.suggestion.id);
  assert.equal((await b.run(text)).cycle.reused,1);
  assert.equal((await a.send("resume")).paused,false);
  assert.equal((await a.run(text)).cycle.reused,0);
  assert.equal((await a.run(text)).cycle.reused,1);
});

test("同领域暂停再恢复后，迟到的运行回执不能重新发布旧建议或排入后台任务",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const a=await f.build(),b=await f.build("逐行去重",randomUUID());
  f.profile.research=true;
  f.profile.researchSample={accepted:4,dismissed:0,failed:0,days:4};
  const feedback=f.host.feedback,started=Promise.withResolvers(),release=Promise.withResolvers();
  f.host.feedback=async req=>{
    const response=await feedback(req);
    if(req.event==="complete"){started.resolve();await release.promise}
    return response;
  };
  const text="3\n2\n1\n1",pending=b.run(text);
  await started.promise;
  await a.send("pause");
  await a.send("resume");
  release.resolve();
  const result=await pending;
  assert.equal(result.verified,true);
  assert.equal(result.suggestion,undefined);
  assert.equal((await b.send("inspect")).suggestion,undefined);
  await delay(140);
  const next=await b.run(text);
  assert.equal(next.cycle.experiments,0);
  assert.equal(next.cycle.prepared,false);
  assert.equal(next.cycle.reused,0);
  assert.ok(next.suggestion);
});

test("关闭发起暂停的视图不撤销已保存的设置，旧状态回执不能覆盖恢复",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const a=await f.build(),b=await f.build("逐行去重",randomUUID()),c=await f.build("逐行去重",randomUUID());
  const text="3\n2\n1\n1",before=await b.run(text);
  assert.ok(before.suggestion);
  const feedback=f.host.feedback;
  function hold(event){
    const started=Promise.withResolvers(),release=Promise.withResolvers();
    f.host.feedback=async req=>{
      const response=await feedback(req);
      if(req.event===event){started.resolve();await release.promise}
      return response;
    };
    return {started:started.promise,release:release.resolve};
  }
  const write=hold("pause"),pausing=a.send("pause");
  await write.started;
  await a.send("leave");
  write.release();
  await assert.rejects(pausing);
  assert.equal((await b.send("inspect")).suggestion,undefined);
  const read=hold("read"),status=b.send("status");
  await read.started;
  assert.equal((await c.send("resume")).paused,false);
  read.release();
  assert.equal((await status).paused,false);
  const resumed=await b.run(text);
  assert.equal(resumed.cycle.reused,0);
  assert.ok(resumed.suggestion);
});

test("过期或缺少版本的暂停和恢复不得更改当前帮助设置",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const old=await f.build(),live=await f.build("统计数值");
  for(const event of ["pause","resume"]){
    await assert.rejects(f.send(event));
    await assert.rejects(old.send(event));
    await assert.rejects(live.send(event,{version:Number.MAX_SAFE_INTEGER+1}));
  }
  assert.equal(f.journal.filter(req=>["pause","resume"].includes(req.event)).length,0);
  assert.equal((await live.send("pause")).paused,true);
  await assert.rejects(old.send("resume"));
  assert.equal((await live.send("status")).paused,true);
  assert.equal((await live.send("resume")).paused,false);
});

test("离开、过期、淘汰或重置后复用任务编号，旧版本不能运行新设计",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const now=Date.now;let offset=0;
  t.mock.method(Date,"now",()=>now()+offset);
  let old=await f.build();
  for(const dispose of [
    ()=>f.send("leave"),
    ()=>{offset+=31*60_000},
    async()=>{for(let i=0;i<24;i++)await f.build("逐行去重",randomUUID())},
    ()=>f.agent.reset()
  ]){
    await dispose();
    const current=await f.build();
    assert.ok(current.version>old.version);
    await assert.rejects(old.run());
    await assert.rejects(old.send("save"));
    await assert.rejects(old.send("pause"));
    assert.equal((await current.run()).verified,true);
    old=current;
  }
});

test("P0 中止挂起请求，迟到回执不能恢复已撤销的任务",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const {run}=await f.build();
  const pending=Promise.withResolvers(),started=Promise.withResolvers();
  f.host.feedback=async()=>{started.resolve();return pending.promise};
  const result=run();
  await started.promise;
  f.agent.reset();
  pending.resolve({enabled:true,items:[],platform:f.profile});
  await assert.rejects(result);
  await assert.rejects(run());
});

test("只接受用户主动选择的布尔拆分标志，不允许伪造复用或计时",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const {run}=await f.build();
  for(const patch of [{allowPartial:"true"},{reused:1},{firstMs:900},{runId:randomUUID()}])
    await assert.rejects(run("x",patch));
  await assert.rejects(f.send("catalog",{allowPartial:true}));
  assert.equal((await run("x",{allowPartial:true})).verified,true);
});

test("P3 明确选择后首轮复用，加载时暂停不能沿用试算",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const {send,design,run}=await f.build("先去重，再排序");
  const args={inputs:{[design.fields[0].id]:"z\nz\na"}};
  const events=f.journal.length;
  const ack=await send("precompute",args);
  assert.equal(ack.accepted,true);
  assert.equal(ack.outputs,undefined);
  await delay(210);
  assert.ok(f.journal.slice(events).every(r=>r.event==="read"));
  const a=await run("z\nz\na");
  assert.equal(a.cycle.reused,2);
  const saved=await send("save");
  await send("pause");
  const loaded=await f.send("load",{moduleId:saved.moduleId});
  assert.equal((await f.send("precompute",{version:loaded.design.version,...args})).accepted,false);
});

test("P4 只提出已验证的组合，采纳保留初始目标，撤销恢复并抑制重复邀请",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  Object.assign(f.profile,{research:true,researchSample:sample,actions:{flow:sample}});
  const {send,design,run}=await f.build("按行拆分");
  const text=" a \na\nb\n a ";
  const initial=await run(text);
  assert.equal(initial.cycle.workflowTrials,0);
  await delay(200);
  const next=await run(text);
  assert.equal(next.cycle.workflowTrials,6);
  assert.equal(next.cycle.workflowChecks,5);
  assert.match(next.suggestion.label,/组合整理/);
  assert.deepEqual(next.outputs,initial.outputs);
  const adopted=await send("next",{suggestionId:next.suggestion.id});
  assert.deepEqual(adopted.design.steps.map(x=>x.op),["local.split","local.trim","local.unique"]);
  const report=await f.send("run",{version:adopted.design.version,inputs:{[design.fields[0].id]:text}});
  assert.equal(report.cycle.evaluation.goalVersion,design.version);
  assert.equal(Object.values(report.outputs).at(-1),"a\nb");
  const answer=r=>f.send("unsatisfied",{version:adopted.design.version,runId:r.cycle.runId});
  assert.equal((await answer(report)).cycle.versionAdvice,undefined);
  await assert.rejects(answer(report));
  const retry=await f.send("run",{version:adopted.design.version,inputs:{[design.fields[0].id]:text}});
  assert.equal((await answer(retry)).cycle.versionAdvice,"review-previous");
  const reverted=await f.send("undo",{version:adopted.design.version});
  assert.deepEqual(reverted.design.steps,design.steps);
  assert.equal(f.journal.filter(x=>x.event==="undo").length,2);
  assert.doesNotMatch(JSON.stringify(f.journal),/ a /);
});

test("组合出现后撤权，即使旧建议标识仍在也不能采纳",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  Object.assign(f.profile,{research:true,researchSample:sample,actions:{flow:sample}});
  const {send,run}=await f.build("按行拆分");
  const text=" a \na\nb\n a ";
  await run(text);await delay(180);
  const {suggestion}=await run(text);
  assert.match(suggestion.label,/组合整理/);
  f.profile.research=false;
  await assert.rejects(send("next",{suggestionId:suggestion.id}));
});

test("次要领域暂停和恢复也会清除整条链的旧结果与授权",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const a=await f.build("按行拆分，再汇总数值"),b=await f.build("汇总数值",randomUUID());
  assert.deepEqual(a.design.steps.map(x=>x.op),["local.split","local.describe"]);
  const text="1\n2\n3";
  await a.run(text);
  assert.equal((await a.run(text)).cycle.reused,2);
  await b.send("pause");
  const status=await a.send("status");
  assert.equal(status.paused,false);
  assert.equal(status.blockedDomains.length,1);
  assert.equal((await a.run(text)).cycle.reused,0);
  await b.send("resume");
  assert.equal((await a.run(text)).cycle.reused,0);
  assert.equal((await a.run(text)).cycle.reused,2);
});

test("图形修订与撤销保留原目标的等待偏好，流式通道只接受显式拆分",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const a=await f.build("充分比较，逐行去重");
  assert.equal((await a.run()).cycle.depth,"deep");
  const next=await a.send("revise",{design:a.design});
  const run=version=>f.send("run",{version,inputs:{[a.design.fields[0].id]:"a\na"}});
  assert.equal((await run(next.design.version)).cycle.depth,"deep");
  const back=await f.send("undo",{version:next.design.version});
  assert.equal((await run(back.design.version)).cycle.depth,"deep");
  await assert.rejects(f.send("inspect",{progressId:randomUUID()}));
  await assert.rejects(f.send("run",{version:back.design.version,progressId:randomUUID()}));
});

test("连续撤销应保留已从后续版本移除的两步采纳记录",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  Object.assign(f.profile,{research:true,researchSample:sample,actions:{flow:sample}});
  const {send,design,run}=await f.build("按行拆分");
  const text=" a \na\nb\n a ";
  const initial=await run(text);
  assert.equal(initial.cycle.workflowTrials,0);
  await delay(200);
  const next=await run(text);
  assert.equal(next.cycle.workflowTrials,6);
  assert.equal(next.cycle.workflowChecks,5);
  assert.match(next.suggestion.label,/组合整理/);
  assert.deepEqual(next.outputs,initial.outputs);
  const adopted=await send("next",{suggestionId:next.suggestion.id});
  assert.deepEqual(adopted.design.steps.map(x=>x.op),["local.split","local.trim","local.unique"]);
  const report=await f.send("run",{version:adopted.design.version,inputs:{[design.fields[0].id]:text}});
  assert.equal(report.cycle.evaluation.goalVersion,design.version);
  assert.equal(Object.values(report.outputs).at(-1),"a\nb");
  const edited=await f.send("revise",{version:adopted.design.version,design});
  await f.send("run",{version:edited.design.version,inputs:{[design.fields[0].id]:text}});
  const back=await f.send("undo",{version:edited.design.version});
  const reverted=await f.send("undo",{version:back.design.version});
  assert.deepEqual(reverted.design.steps,design.steps);
  assert.equal(f.journal.filter(x=>x.event==="undo").length,2);
  assert.doesNotMatch(JSON.stringify(f.journal),/ a /);
});

test("撤销先验证要恢复的方案，已移除的当前工具不影响恢复",async t=>{
  const f=scene();t.after(()=>f.agent.reset());
  const cap={id:"host.use.synthetic",op:"use",label:"旋转序列",domain:"tools",available:true,
    input:"lines",output:"lines",permission:"sandbox",description:"只读合成样本"};
  f.host.platform={inventory:async()=>[cap],run:async(_,values)=>values[0]};
  const a=await f.build("按行拆分");
  const edit=structuredClone(a.design);
  edit.steps[0].op=cap.id;
  const revised=await a.send("revise",{design:edit});
  assert.equal(revised.design.steps[0].op,cap.id);
  f.host.platform.inventory=async()=>[];
  const args={version:revised.design.version};
  await assert.rejects(f.send("status",args),/原能力已移除/);
  const back=await f.send("undo",args);
  assert.deepEqual(back.design.steps,a.design.steps);
});
