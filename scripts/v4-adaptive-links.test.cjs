"use strict";
// Cross the real service, scheduler and versioned allocator boundaries.
// Only the host policy, public exam answers and monotonic time are synthetic.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const path=require("node:path");
const bundle=require("esbuild").buildSync({stdin:{resolveDir:path.resolve("src/lib/service"),contents:[
  'export {createServiceAgent} from "../serviceAgent"',
  'export {ServiceScheduler} from "./cycle/scheduler"',
  'export {TaskCycle} from "./cycle/decision"',
  'export {Allocator} from "./adaptive/allocator"',
  'export {suites} from "./adaptive/assessment"'
].join("\n")},bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
function load(clock=performance){
  const mod={exports:{}};
  new Function("module","exports","require","performance",bundle)(mod,mod.exports,require,clock);
  return mod.exports;
}
function fixture(t,api){
  const agent=api.createServiceAgent(),state={identity:"first",asks:0,checks:0};
  t.after(()=>agent.reset());
  const profile={persistent:true,paused:false,level:4,research:false,actions:{}};
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async req=>{
      state.record?.(req);
      return {enabled:true,changed:true,items:[],platform:structuredClone(profile)};
    }};
  const activate=program=>{
    host.assess=async engine=>{
      assert.equal(engine,"tools");
      const {identity}=state;
      state.checks++;
      return {identity,budget:2,source:"local",current:async()=>{
        state.inspect?.();
        return identity===state.identity;
      },ask:async(_,raw)=>{
        state.asks++;
        assert.doesNotMatch(raw,/PRIVATE_TRIAL/);
        if(JSON.parse(raw).phase==="program")return JSON.stringify(program);
        return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>
          [k,[api.suites.create[k].easy[1],api.suites.create[k].hard[1]]])));
      }};
    };
  };
  const rules=["trim","compact","unique","sort","number"];
  const send=req=>agent.handle(req,host);
  const run=()=>send({action:"execute",kind:"create",rules,text:"PRIVATE_TRIAL\n b\na\n b"});
  const reports=async()=>(await send({action:"capabilities"})).reports;
  const vote=(result,event)=>send({action:"outcome",kind:"create",session:result.session,event});
  const full=()=>activate({prepare:[rules.slice(0,3)],finish:rules.slice(3)});
  return {host,send,state,activate,agent,run,reports,vote,full};
}

function priorityHarness(t){
  const api=load(),f=fixture(t,api),taskId=randomUUID();
  const admitted=[],started=[],defer=api.ServiceScheduler.prototype.defer;
  t.mock.method(api.ServiceScheduler.prototype,"defer",function(key,priority,work,...options){
    const queued=defer.call(this,key,priority,(...args)=>{
      started.push([key,priority]);
      return work(...args);
    },...options);
    if(queued)admitted.push([key,priority]);
    return queued;
  });
  const held=Promise.withResolvers();
  const foreground=f.agent.application("readFiles",()=>held.promise,()=>{},()=>false);
  const ask=(event,payload={},id=taskId)=>f.send({action:"platform",taskId:id,event,...payload});
  const key="ports:"+taskId;
  const release=async()=>{held.resolve();await foreground};
  const idle=async()=>{for(let i=0;i<40&&started.length<2;i++)await wait(10)};
  return {ask,key,admitted,started,release,idle};
}
test("O1→O4 只有显式未满足触发 P2，前台占用期间不得运行，之后先于跨任务的 P3",async t=>{
  const {ask,key,admitted,started,release,idle}=priorityHarness(t);
  let run,version;
  try{
    const {design}=await ask("design",{goal:"逐行去重"});
    version=design.version;
    run=()=>ask("run",{version,inputs:{[design.fields[0].id]:"b\na\nb"}});
    const first=await run(),second=await run(),confirm={version,runId:second.cycle.runId};
    assert.equal((await ask("complete",{version})).cycle.outcome,"unknown");
    await assert.rejects(ask("unsatisfied",{version,runId:first.cycle.runId}));
    assert.equal(admitted.some(([,p])=>p===2),false);
    await ask("design",{goal:"逐行去重"},randomUUID());
    assert.ok(admitted.some(([id,p])=>id!==key&&p===3));
    assert.equal((await ask("unsatisfied",confirm)).cycle.outcome,"unmet");
    assert.deepEqual(admitted.filter(([,p])=>p===2),[[key,2]]);
    await wait(55);
    assert.deepEqual(started,[]);
  }finally{await release()}
  await idle();
  assert.deepEqual(started[0],[key,2]);
  assert.ok(started.some(([id,p])=>id!==key&&p===3));
  const next=await run();
  assert.equal(next.cycle.depth,"deep");
  assert.equal(next.cycle.inventory.ports,true);
  assert.equal(next.cycle.reused,0);
});

