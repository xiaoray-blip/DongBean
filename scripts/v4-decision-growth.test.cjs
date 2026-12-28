"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const code=buildSync({stdin:{resolveDir:resolve(__dirname,"../src/lib/service"),contents:
  'export {PlatformService} from "./platform/platform";'},
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const moduleUnderTest={exports:{}};
new Function("module","require",code)(moduleUnderTest,require);
const {PlatformService}=moduleUnderTest.exports;
const sample=n=>({accepted:n,dismissed:0,failed:0,days:n});

async function fixture(t,mode){
  const taskId=randomUUID(),log=[],calls=[];
  const scheduler={load:()=>0,cancel(){},waiting:()=>false,defer(){return true}};
  const service=new PlatformService(scheduler);
  t.after(()=>service.reset());
  let memory=true,foreground=true;
  const policy={persistent:true,research:true,paused:false,level:4,researchSample:sample(4)};
  const host={platform:{},foreground:()=>foreground,guard(){},sensitive:()=>false,blocked:()=>false,id:randomUUID,
    read:async()=>({}),feedback:async req=>{
      log.push(req.event);
      return {enabled:memory,platform:{...policy,actions:{[req.code]:sample(4)}}};
    }};
  const send=(event,args,id=taskId)=>service.handle({action:"platform",taskId:id,event,...args},host,
    {guard(){},restricted:()=>false});
  const goal="按行拆分，再去重",revision="再按自然顺序排序";
  const {design:template}=await send("design",{goal:goal+"，"+revision},randomUUID());
  const {design:prior}=await send("design",{goal});
  const run=()=>send("run",{version:prior.version,inputs:{f1:"PrivateMX\nSampleDC\nPrivateMX"}});
  await run();const next=await run();
  assert.equal(next.cycle.canCompareEffort,true);
  const response={version:prior.version,runId:next.cycle.runId};
  if(mode!=="skip")response.effort=["same","harder"].includes(mode)?mode:"easier";
  await send(mode==="unmet"?"unsatisfied":"satisfied",response);
  if(mode==="research")policy.research=false;
  if(mode==="memory")memory=false;
  if(mode==="drift")policy.researchSample=sample(5);
  if(mode==="reset")service.resetFeedback();
  if(mode==="new-run")await run();
  if(mode==="different"){
    const other=await send("design",{goal});
    prior.version=other.design.version;
  }
  const variant=structuredClone(template);
  if(mode==="new-step")variant.steps.at(-1).label="新步骤";
  else if(mode==="operation")variant.steps[1].label="第二步另名";
  else variant.views[1].label="第二项另名";
  host.platform.propose=async(input,capabilities,signal,hint)=>{
    calls.push({input,capabilities,hint});
    assert.equal(signal.aborted,false);
    if(mode==="hidden")foreground=false;
    return variant;
  };
  log.length=0;
  const result=await send("revise",{version:prior.version,goal:revision,allowLocalModel:true});
  assert.equal(result.selection.eligible,2,mode);
  assert.equal(calls.length,1,mode);
  assert.equal(log.length,1,mode);
  assert.deepEqual(result.design.steps.map(s=>s.op),["local.split","local.unique","local.sort"]);
  assert.doesNotMatch(JSON.stringify([calls,result.selection]),/PrivateMX|SampleDC|easier|harder|researchSample|runId/);
  return {selection:result.selection,calls};
}

test("DF 同版再次完整使用且本人确认达成并更省事，才优先保留原有步骤和结果名称",async t=>{
  const repeated=await fixture(t,"view");
  assert.equal(repeated.selection.source,"rules");
  const {rules,model}=repeated.selection.evidence;
  assert.equal(rules.values.continuity,model.values.continuity+1);
  assert.equal(rules.retained,2);
  assert.equal((await fixture(t,"operation")).selection.source,"rules");
  const changed=await fixture(t,"new-step");
  assert.equal(changed.selection.source,"model");
  assert.equal(changed.selection.evidence.rules.values.continuity,changed.selection.evidence.model.values.continuity);
  const skipped=await fixture(t,"skip");
  assert.equal(skipped.selection.source,"model");
  assert.deepEqual(skipped.calls,repeated.calls);
  assert.deepEqual(skipped.selection.weights,repeated.selection.weights);
});

test("DF 明示未达成、无省事证据、授权或样本变化、前台切换及新轮次都不沿用旧比较",async t=>{
  for(const mode of ["same","harder","unmet","research","memory","drift","hidden","new-run","different","reset"]){
    const {selection}=await fixture(t,mode);
    assert.equal(selection.source,"model",mode);
    const {rules,model}=selection.evidence;
    assert.equal(rules.values.continuity,model.values.continuity,mode);
  }
});
