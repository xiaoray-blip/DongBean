"use strict";
// Production service and admission, with no provider or user material.
// The synthetic endpoint answers the existing public examination only.
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const path=require("node:path");
const code=require("esbuild").buildSync({stdin:{resolveDir:path.join(__dirname,"../src/lib/service"),contents:[
  'export {createServiceAgent} from "../serviceAgent";',
  'export {Allocator} from "./adaptive/allocator";',
  'export {PlatformService} from "./platform/platform";',
  'export {suites} from "./adaptive/assessment";',
  'export {makeServiceRecipe} from "./adaptive/programs";'
].join("\n")},bundle:true,write:false,platform:"node",format:"cjs",external:["*?worker&inline"]}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","exports","require",code)(mod,mod.exports,require);
const {createServiceAgent,Allocator,PlatformService,suites,makeServiceRecipe}=mod.exports;
const rules=["trim","compact","unique","sort","number"];
const request={action:"execute",kind:"create",rules,text:" sample\nitem\nsample"};
const signal=()=>new AbortController().signal;
const profile={level:4,persistent:true,paused:false,research:true,actions:{},
  researchSample:{accepted:4,dismissed:0,failed:0,days:4}};
function fixture(t){
  const service=createServiceAgent();
  const jobs=new Map(),allocator=new Allocator({
    defer(key,p,run){jobs.set(key,{p,run});return true},cancel:key=>jobs.delete(key)
  });
  t.after(()=>{service.reset();allocator.reset()});
  const state={identity:"private-name",budget:2,source:"local",checks:0,asks:0,current:true,blocked:false,consents:0};
  const host={id:randomUUID,guard(){},blocked:()=>state.blocked,sensitive:()=>false,foreground:()=>true,read:async()=>({}),
    feedback:async()=>({enabled:true,changed:true,items:[],platform:structuredClone(profile)}),
    assess:async name=>{
      assert.equal(name,"tools");state.checks++;
      const {identity,budget,source}=state;
      return {identity,budget,source,current:async()=>identity===state.identity&&state.current,
        authorize:async()=>{state.consents++;return true},
        ask:async(_,raw)=>{
          state.asks++;
          assert.doesNotMatch(raw,/sample|private-name/);
          if(JSON.parse(raw).phase==="program")return JSON.stringify({prepare:[rules.slice(0,3)],finish:rules.slice(3)});
          return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>
            [k,[suites.create[k].easy[1],suites.create[k].hard[1]]])));
        }};
    }};
  const send=req=>service.handle(req,host);
  const ctx={host,guard(){},restricted:()=>state.blocked};
  const run=(args=request)=>allocator.run("create",suites.create,makeServiceRecipe(args),ctx);
  const read=(s=signal(),until=performance.now()+200)=>allocator.verifiedPreference("create",host,s,until);
  const drain=async()=>{
    const {p,run}=jobs.get("compete:create");jobs.delete("compete:create");
    assert.equal(p,4);await run(signal());
  };
  return {host,state,allocator,run,read,send,drain};
}
async function moduleReader(f){
  const id=randomUUID();
  const query=(event,payload)=>f.send({action:"platform",event,taskId:id,...payload});
  const steps=["split",...rules].map((op,i)=>({id:"s"+i,op:"local."+op,label:"步骤"+i,from:[i?"s"+(i-1):"material"]}));
  const saved={version:1,title:"合成清单",summary:"合成清单处理",fields:[{id:"material",label:"输入",type:"textarea",required:true}],
    steps,views:[{id:"out",label:"合成结果",type:"list",from:"s5"}]};
  f.host.platform={load:async()=>saved};
  const {design:{version}}=await query("load",{moduleId:randomUUID()});
  return text=>query("run",{version,inputs:{material:text}});
}
test("PREF reaches the real platform inventory without reporting a matched computation or an extra model execution",async t=>{
  const f=fixture(t);
  const run=await moduleReader(f);
  const cold=await run("cold");
  assert.equal(cold.cycle.inventory.model,undefined);
  assert.equal(f.state.checks,0);
  const first=await f.send(request),stable=await f.send(request);
  assert.equal(stable.serviceTurn.ready,true);
  assert.equal(first.allocation.candidateId,stable.allocation.candidateId);
  const calls=f.state.asks;
  const module=await run(request.text);
  const hint=module.cycle.inventory.model;
  assert.equal(hint?.scope,"scene");
  assert.equal(hint.preferred,"model");
  assert.equal(Object.hasOwn(hint,"label"),false);
  assert.equal(hint.ready,false);
  assert.equal(module.cycle.selection,"compute");
  assert.equal(module.cycle.reused,0);
  assert.equal(module.cycle.matched,0);
  assert.equal(module.cycle.inventory.matched,0);
  assert.doesNotMatch(JSON.stringify(hint),/sample|private-name|candidate|create-v|[a-f0-9]{8}-/);
  assert.equal(f.state.asks,calls);
  assert.equal(f.state.consents,0);
  const repeated=await run(request.text);
  assert.equal(repeated.cycle.inventory.model.release,hint.release);
  assert.equal(repeated.cycle.reused,6);
  await f.send({action:"discardCandidate",kind:"create",candidateId:first.allocation.candidateId});
  const before=f.state.checks;
  assert.equal((await run("changed")).cycle.inventory.model,undefined);
  assert.equal(f.state.checks,before);
});
test("a stable version survives live checks without a benchmark event, P4 marks only real prepared artifacts",async t=>{
  const f=fixture(t);
  await f.run();
  assert.equal(f.allocator.benchmark("create"),undefined);
  const installed=await f.read();
  assert.ok(installed&&installed.release>0);
  assert.deepEqual(installed,{release:installed.release,preferred:"model",ready:false,scope:"scene"});
  assert.equal(Object.isFrozen(installed),true);
  for(let i=0;i<3;i++){
    await f.run();
    assert.equal((await f.read()).release,installed.release);
  }
  await f.drain();
  const warm=await f.read();
  assert.equal(warm.ready,true);
  assert.equal(warm.release,installed.release);
  const next=await f.run();
  assert.equal(next.allocation.precomputed,"P4");
  assert.equal((await f.read()).release,installed.release);
  assert.equal(f.state.asks,2);
});
test("a withdrawn or unavailable preference cannot reappear from a configuration round trip or a late result",async t=>{
  for(const mode of ["identity","source","budget","offline","missing","discard","negative","reset"]){
    const f=fixture(t),result=await f.run();
    const before=await f.read();
    assert.ok(before,mode);
    const saved={...f.state},assess=f.host.assess;
    if(mode==="identity")f.state.identity="other";
    if(mode==="source")f.state.source="builtin";
    if(mode==="budget")f.state.budget=0;
    if(mode==="offline")f.state.current=false;
    if(mode==="missing")delete f.host.assess;
    if(mode==="discard")assert.equal(f.allocator.discard("create",result.allocation.candidateId),true);
    if(mode==="negative"){
      const token=randomUUID();
      f.allocator.issued("create",token,result.allocation);f.allocator.outcome("create",token,"failed");
    }
    if(mode==="reset")f.allocator.reset();
    assert.equal(await f.read(),undefined,mode);
    assert.equal(f.state.asks,saved.asks);
    f.host.assess=assess;Object.assign(f.state,saved);
    assert.equal(await f.read(),undefined,mode);
  }
  const f=fixture(t),result=await f.run();
  const gate=Promise.withResolvers(),assess=f.host.assess;
  let entered=false;
  f.host.assess=async name=>({...await assess(name),current:async()=>{entered=true;return gate.promise}});
  const pending=f.read();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(entered,true);
  f.allocator.discard("create",result.allocation.candidateId);
  gate.resolve(true);
  assert.equal(await pending,undefined);
});
test("no publication, unrelated operations, cancellation, deadline or an unreachable endpoint never require another call",async t=>{
  const f=fixture(t);
  assert.equal(await f.read(),undefined);
  assert.equal(f.state.checks,0);
  await f.run();
  const checks=f.state.checks,controller=new AbortController();
  controller.abort();
  assert.equal(await f.read(controller.signal),undefined);
  assert.equal(await f.read(signal(),performance.now()-1),undefined);
  f.state.blocked=true;
  assert.equal(await f.read(),undefined);
  f.state.blocked=false;
  assert.equal(f.state.checks,checks);
  let token;
  f.host.assess=async(_,signal)=>{token=signal;return new Promise(()=>{})};
  assert.equal(await f.read(signal(),performance.now()+25),undefined);
  assert.equal(token?.aborted,true);
  assert.equal(f.state.asks,2);
  assert.equal(f.state.consents,0);
});
test("an ordinary stable scene changes the lab plan only after its own P4 artifact exists",async t=>{
  const f=fixture(t);
  const queue={defer:()=>true,cancel(){},load:()=>0};
  const platform=new PlatformService(queue,(...args)=>f.allocator.verifiedPreference(...args));
  t.after(()=>platform.reset());
  const id=randomUUID();
  const send=(event,more)=>platform.handle({action:"platform",taskId:id,event,...more},f.host,{guard(){},restricted:()=>false});
  const {design:d}=await send("design",{goal:"逐行去重"});
  const study=async text=>{
    const result=await send("run",{version:d.version,inputs:{[d.fields[0].id]:text}});
    assert.equal(result.cycle.reused,0);
    assert.equal(result.cycle.selection,"compute");
    const grant={version:d.version,runId:result.cycle.runId};
    const report=await send("study",grant);
    await send("studyStop",grant);
    assert.equal(report.study.factors.includes("opportunity"),false);
    return report.study.factors.includes("prepared-route");
  };
  await f.run();
  assert.equal(await study("first"),false);
  for(let i=0;i<3;i++)await f.run();
  await f.drain();
  assert.equal(await study("second"),true);
  assert.equal(f.state.asks,2);
  f.state.current=false;
  assert.equal(await study("third"),false);
  assert.equal(f.state.asks,2);
});
test("new route or rule gets a new ordinal, while an unrelated task performs no provider discovery",async t=>{
  const f=fixture(t);
  await f.send(request);
  const run=await moduleReader(f);
  const first=(await run("first")).cycle.inventory.model;
  assert.ok(first);
  await f.send({...request,rules:["trim","unique","number"]});
  const changed=(await run("second")).cycle.inventory.model;
  assert.ok(changed&&changed.release!==first.release);
  f.state.identity="next-local";
  assert.equal((await run("third")).cycle.inventory.model,undefined);
  await f.send(request);
  const fresh=(await run("fourth")).cycle.inventory.model;
  assert.ok(fresh&&fresh.release!==changed.release&&fresh.release!==first.release);
  const taskId=randomUUID();
  const send=(event,args)=>f.send({action:"platform",taskId,event,...args});
  const {design}=await send("design",{goal:"转为大写"});
  const checks=f.state.checks;
  const result=await send("run",{version:design.version,inputs:{[design.fields[0].id]:"abc"}});
  assert.equal(result.cycle.inventory.model,undefined);
  assert.equal(f.state.checks,checks);
});
test("a weak stage cannot recreate a withdrawn candidate as a fresh preference",async t=>{
  const f=fixture(t),assess=f.host.assess;
  f.host.assess=async name=>{
    const endpoint=await assess(name);
    return {...endpoint,ask:async(system,raw)=>{
      const reply=JSON.parse(await endpoint.ask(system,raw));
      return JSON.stringify({...reply,finish:[]});
    }};
  };
  const reply=await f.run();
  assert.ok(reply.allocation.candidateId);
  assert.equal((await f.read()).label,"rejected");
  assert.ok(f.allocator.discard("create",reply.allocation.candidateId));
  const checks=f.state.checks;
  assert.equal(await f.read(),undefined);
  assert.equal(f.state.checks,checks);
});