test("TP2→O 同版本改正任务在空闲前再运行，普通准备不得把已排队的 P2 降到其他任务之后",async t=>{
  const {ask,key,admitted,started,release,idle}=priorityHarness(t);
  try{
    const {design}=await ask("design",{goal:"逐行去重"});
    const {version}=design;
    const run=()=>ask("run",{version,inputs:{[design.fields[0].id]:"b\na\nb"}});
    const first=await run();
    await ask("design",{goal:"逐行去重"},randomUUID());
    assert.equal((await ask("unsatisfied",{version,runId:first.cycle.runId})).cycle.outcome,"unmet");
    assert.ok(admitted.some(([id,p])=>id===key&&p===2));
    const correction=await run();
    assert.equal(correction.cycle.depth,"deep");
    assert.equal(correction.cycle.outcome,"unknown");
    assert.deepEqual(started,[]);
  }finally{await release()}
  await idle();
  assert.deepEqual(started[0],[key,2]);
  assert.equal(started.filter(([id])=>id===key).length,1);
  assert.ok(started.some(([id,p])=>id!==key&&p===3));
});

test("X19→PREF 条件备选不冒充现行首选，当前方案失效且替代项实际通过后才改变版本",async t=>{
  const api=load(),f=fixture(t,api),jobs=new Map();
  const allocator=new api.Allocator({
    defer(key,p,job){assert.equal(p,4);jobs.set(key,job);return true},
    cancel(key){jobs.delete(key)}
  });
  t.after(()=>allocator.reset());
  f.activate({prepare:"a",finish:"b"});
  const quality={tool:50,ab:75,a:65,b:62,az:74};
  const id=p=>(p.prepare??"")+(p.finish??"")||"tool";
  const delivered=[];
  let loss=false;
  const task={key:"controlled",instructions:"public",capability:{revision:"native",steps:[{stage:"finish",value:"z"}]},
    trial:()=>3,benchmark:p=>({quality:quality[id(p)],work:p.finish==="z"?1:10,checks:4}),
    execute:p=>{
      if(loss&&id(p)==="ab")throw Error("no longer usable");
      delivered.push(id(p));return id(p);
    }};
  const ctx={host:f.host,guard:f.host.guard,restricted:f.host.blocked};
  const run=()=>allocator.run("create",api.suites.create,task,ctx);
  const pref=()=>allocator.verifiedPreference("create",f.host,new AbortController().signal,performance.now()+90);
  for(let i=0;i<4;i++)assert.equal((await run()).value,"ab");
  const before=await pref();
  assert.equal(before.preferred,"model");
  await jobs.get("compete:create")(new AbortController().signal);
  const conditional=await pref();
  assert.equal(conditional.release,before.release);
  assert.equal(conditional.preferred,"model");
  assert.equal(conditional.label,"opportunity");
  assert.deepEqual(delivered,["ab","ab","ab","ab"]);
  assert.equal((await run()).value,"ab");
  loss=true;
  const replacement=await run();
  assert.equal(replacement.value,"az");
  assert.equal(replacement.allocation.mode,"hybrid");
  const after=await pref();
  assert.equal(after.preferred,"hybrid");
  assert.notEqual(after.release,before.release);
  assert.equal(f.state.asks,2);
});

test("X24→X25 / V6 清单已保留不代表投给新模型，通道改回仍须重验，撤回不等端口",async t=>{
  const api=load(),f=fixture(t,api);
  f.full();
  const first=await f.run();
  assert.ok(first.session&&first.allocation.candidateId);
  f.state.identity="second";
  assert.equal((await f.vote(first,"keep")).recorded,true);
  f.state.identity="first";
  assert.deepEqual(await f.reports(),[]);
  assert.equal(f.state.asks,2);
  const fresh=await f.run();
  assert.notEqual(fresh.allocation.candidateId,first.allocation.candidateId);
  assert.equal(f.state.asks,4);
  assert.equal((await f.vote(first,"keep")).recorded,false);
  assert.ok(fresh.allocation.steps.every(s=>s.observed.accepted===0));
  assert.equal((await f.vote(fresh,"keep")).recorded,true);
  const [row]=await f.reports();
  assert.ok(row.allocation.steps.every(s=>s.observed.accepted===1));
  const checks=f.state.checks;
  assert.equal((await f.vote(fresh,"unkeep")).recorded,true);
  assert.equal(f.state.checks,checks);
  assert.equal(f.state.asks,4);
});

