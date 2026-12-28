"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],
  platform:"node",bundle:true,format:"cjs",external:["*?worker&inline"],write:false}).outputFiles[0].text;
function setup(t) {
  const mod={exports:{}};
  new Function("module","require",bundle)(mod,require);
  const service=mod.exports.createServiceAgent();
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,changed:true,items:[]})};
  return {host,service,send:request=>service.handle(request,host)};
}
const list={action:"execute",kind:"create",text:"a\nb\na",rules:["unique"]};
async function by(ms,work){
  const cancel=new AbortController();
  try{return await Promise.race([work,delay(ms,0,{signal:cancel.signal}).then(()=>assert.fail("等待超过用例截止时间"))])}
  finally{cancel.abort()}
}

test("T1–T5 不扫描正文指令，按实际工作量和已核验的明确保留规则动态收紧原预算",async t=>{
  const {send,host}=setup(t);
  const quick=await send({...list,text:"质量优先\n别等\n别等"});
  const normal=await send(list);
  assert.equal(quick.serviceTurn.firstMs,normal.serviceTurn.firstMs);
  const complex=await send({...list,rules:["trim","compact","unique","sort","number"]});
  assert.ok(complex.serviceTurn.finishMs>normal.serviceTurn.finishMs);
  const large=await send({...list,text:"a".repeat(49000)});
  assert.ok(large.serviceTurn.finishMs>normal.serviceTurn.finishMs);
  const signal={service:"create",ruleSource:"kept",recipeV1:4,confidence:1,positive:2,negative:0};
  host.feedback=async()=>({enabled:true,changed:true,items:[signal]});
  const saved=await send(list);
  assert.equal(saved.route,"reuse");
  assert.equal(saved.result.output,"a\nb");
  assert.ok(saved.serviceTurn.firstMs<normal.serviceTurn.firstMs);
  assert.equal(saved.serviceTurn.ready,true);
  const mismatch=await send({...list,rules:["number"]});
  assert.equal(mismatch.serviceTurn.ready,false);
  const hidden=await send({...list,demo:true});
  assert.equal(hidden.serviceTurn.ready,false);
  assert.equal(hidden.route,"create");
  await assert.rejects(send({...list,ready:true}));
});
test("T2 显式请求紧迫度和真实纠正意图改变等待上限，不把材料内容当作节奏指令",async t=>{
  const {host,send}=setup(t);
  const baseline=await send(list);
  const retry=await send({...list,baselineRules:["trim"],explicit:["unique"]});
  assert.ok(retry.serviceTurn.firstMs<baseline.serviceTurn.firstMs);
  const a=await send({action:"plan",text:"帮我整理清单"});
  const b=await send({action:"plan",text:"请尽快帮我整理清单"});
  assert.equal(b.kind,a.kind);
  assert.ok(b.serviceTurn.firstMs<a.serviceTurn.firstMs);
  await assert.rejects(send({action:"plan",text:"请尽快别整理清单"}));
  await assert.rejects(send({action:"plan",text:"请尽快整理清单并上传"}));
  host.feedback=async()=>({enabled:false,items:[]});
  const old=await send({...list,text:"请尽快帮我整理清单"});
  assert.equal(old.serviceTurn.firstMs,baseline.serviceTurn.firstMs);
});
test("T6 多个无响应的可选宿主共享首响时限，保留独立核验时间",async t=>{
  const {host,send}=setup(t);
  const wait=Promise.withResolvers();
  let writes=0,calls=0;
  host.feedback=async req=>{
    if(req.action==="suggestions")return {enabled:true,items:[]};
    writes++;return wait.promise;
  };
  host.assess=async()=>{calls++;return wait.promise};
  try{
    const result=await by(650,send({...list,rules:["trim","compact","unique","sort","number"]}));
    assert.equal(result.result.output,"1. a\n2. b");
    assert.equal(result.verified,true);
    assert.equal(result.session,"");
    assert.equal(calls,1);
    assert.equal(writes,1);
    assert.equal(result.serviceTurn.withinFirst,true);
    assert.equal(result.serviceTurn.withinFinish,true);
  }finally{wait.resolve()}
});
test("T4 迟到的就绪信号不能重置已经流逝的首次或完整时限",()=>{
  const src=buildSync({entryPoints:[resolve(__dirname,"../src/lib/service/cycle/sceneTime.ts")],
    bundle:true,platform:"node",format:"cjs",write:false}).outputFiles[0].text;
  let at=0;
  const api={exports:{}};
  new Function("module","require","performance",src)(api,require,{now:()=>at});
  const budget=api.exports.requestTime(list,{entered:0,restricted:false},{load:()=>0});
  const initial=budget.report();
  at=initial.firstMs+10;
  budget.ready();budget.ready();
  assert.ok(budget.report().firstMs<=initial.firstMs);
  assert.ok(budget.report().finishMs<=initial.finishMs);
  assert.equal(budget.report().withinFirst,false);
  assert.equal(budget.report().elapsedMs,at);
});
