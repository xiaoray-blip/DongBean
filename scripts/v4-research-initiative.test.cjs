"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {buildSync}=require("esbuild");
const {resolve}=require("node:path");
const src=buildSync({
  stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:[
    'export {PlatformService} from "./platform/platform";',
    'export {search,holdout} from "./cycle/lab/isolated";',
    'export {areas} from "./cycle/lab/trials";'
  ].join("\n")},
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",src)(mod,require);
const {search,holdout,areas,PlatformService}=mod.exports;

test("RE10 九方向只接收固定研究问题与轮次，独立留出复核两次，凭据不能克隆、转让或重放",()=>{
  for(const engine of areas){
    const {signal}=new AbortController();
    let task;
    for(const round of [0,1]){
      task=search({engine,goal:"continuity",round},signal,engine==="RE1");
      if(task&&task.dev.after>task.dev.before)break;
    }
    assert.ok(task,engine);
    assert.deepEqual(Object.keys(task),["dev"]);
    assert.equal(holdout(structuredClone(task),signal,engine==="RE1",()=>true),undefined);
    const result=holdout(task,signal,engine==="RE1",()=>true);
    assert.ok(result?.stable,engine);
    assert.ok(result.score.after>result.score.before,engine);
    assert.equal(holdout(task,signal,true,()=>true),undefined);
    const fresh=()=>search({engine,goal:"continuity",round:0},signal,engine==="RE1");
    const a=fresh(),b=fresh();
    if(a&&b){
      assert.equal(holdout(a,new AbortController().signal,true,()=>true),undefined);
      assert.equal(holdout(a,signal,true,()=>true),undefined);
      let checks=0;
      assert.equal(holdout(b,signal,true,()=>++checks<2),undefined);
    }
  }
});

test("RE10 额外输入、访问器、无训练许可与已停止任务都不能到达实验或取得结果",()=>{
  const controller=new AbortController(),signal=controller.signal;
  const request={engine:"RE1",goal:"exact",round:0};
  let reads=0;
  for(const raw of [null,{},[],{...request,inputs:["untrusted"]},{...request,train:true},
    {...request,goal:"other"},{...request,round:-0},{...request,engine:"new"},
    {...request,get goal(){reads++;throw Error()}}]){
    assert.equal(search(raw,signal,true),undefined);
  }
  assert.equal(reads,0);
  assert.equal(search(request,signal,false),undefined);
  const a=search(request,signal,true);
  assert.ok(a);
  assert.equal(holdout(a,signal,false,()=>true),undefined);
  assert.equal(holdout(a,signal,true,()=>true),undefined);
  const b=search(request,signal,true);
  controller.abort();
  assert.equal(holdout(b,signal,true,()=>true),undefined);
  assert.equal(search(request,signal,true),undefined);
});

const sample=n=>({accepted:n,failed:0,dismissed:0,days:n});
async function task(t,goal="按行拆分"){
  const taskId=randomUUID(),jobs=new Map(),log=[];
  const policy={paused:false,persistent:true,research:true,researchSample:sample(4),actions:{},level:4};
  const scheduler={load:()=>0,cancel:key=>jobs.delete(key),waiting:key=>jobs.has(key),
    defer(key,priority,work,until,discard){
      jobs.set(key,{priority,work,until,discard});
      return true;
    }};
  const service=new PlatformService(scheduler);
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},foreground:()=>true,sensitive:()=>false,blocked:()=>false,read:async()=>({}),
    feedback:async command=>{log.push(command);return {platform:structuredClone(policy)}}};
  const send=(event,args)=>service.handle({action:"platform",taskId,event,...args},host,
    {guard(){},restricted:()=>false});
  const d=(await send("design",{goal})).design,{version}=d;
  const run=(text="z\nz\na",args={})=>send("run",{version,inputs:{[d.fields[0].id]:text},...args});
  const ticket=({cycle})=>({runId:cycle.runId,version});
  const step=(current=()=>true)=>{
    const key="lab:"+taskId,job=jobs.get(key);
    if(!job)return false;
    jobs.delete(key);
    assert.equal(job.priority,4);assert.ok(job.until>0);
    job.work(new AbortController().signal,current);
    return true;
  };
  const complete=async receipt=>{
    let turns=0;
    while(step())assert.ok(++turns<21);
    const {study}=await send("studyStatus",ticket(receipt));
    assert.equal(study.state,"finished");
    return {study,turns};
  };
  return {version,host,policy,run,send,ticket,step,complete,service,log};
}