test("X24 / T6 已流逝的确认时间压缩版本复核预算，迟到许可不能得票或再启动模型",async t=>{
  for(const phase of ["early","read","check"]){
    let at=0;
    const api=load({now:()=>at}),f=fixture(t,api);
    f.full();
    const first=await f.run(),before=f.state.checks;
    f.state.record=req=>{if(req.event==="keep")at+=phase==="read"?46:35};
    f.state.inspect=()=>{at+=phase==="check"?11:1};
    assert.equal((await f.vote(first,"keep")).recorded,true);
    assert.equal(f.state.checks-before,phase==="read"?0:1,phase);
    const [row]=await f.reports();
    assert.ok(row.allocation.steps.every(s=>s.observed.accepted===(phase==="early"?1:0)),phase);
    assert.equal(f.state.asks,2);
  }
});

function correction(){
  let now=0;
  const {ServiceScheduler,TaskCycle}=load({now:()=>now});
  // Keep the foreground busy without servicing queued timers. A later
  // admission must compare the scheduler's clock, even before its idle turn.
  const idle=new Set(),scheduler=new ServiceScheduler({
    now:()=>now,after:()=>()=>{},idle(fn){idle.add(fn);return ()=>idle.delete(fn)}
  });
  const cycle=new TaskCycle("same",scheduler);
  const cap={id:"local.a",input:"text",output:"text",permission:"local"};
  const catalog=new Map([[cap.id,{capability:cap,run:async()=>""}]]);
  catalog.set("local.b",{capability:{...cap,id:"local.b"},run:async()=>""});
  const design={version:1,steps:[{op:cap.id}]};
  const release=scheduler.enter(),waiting=p=>scheduler.waiting("ports:same",p);
  const stage=(priority,guard=()=>false,expired=()=>false)=>cycle.prepare(design,catalog,guard,priority,expired);
  const flush=async()=>{
    release();
    for(const fn of [...idle]){idle.delete(fn);fn(4)}
    await new Promise(resolve=>setImmediate(resolve));
  };
  return {catalog,design,stage,flush,waiting,advance:ms=>{now+=ms},
    ready:()=>cycle.prepared(catalog)?.has(design.steps[0].op)===true,reset:()=>cycle.reset()};
}

test("TP2 / T8 相同任务重复准备不能延长原截止，计时器未触发时到期的任务也不得挡住新请求",async()=>{
  for(const renew of [false,true]){
    const f=correction();
    f.stage(2);
    f.advance(9999);
    f.stage(2);
    f.stage(3);
    assert.equal(f.waiting(2),true);
    f.advance(2);
    assert.equal(f.waiting(2),false);
    if(renew){
      f.stage(3);
      assert.equal(f.waiting(3),true);
    }
    await f.flush();
    assert.equal(f.ready(),renew);
    f.reset();
  }
});

test("TP2 / V6 优先准备仍受原许可和期限约束，改版、端口变化、主动停止均不可转借优先级",async()=>{
  for(const change of ["old grant","old deadline","new grant","new version","new ports","new source","reset"]){
    const f=correction();
    let blocked=false,expired=false;
    f.stage(2,()=>blocked,()=>expired);
    if(change==="new version")f.design.version++;
    if(change==="new ports")f.catalog.get("local.a").capability.output="lines";
    if(change==="new source")f.design.steps[0].op="local.b";
    f.stage(3,()=>change==="new grant");
    if(change==="reset")f.reset();
    if(change==="old grant")blocked=true;
    if(change==="old deadline")expired=true;
    const fresh=change==="new version"||change==="new ports"||change==="new source";
    assert.equal(f.waiting(2),change.startsWith("old"),change);
    await f.flush();
    assert.equal(f.ready(),fresh,change);
    f.reset();
  }
});

test("TP2 / V6 旧守卫失联不影响主任务，下一轮有效请求可再次进入队列",async()=>{
  const f=correction();
  f.stage(2,()=>{throw Error("no active window")});
  assert.doesNotThrow(()=>f.stage(3));
  assert.equal(f.waiting(2),false);
  assert.equal(f.waiting(3),false);
  f.stage(3);
  assert.equal(f.waiting(3),true);
  await f.flush();
  assert.equal(f.ready(),true);
  f.reset();
});
