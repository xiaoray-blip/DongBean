"use strict";
// Independent, offline smoke test using the packaged local model and synthetic documents.
const assert=require("node:assert/strict");
const {openEngine}=require("../release/engine/engine.cjs");
async function verify(){
  const clock=()=>new Date(2026,11,21,13,15).getTime();
  const host=openEngine({clock});
  const send=(op,args={})=>host.dispatch({op,...args});
  const next=(d,op,args={})=>send(op,{sessionId:d.sessionId,turn:d.turn,...args});
  const confirm=async p=>send("confirm",{token:(await p).token});
  try{
    await confirm(send("settings",{learn:true,needs:true,level:3}));
    for(const [name,text] of [
      ["生态观察","教学模型甲，每分钟处理 12 条观测记录。测试共有 100 条数据，未测内存占用。"],
      ["生态观察综述","教学模型乙，每分钟处理 9 条观测记录。测试共有 100 条数据，两个模型均未注明运行环境。"]
    ])await confirm(send("resource",{name,text}));
    const start=await send("needStart");
    let draft=await next(start,"needAnswer",{text:"工作日 13:00 阅读生态论文"});
    const link=draft.links[0];
    assert(link.capabilities.includes("study")&&link.resources.length===2);
    const hint=await next(draft,"needHint",{index:0});
    const suggested=hint.draft.flows[0].steps.slice(1).map(s=>s.kind);
    if(hint.turn!==draft.turn)draft=await next(hint,"needBack");
    assert.equal(draft.draft.flows[0].steps.length,1);
    console.log(JSON.stringify({model:(await send("runtime")).model,suggested,sources:link.resources.length}));
    const report=await next(draft,"needStudy",{index:0,ids:link.resources});
    assert.equal(report.kind,"study");
    assert(report.preview.draft&&report.preview.review&&report.preview.clips.length>=2);
    assert.equal((await send("status")).resources.length,2);
    const saved=await confirm(report);
    assert(saved.resource);
    draft=await next(draft,"needAnswer",{text:"再写代码"});
    draft=await next(draft,"needDraft");
    const created=await confirm(next(draft,"needApply"));
    const context=await send("needContext");
    assert.equal(context.current.board,created.board);
    assert.deepEqual(created.trials,["plan:study:code"]);
    await confirm(send("finish",{plan:created.plans[0],key:context.current.next.key}));
    assert.equal((await send("needContext")).current.completed,1);
    const failed=await send("needFeedback",{id:created.trials[0],outcome:"failed"});
    const option=failed.suggestions.find(v=>v.id==="design:study:code");
    assert(option);
    const other=await send("needStart",{suggestionId:option.id});
    assert.notEqual(other.draft.flows[0].mode,draft.draft.flows[0].mode);
    const revised=await confirm(next(other,"needApply"));
    assert.equal(revised.board,created.board);
    assert.deepEqual(revised.plans,created.plans);
    assert.equal((await send("needContext")).current.completed,1);
    assert.deepEqual(revised.trials,[option.id]);
    const final=await send("needFeedback",{id:option.id,outcome:"helped"});
    const user=await send("humanStart",{board:created.board,goal:"阅读资料，然后写代码做实验",model:true});
    const chosen=user.round.proposed.map(x=>x.op);
    assert.deepEqual(chosen,["read","experiment"]);
    await send("read",{resource:saved.resource});
    const sim=await send("experiment",{mode:"js"});
    assert(sim.preview.text.length>0);
    assert.deepEqual((await send("humanStatus")).round.completed.map(x=>x.op),["read"]);
    await confirm(sim);
    const plan=await confirm(send("humanReview",{round:user.round.id,decision:"keep",helped:true,benefit:"clearer"}));
    const reuse=await send("humanUse",{board:created.board,key:plan.key});
    assert.equal(reuse.round.next.op,"read");
    await send("read",{resource:saved.resource,step39:reuse.round.next.ticket});
    assert.equal((await send("needContext")).journey.round.next.op,"experiment");
    const runtime=await send("runtime");
    assert.equal(final.metrics.failed,1);assert.equal(final.metrics.helped,1);
    assert.equal((await send("continuity")).persistence,false);
    console.log(JSON.stringify({model:runtime.model,device:runtime.device,approvedReports:1,advice:user.round.source,modelFocus:user.round.modelFocus?.map(x=>x.op),chosen,verifiedReuse:true,
      excerptCount:report.preview.clips.length,draftChars:report.preview.draft.length,reviewChars:report.preview.review.length,
      trial:created.trials[0],alternative:option.id,reusedBoard:true,completed:1,metrics:final.metrics,persistence:false}));
  }finally{host.close()}
}
verify().catch(e=>{console.error(e);process.exitCode=1});