test("F1 明示省事程度独立于解决情况，同版两次完整交付才可回答，跳过不触发额外读取",async t=>{
  for(const [event,effort] of [["satisfied","harder"],["unsatisfied","easier"],["satisfied","same"],["unsatisfied",undefined]]){
    const f=await task(t);
    const first=await f.run();
    assert.equal(first.cycle.canCompareEffort,undefined);
    await assert.rejects(f.send(event,{...f.ticket(first),effort:"same"}));
    const next=await f.run("m\nn");
    assert.equal(next.cycle.canCompareEffort,true);
    assert.equal(next.cycle.evaluation.effort,undefined);
    f.log.length=0;
    const q={...f.ticket(next),...(effort?{effort}:{})};
    const result=await f.send(event,q);
    assert.equal(result.cycle.outcome,event==="satisfied"?"met":"unmet");
    assert.equal(result.cycle.evaluation.effort,effort);
    assert.equal(result.cycle.canCompareEffort,undefined);
    assert.equal(f.log.length,effort?1:0);
    assert.ok(f.log.every(x=>x.event==="read"&&!("effort" in x)));
    await assert.rejects(f.send(event,q));
    assert.equal((await f.send("inspect",{version:f.version})).cycle.evaluation.effort,effort);
  }
});

test("F1 授权改变、样本变化、切换窗口、离开、重置、暂停、更版、过期均不能补投旧体验比较",async t=>{
  for(const mode of ["policy","day","switch","leave","reset","pause","version","expired","during","invalid"]){
    const f=await task(t);
    await f.run();const next=await f.run(),ticket=f.ticket(next);
    assert.equal(next.cycle.canCompareEffort,true);
    const q={...ticket,effort:"easier"};
    if(mode==="policy")f.policy.research=false;
    if(mode==="day")f.policy.researchSample=sample(5);
    if(mode==="switch")f.host.foreground=()=>false;
    if(mode==="leave")await f.send("leave");
    if(mode==="reset")f.service.resetFeedback();
    if(mode==="pause")await f.send("pause",{version:f.version});
    if(mode==="version")await f.send("revise",{version:f.version,goal:"再去重"});
    if(mode==="invalid")q.effort="raw";
    if(mode==="during"){
      const pending=Promise.withResolvers(),started=Promise.withResolvers();
      f.host.feedback=async()=>{started.resolve();await pending.promise;return {platform:f.policy}};
      const vote=assert.rejects(f.send("satisfied",q));
      await started.promise;
      f.service.resetFeedback();pending.resolve();await vote;
    }
    const clock=Date.now;
    try{
      if(mode==="expired")Date.now=()=>clock()+31*60_000;
      await assert.rejects(f.send("satisfied",q),mode);
    }finally{Date.now=clock}
  }
});

test("F3 → G3 → P1 部分交付后重试和未交付后重试分开归因，不能代替用户报告",async t=>{
  for(const partial of [false,true]){
    const f=await task(t,"按行拆分，再统计字数，再汇总数值");
    const bad=await f.run("bad\nsample",{allowPartial:partial});
    assert.equal(bad.cycle.evaluation.execution,partial?"partial":"failed");
    assert.equal(bad.cycle.canStudy,undefined);
    const good=await f.run("1\n2\n3");
    assert.equal(good.cycle.evaluation.recovered,partial?"partial":"failed");
    assert.equal(good.cycle.canCompareEffort,undefined);
    const {study}=await f.send("study",f.ticket(good));
    assert.ok(study.factors.includes(partial?"partial-retry":"failed-retry"));
    assert.ok(!study.factors.includes("requested-change")&&!study.factors.includes("higher-effort"));
    assert.equal(study.priority[0],partial?"RE6":"RE9");
    assert.equal(study.factors.includes("list-comparison"),false);
  }
});

