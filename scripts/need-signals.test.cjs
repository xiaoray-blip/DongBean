"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const moduleSource=buildSync({
  stdin:{contents:'export * from "./needs24"; export * from "./patternsV3";',resolveDir:resolve(__dirname,"../src/lib"),loader:"ts"},
  write:false,bundle:true,platform:"node",format:"cjs"
}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",moduleSource)(mod,require);
const {needsEngine,blankPatterns,observe,rate}=mod.exports;
const local=(date,hour=9,minute=0)=>new Date(2026,11,date,hour,minute).getTime();
function linked(){
  const ctx=setup(),{world,shelf}=ctx;
  const apps=["study","code"];
  const boards=["a","b"];
  world.boards=boards.map(id=>({id}));
  world.personal={status:"ready",level:3,moments:boards.map((id,i)=>({id,at:i?"15:00":"09:00",day:0,level:-1,topic:"work"}))};
  shelf.flows=boards.map(board=>({id:"plan-"+board,board,steps:apps.map(id=>({app:{id}}))}));
  return {...ctx,apps,submit:(id,outcome,reason)=>ctx.e.feedback(world,shelf,id,outcome,reason)};
}
function setup(allow=true){
  let now=local(1);
  const e=needsEngine(()=>now);
  const world={patterns:blankPatterns(),resources:[]};
  const shelf={workspace:{learn:true},flows:[]};
  const at=(...args)=>{now=local(...args)};
  const spend=(ms)=>{now+=ms};
  const view=(hidden=false)=>e.view(world,shelf,hidden);
  const open=(...apps)=>{
    for(const id of apps){
      world.patterns=observe(world.patterns,id,now);
      e.visit(id);
      spend(61000);
    }
  };
  const score=id=>view().suggestions.find(x=>x.id===id);
  const mute=(id,state=true)=>{world.patterns=rate(world.patterns,id,!state,now)};
  const feedback=(id,result)=>e.feedback(world,shelf,id,result);
  if(allow)e.set(true);
  return {e,world,shelf,at,spend,view,open,score,mute,feedback};
}
test("a trial requires consent, a known local app sequence and an internal target; duplicate trials never overwrite",()=>{
  const {e,view,shelf}=setup(false);
  assert.equal(e.enroll(["study","code"],"plan1"),undefined);
  e.set(true);
  for(const [ids,target] of [
    [[],"plan1"],[["unknown"],"plan1"],[["study","https://example.invalid"],"plan1"],
    [["study"],"../archive"],[["code"],"constructor"],[["code"],""],[new Array(3),"plan1"]
  ])assert.equal(e.enroll(ids,target),undefined);
  assert.equal(view().trials.length,0);
  const apps=["study","code","study","home","play"];
  const id=e.enroll(apps,"plan1");
  assert.equal(id,"plan:study:code:study:home");
  assert.equal(e.enroll(apps,"plan2"),undefined);
  const snapshot=e.checkpoint();
  assert.equal(snapshot.version,1);
  assert.deepEqual(snapshot.decisions.map(x=>[x.id,x.target]),[[id,"plan1"]]);
  assert.deepEqual(snapshot.visits,[]);
  e.resume(JSON.parse(JSON.stringify(snapshot)));
  assert.equal(view().trials[0].target,"plan1");
  assert.equal(view(true).trials.length,0);
  shelf.workspace.learn=false;
  assert.equal(view().trials.length,0);
  e.set(false);
  assert.equal(e.checkpoint(),undefined);
});
test("feedback on a confirmed plan offers one alternative without clicks and awaits a separate decision",()=>{
  const {e,view,score,feedback,at}=setup();
  const id=e.enroll(["study","code"],"reviewed-plan");
  assert.equal(view().metrics.observations,0);
  assert.deepEqual(view().suggestions,[]);
  feedback(id,"failed");
  assert.throws(()=>feedback(id,"failed"));
  const design="design:study:code";
  assert.deepEqual(view().suggestions.map(s=>s.id),[design]);
  assert.match(score(design).reason,/不合用/);
  assert.deepEqual(view().trials,[]);
  assert.equal(e.enroll(["study","code"],"second"),undefined);
  e.trial(design,"approved-board");
  assert.equal(score(design),undefined);
  feedback(design,"helped");
  assert.equal(score(design),undefined);
  assert.deepEqual(view().metrics,{observations:0,helped:1,failed:1,later:0,dismiss:0});
  at(8);
  assert.equal(e.enroll(["study","code"],"second"),id);
  assert.equal(score(design),undefined);
});
test("patternsV3 suppresses muted apps and combinations, but not feedback for already accepted trials",()=>{
  const {e,open,view,score,mute,feedback,world}=setup();
  world.resources=[{id:"one",name:"private-1"},{id:"two",name:"private-2"}];
  open("study","code","study","code","study","code");
  const plan="plan:study:code";
  assert.ok(score(plan));
  assert.equal(e.enroll(["study","code"],"plan1"),plan);
  mute("study");
  assert.equal(view().trials[0].id,plan);
  assert.ok(!view().suggestions.some(x=>x.apps.includes("study")));
  feedback(plan,"failed");
  assert.ok(!view().suggestions.some(x=>x.apps.includes("study")));
  mute("study",false);
  assert.equal(view().suggestions[0].id,"design:study:code");
  assert.equal(view().suggestions.filter(x=>x.id==="design:study:code").length,1);
  mute("code");
  assert.ok(!view().suggestions.some(x=>x.apps.includes("code")));
  assert.doesNotMatch(JSON.stringify(e.checkpoint()),/private/);
});
test("a consistent local time on different days outranks rapid single-day repeats",()=>{
  const {at,open,score,view}=setup();
  at(1,9);open("study","studio");
  at(2,9);open("study","studio");
  at(2,10);open(...Array(8).fill(["code","home"]).flat());
  const a=score("plan:study:studio"),b=score("plan:code:home");
  assert.ok(a&&b);
  assert.ok(a.confidence>b.confidence);
  assert.match(a.reason,/2 天在相近时段/);
  assert.doesNotMatch(b.reason,/相近时段/);
  assert.equal(view().suggestions[0].id,a.id);
  at(2,20);
  assert.ok(score(a.id).confidence<a.confidence);
});
test("only confirmed active schedule apps get priority, with a topic fallback for legacy moments",()=>{
  const {open,world,shelf,view,at}=setup();
  open("home","home","home","code","code","code");
  const base=view().suggestions;
  assert.equal(base[0].confidence,base[1].confidence);
  world.personal={status:"ready",level:3,moments:[
    {topic:"work",id:"morning",at:"09:00",day:0,level:-1},
    {topic:"work",id:"legacy",at:"11:00",day:0,level:-1},
    {topic:"work",id:"quiet",at:"12:00",day:0,level:0}
  ]};
  shelf.flows=[{id:"focus",board:"morning",steps:[{app:{id:"code"}}]}];
  assert.equal(view().suggestions[0].id,"design:code");
  assert.match(view().suggestions[0].reason,/你安排/);
  assert.doesNotMatch(view().suggestions[1].reason,/你安排/);
  at(1,11,20);
  assert.equal(view().suggestions[0].id,"design:home");
  at(1,12,15);
  assert.deepEqual(view().suggestions,[]);
});
test("patterns alone cannot revive forgotten suggestions and quiet hours do not discard feedback",()=>{
  const {e,world,open,view,feedback,at}=setup(false);
  open("home","code");
  at(2);open("home","code");
  e.set(true);
  assert.deepEqual(view().suggestions,[]);
  const id=e.enroll(["home"],"solo");
  world.personal={status:"ready",level:0,moments:[]};
  feedback(id,"failed");
  assert.deepEqual(view().suggestions,[]);
  world.personal.level=2;
  assert.equal(view().suggestions[0].id,"design:home");
  e.set(false);e.set(true);
  assert.deepEqual(view().suggestions,[]);
  assert.equal(view().metrics.failed,0);
});
test("v1 history preserves dismissal, private session boundaries, and expiry",()=>{
  const {e,at,view,open,score,feedback}=setup();
  open("code","home","code");
  e.interrupt();
  open("home");
  assert.deepEqual(view().suggestions,[]);
  open("code","home");
  const plan="plan:code:home";
  assert.ok(score(plan));
  feedback(plan,"dismiss");
  e.resume(JSON.parse(JSON.stringify(e.checkpoint())));
  assert.equal(e.enroll(["code","home"],"other"),undefined);
  at(100);
  assert.equal(view().metrics.observations,0);
  assert.equal(view().metrics.dismiss,0);
  assert.equal(e.enroll(["code","home"],"again"),plan);
  at(115);
  assert.deepEqual(view().trials,[]);
});
test("muting any member also suppresses tool and browser combinations and never forges adjacency",()=>{
  const {open,view,score,mute}=setup();
  open("lab","lab","lab");
  assert.ok(score("tool:lab:physics"));
  mute("physics");
  assert.equal(score("tool:lab:physics"),undefined);
  open("code","browse","study","code","browse","study");
  assert.ok(view().suggestions.some(s=>s.apps.includes("browse")));
  mute("browse");
  assert.ok(!view().suggestions.some(s=>s.apps.includes("browse")));
  assert.equal(score("plan:code:study"),undefined);
});
test("defer, active trial and positive verdict each protect their own cooldown across checkpoint restore",()=>{
  const {e,view,open,feedback,at}=setup();
  const apps=["home","code"],id="plan:home:code";
  open(...apps,...apps);
  feedback(id,"later");
  assert.equal(e.enroll(apps,"same-day"),undefined);
  at(2,10);
  assert.equal(e.enroll(apps,"next-day"),id);
  e.trial(id,"cannot-replace");
  assert.deepEqual(view().trials.map(v=>v.target),["next-day"]);
  feedback(id,"helped");
  e.resume(JSON.parse(JSON.stringify(e.checkpoint())));
  at(10);
  assert.equal(e.enroll(apps,"too-soon"),undefined);
  at(31);
  assert.equal(e.enroll(apps,"again"),id);
});
test("matching app sequences have independent plan trials, corrections and cooldowns across vault restores",()=>{
  const {e,apps,submit,view,world,shelf}=linked();
  const a=e.enroll(apps,"plan-a","a"),b=e.enroll(apps,"plan-b","b");
  assert.equal(a,"plan:study:code");
  assert.ok(b&&a!==b);
  assert.equal(e.enroll(apps,"plan-b","b"),undefined);
  e.resume(JSON.parse(JSON.stringify(e.checkpoint())));
  assert.deepEqual(view().trials.map(t=>[t.id,t.board,t.target]),[[a,"a","plan-a"],[b,"b","plan-b"]]);
  submit(a,"failed","missing");
  assert.equal(view().suggestions.length,0);
  assert.equal(view().issues.length,1);
  assert.equal(view().issues[0].plan,"plan-a");
  assert.equal(view().issues[0].reason,"missing");
  assert.equal(view().trials[0].id,b);
  submit(b,"failed","layout");
  assert.deepEqual(view().suggestions.map(s=>s.retryBoard),["b"]);
  e.resume(JSON.parse(JSON.stringify(e.checkpoint())));
  assert.equal(view().issues.length,2);
  assert.deepEqual(view(true).issues,[]);
  world.boards=world.boards.slice(1);
  shelf.flows=shelf.flows.slice(1);
  e.reconcile(world,shelf);
  assert.deepEqual(view().issues.map(i=>i.board),["b"]);
});
test("concurrent layout repairs keep stable scopes, never changing the other project's retry",()=>{
  const {e,apps,submit,view}=linked();
  const a=e.enroll(apps,"plan-a","a"),b=e.enroll(apps,"plan-b","b");
  submit(b,"failed","layout");
  const retry=view().suggestions[0];
  submit(a,"failed");
  const other=view().suggestions.find(s=>s.retryBoard==="a");
  assert.equal(view().suggestions.length,2);
  assert.equal(view().suggestions.find(s=>s.retryBoard==="b").id,retry.id);
  assert.notEqual(retry.id,other.id);
  assert.equal(e.trial(retry.id,"b","b"),retry.id);
  submit(retry.id,"helped");
  assert.deepEqual(view().suggestions.map(s=>s.retryBoard),["a"]);
  assert.equal(e.trial(other.id,"a","a"),other.id);
  submit(other.id,"failed","readability");
  assert.deepEqual(view().issues.map(i=>[i.board,i.reason]),[["a","readability"]]);
  assert.equal(view().suggestions.length,0);
});
test("feedback cannot promote a personal verdict to another project's ranking or leak free text",()=>{
  const {e,apps,submit,view,open,score}=linked();
  open("home","play","home","play");
  const before=score("plan:home:play").confidence;
  const a=e.enroll(apps,"plan-a","a");
  for(const value of ["unexpected private text",{},null,"constructor",true])
    assert.throws(()=>submit(a,"failed",value));
  assert.throws(()=>submit(a,"helped","missing"));
  assert.equal(view().trials.length,1);
  submit(a,"failed","interrupt");
  assert.doesNotMatch(JSON.stringify(e.checkpoint()),/unexpected private text/);
  assert.equal(score("plan:home:play").confidence,before);
  const b=e.enroll(apps,"plan-b","b");
  assert.ok(b);
  submit(b,"helped");
  assert.equal(score("plan:home:play").confidence,before);
  const checkpoint=e.checkpoint();
  assert.throws(()=>e.resume({...checkpoint,decisions:[{...checkpoint.decisions[0],reason:"untrusted text"}]}));
  assert.throws(()=>e.resume({...checkpoint,decisions:[{...checkpoint.decisions[1],board:"a"}]}));
  assert.equal(e.enroll(apps,"plan-c","../invalid"),undefined);
});
test("later delays exactly one repair without suppressing the other board or forgetting its cause",()=>{
  const {e,apps,at,submit,view}=linked();
  const a=e.enroll(apps,"plan-a","a"),b=e.enroll(apps,"plan-b","b");
  submit(a,"failed","layout");
  submit(b,"failed","layout");
  const id=view().suggestions.find(s=>s.retryBoard==="b").id;
  submit(id,"later");
  assert.deepEqual(view().suggestions.map(s=>s.retryBoard),["a"]);
  at(2,10);
  assert.equal(view().suggestions.find(s=>s.retryBoard==="b")?.id,id);
  submit(id,"dismiss");
  assert.deepEqual(view().suggestions.map(s=>s.retryBoard),["a"]);
});
test("restore binds old linked trials to their original board and rejects stale identities",()=>{
  const {e,apps,shelf,world,view,submit}=linked();
  const a=e.enroll(apps,"plan-a");
  const legacy=e.checkpoint();
  e.resume(JSON.parse(JSON.stringify(legacy)));
  e.reconcile(world,shelf);
  assert.equal(e.enroll(apps,"plan-a","a"),undefined);
  const b=e.enroll(apps,"plan-b","b");
  assert.ok(b&&b!==a);
  assert.deepEqual(view().trials.map(t=>t.board),["a","b"]);
  submit(a,"failed","other");
  assert.deepEqual(view().issues.map(i=>i.board),["a"]);
  assert.equal(view().suggestions.length,0);
  const d=e.checkpoint().decisions.find(t=>t.id===b);
  assert.throws(()=>e.resume({...legacy,decisions:[d,d]}));
  assert.throws(()=>e.resume({...legacy,decisions:[d,{...d,id:a}]}));
  assert.throws(()=>e.resume({...legacy,decisions:[{...d,board:"constructor"}]}));
  assert.equal(e.trial("design:study:code@b","a","a"),undefined);
});