test("G3 用户纠正和费事评价仅进一次同版已获准研究，跳过或撤权不给技术故障投票",async t=>{
  for(const mode of ["harder","easier","same","skip","withdraw","drift","stop"]){
    const f=await task(t);await f.run();
    const next=await f.run();
    const effort=mode==="skip"?undefined:mode==="same"||mode==="easier"?mode:"harder";
    await f.send("unsatisfied",{...f.ticket(next),effort});
    if(mode==="drift")f.policy.researchSample=sample(5);
    const corrected=await f.run();
    assert.equal(corrected.cycle.evaluation.reason,"correction");
    const ticket=f.ticket(corrected);
    if(mode==="withdraw"){
      f.policy.research=false;
      await assert.rejects(f.send("study",ticket));continue;
    }
    if(mode==="stop")await f.send("studyStop",ticket);
    const {study}=await f.send("study",ticket);
    assert.ok(study.factors.includes("requested-change"));
    assert.equal(study.factors.includes("higher-effort"),mode==="harder");
    assert.equal(study.factors.includes("same-effort"),mode==="same");
    assert.equal(study.factors.includes("lower-effort"),mode==="easier");
    assert.ok(!study.factors.some(f=>f.endsWith("-retry")));
    assert.equal(study.priority[0],mode==="harder"?"RE8":"RE7");
    await f.send("studyStop",ticket);
    assert.ok(!(await f.send("study",ticket)).study.factors.some(x=>x.endsWith("-effort")));
  }
});

test("P2 → TECH 重复的本地清单自动增加一次四组独立对照，验收结论只影响同版下一轮",async t=>{
  const f=await task(t);
  const first=await f.run("PrivateText\nPrivateText");
  assert.ok(!(await f.send("study",f.ticket(first))).study.factors.includes("list-comparison"));
  await f.send("studyStop",f.ticket(first));
  const next=await f.run("PrivateText2\nPrivateText2");
  const ticket=f.ticket(next);
  const {study:initial}=await f.send("study",ticket);
  assert.ok(initial.factors.includes("list-comparison"));
  assert.equal(initial.remaining,10);
  assert.equal(initial.comparison,undefined);
  const {study,turns}=await f.complete(next);
  assert.equal(turns,study.findings.length+1);
  assert.ok(study.verified.includes("RE5")&&study.verified.includes("RE9"));
  const {control,reuse,order,both,cases}=study.comparison;
  assert.equal(cases,10);
  assert.equal(control.calls,cases);
  assert.ok(reuse.visits<control.visits&&order.calls<control.calls);
  assert.ok(both.calls<reuse.calls&&both.visits<order.visits);
  assert.doesNotMatch(JSON.stringify(study),/PrivateText|candidate|runId|weight|columns|label/);
  study.comparison.both.calls=999;
  assert.notEqual((await f.send("studyStatus",ticket)).study.comparison.both.calls,999);
  const subsequent=(await f.send("study",ticket)).study;
  assert.ok(subsequent.factors.includes("combined-check"));
  assert.equal(subsequent.factors.includes("list-comparison"),false);
  assert.equal(subsequent.priority[0],"RE3");
  assert.equal(subsequent.remaining,9);
  await f.send("studyStop",ticket);
  const cleared=(await f.send("study",ticket)).study;
  assert.ok(!cleared.factors.includes("combined-check")&&cleared.factors.includes("list-comparison"));
});

test("P6 最后一次独立对照受原时限和撤权约束，中止、跨版和非同类需求均不沿用结论",async t=>{
  for(const mode of ["cancel","revise","ordinary","other","changed"]){
    const f=await task(t,mode==="other"?"统计字数":"按行拆分");
    await f.run();const next=await f.run();
    if(mode==="ordinary")f.policy.research=false;
    const ticket=f.ticket(next);
    if(mode==="ordinary"){await assert.rejects(f.send("study",ticket));continue}
    const first=(await f.send("study",ticket)).study;
    if(mode==="other"){assert.equal(first.factors.includes("list-comparison"),false);continue}
    assert.equal(first.remaining,10);
    if(mode==="cancel"){
      while((await f.send("studyStatus",ticket)).study.remaining>1)assert.equal(f.step(),true);
      let n=0;
      f.step(()=>++n<6);
      const stopped=(await f.send("studyStatus",ticket)).study;
      assert.equal(stopped.state,"stopped");
      assert.equal(stopped.comparison,undefined);
      assert.equal(stopped.verified.length,0);
      assert.ok(!(await f.send("study",ticket)).study.factors.includes("combined-check"));
    }else{
      assert.ok((await f.complete(next)).study.comparison);
      if(mode==="revise"){
        const {design}=await f.send("revise",{version:f.version,goal:"再去重"});
        const after=await f.send("run",{version:design.version,inputs:{[design.fields[0].id]:"1\n2\n1"}});
        const result=await f.send("study",{version:design.version,runId:after.cycle.runId});
        assert.ok(!result.study.factors.includes("combined-check"));
        await assert.rejects(f.send("study",ticket));
      }else{
        f.policy.researchSample=sample(5);
        assert.ok(!(await f.send("study",ticket)).study.factors.includes("combined-check"));
      }
    }
  }
});
