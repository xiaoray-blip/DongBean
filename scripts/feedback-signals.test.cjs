"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {observe,preferences,candidates,forget,suggestedReplies}=require("../electron/feedbackSignals.cjs");
const day=n=>new Date(2025,0,1+n,9,45).getTime();
const applied={applied:true};
const label="private-demo@example.invalid";
const meeting={day:1,level:0,mode:"grid",title:label,board:"temporary-board",at:"09:17",
  steps:[{kind:"library",label,cell:"temporary-cell"},{kind:"pad",label}]};
const need=(patch={})=>({op:"needApply",preview:{flows:[{...meeting,...patch}],alias:label}});
const verdict=(outcome,reason)=>({op:"needFeedback",id:"plan:study:home@temporary-board",outcome,reason});
const keys=state=>candidates(state).map(r=>r.key).sort();

test("only successful confirmed local receipts can add evidence",()=>{
  const state={};
  assert.deepEqual(preferences(state),[]);
  assert.deepEqual(suggestedReplies(state),[]);
  for(const receipt of [null,{}, {token:"pending",preview:meeting},{applied:false},
    {...applied,error:"failed"},{...applied,canceled:true},{...applied,private:true}]){
    assert.equal(observe(state,need(),receipt,day(0)),false);
  }
  assert.equal(observe(state,{...need(),private:true},applied,day(0)),false);
  assert.equal(observe(state,{op:"needAnswer",text:label},{draft:meeting},day(0)),false);
  assert.equal(observe(state,need({day:3}),applied,day(0)),false);
  assert.equal(observe(state,{op:"visit",app:"study"},{recorded:false},day(0)),false);
  assert.deepEqual(state,{});
});

test("approved routines yield distinct aspects, never transcripts, handles, or clock times",()=>{
  const state={};
  assert.ok(observe(state,need(),applied,day(0)));
  assert.equal(preferences(state).length,5);
  assert.deepEqual(candidates(state),[]);
  for(let n=0;n<50;n++)assert.equal(observe(state,need(),applied,day(0)+n),false);
  assert.ok(observe(state,need(),applied,day(1)));
  assert.deepEqual(keys(state),["calendar:study:home","layout:study:home","quiet:study:home","sequence:study:home","time:study:home"]);
  assert.equal(new Set(candidates(state).map(r=>r.question)).size,5);
  assert.ok(candidates(state).every(r=>r.count===2&&r.confidence>=.8));
  assert.match(candidates(state).find(r=>r.key.startsWith("time")).answer,/上午/);
  assert.deepEqual(suggestedReplies(state),["看资料"]);
  assert.doesNotMatch(JSON.stringify([state,candidates(state)]),/private-demo|temporary|09:17|@|2025-01|https?:/);
  assert.deepEqual(candidates(JSON.parse(JSON.stringify(state))),candidates(state));
  observe(state,need({mode:"cards",level:-1,at:"",day:2}),applied,day(2));
  assert.deepEqual(keys(state),["sequence:study:home"]);
  assert.match(preferences(state).find(r=>r.key.startsWith("layout")).answer,/卡片/);
});

test("validated outcome supersedes inferred choices and snoozing is neutral",()=>{
  const state={};
  observe(state,need(),applied,day(0));
  observe(state,verdict("helped"),{enabled:true},day(0));
  assert.deepEqual(keys(state),["sequence:study:home"]);
  assert.equal(observe(state,verdict("later"),{enabled:true},day(1)),false);
  assert.ok(observe(state,verdict("failed","interrupt"),{enabled:true},day(2)));
  assert.deepEqual(keys(state),["sequence:study:home"]);
  assert.deepEqual(suggestedReplies(state),["看资料"]);
  observe(state,verdict("failed","interrupt"),{enabled:true},day(12));
  assert.deepEqual(keys(state),["failed:study:home","sequence:study:home"]);
  assert.match(candidates(state).find(row=>row.key.startsWith("failed:")).answer,/打扰/);
  assert.match(preferences(state).find(row=>row.key.startsWith("layout:")).answer,/并排/);
  observe(state,verdict("helped"),{enabled:true},day(20));
  assert.deepEqual(keys(state),["sequence:study:home"]);
  observe(state,verdict("dismiss"),{enabled:true},day(21));
  assert.deepEqual(keys(state),[]);
  assert.deepEqual(suggestedReplies(state),[]);
  assert.equal(preferences(state).length,5);
});

test("a plan needs independent support, incomplete work and raw URLs have no weight",()=>{
  const state={};
  const steps=[{app:{id:"study",name:label},done:true},{app:{id:"home",url:label},done:false}];
  observe(state,{op:"plan",preview:{steps}},applied,day(0));
  assert.equal(observe(state,{op:"finish",preview:{steps}},applied,day(1)),false);
  assert.deepEqual(keys(state),[]);
  steps[1].done=true;
  assert.ok(observe(state,{op:"finish",preview:{steps}},applied,day(1)));
  assert.deepEqual(keys(state),["sequence:study:home"]);
  assert.doesNotMatch(JSON.stringify(state),/private-demo|url/);
  assert.ok(forget(state,"sequence:study:home"));
  assert.equal(forget(state,"sequence:study:home"),false);
  observe(state,{op:"finish",preview:{steps}},applied,day(2));
  assert.deepEqual(keys(state),[]);
});

test("coarse usage needs several distinct days and a negative rating cancels the suggestion",()=>{
  const state={};
  const visit=n=>observe(state,{op:"visit",app:"media"},{recorded:true},day(n));
  assert.ok(visit(0));
  for(let i=0;i<100;i++)assert.equal(visit(0),false);
  visit(1);visit(2);
  assert.deepEqual(keys(state),[]);
  visit(3);
  assert.deepEqual(keys(state),["visit:media"]);
  assert.deepEqual(suggestedReplies(state),["看视频"]);
  observe(state,{op:"rate",preview:{app:"media",positive:false}},applied,day(4));
  assert.deepEqual(keys(state),[]);
  assert.equal(visit(5),false);
  observe(state,{op:"rate",preview:{app:"media",positive:false}},applied,day(5));
  assert.deepEqual(keys(state),["rate:media"]);
  assert.deepEqual(suggestedReplies(state),[]);
  observe(state,{op:"rate",preview:{app:"media",positive:true}},applied,day(6));
  assert.deepEqual(keys(state),[]);
});

test("explicit reply style, participation and layout rules replace older answers",()=>{
  const state={};
  for(const rule of ["book","code"]){
    observe(state,{op:"preference",preview:{rule},text:label},applied,day(0));
    assert.deepEqual(keys(state),["rule"]);
  }
  assert.match(candidates(state)[0].answer,/数据表/);
  observe(state,{op:"preference",preview:{rule:"manual"}},applied,day(1));
  assert.deepEqual(keys(state),[]);
  const preview={voice:"brief",personality:"precise"};
  observe(state,{op:"identity",identity:{voice:"brief"},preview},applied,day(1));
  assert.deepEqual(keys(state),["voice"]);
  assert.equal(observe(state,{op:"settings",preview:{level:3}},applied,day(1)),false);
  observe(state,{op:"settings",level:0,preview:{level:0}},applied,day(1));
  assert.deepEqual(keys(state),["level","voice"]);
  assert.match(candidates(state).find(r=>r.key==="level").answer,/保持安静/);
});

test("routine scene autosaves don't learn default settings or private board identifiers",()=>{
  const state={};
  const save=(tone,d)=>observe(state,{op:"spaceWrite",space:{version:1,current:label,scale:1,tone}},{saved:true},day(d));
  assert.equal(save("lake",0),false);
  assert.equal(save("lake",1),false);
  assert.ok(save("ink",2));
  assert.deepEqual(keys(state),[]);
  assert.ok(save("ink",3));
  assert.deepEqual(keys(state),["scene:tone"]);
  assert.doesNotMatch(JSON.stringify(state),/private-demo|scale/);
  forget(state,"scene:tone");
  assert.equal(save("ink",4),false);
});

test("approved and verified trials, kept work methods, and explicit reversals",()=>{
  const state={};
  const trial={aim:"compare",method:"units",board:label};
  const method={benefit:"clearer",steps:[{op:"read",label},{op:"study",label}]};
  assert.equal(observe(state,{op:"humanReview",preview:method},applied),false);
  const kept={applied:true,retained:true};
  observe(state,{op:"cycleDecide",preview:trial},kept);
  observe(state,{op:"humanReview",preview:method},kept);
  assert.deepEqual(keys(state),["cycle:compare","method:read:study"]);
  assert.doesNotMatch(JSON.stringify(state),/private-demo/);
  observe(state,{op:"humanUndo",preview:method},applied);
  observe(state,{op:"cycleForget",preview:trial},applied);
  assert.deepEqual(keys(state),[]);
});

test("category votes require agreement and support cancellation and reversal",()=>{
  const state={};
  const rate=(vote,previous)=>observe(state,{op:"themeFeedback",theme:"music",vote,previous},{},day(0));
  rate("up");rate("up");
  assert.deepEqual(keys(state),[]);
  rate("up");
  assert.deepEqual(keys(state),["theme:music"]);
  rate("down","up");
  assert.deepEqual(keys(state),[]);
  rate("undo","down");rate("undo","up");rate("undo","up");
  assert.deepEqual(preferences(state),[]);
});

test("engine rating offers need independent dates, never encode a response or execution grant",()=>{
  const state={};
  const rate=(vote,previous,n)=>observe(state,{op:"engineOutcome",engine:"study",vote,previous,text:label},{},day(n));
  rate("up",undefined,0);rate("up",undefined,0);rate("up",undefined,0);
  assert.deepEqual(keys(state),[]);
  rate("up",undefined,1);rate("up",undefined,2);
  assert.deepEqual(keys(state),["engine:study"]);
  assert.match(candidates(state)[0].answer,/是否需要帮助/);
  assert.doesNotMatch(JSON.stringify([state,candidates(state)]),/private-demo/);
  rate("undo","up",3);
  assert.deepEqual(keys(state),[]);
});

test("unrecognized categories are not retained, including inherited object keys",()=>{
  const state={};
  for(const bad of [label,"__proto__","constructor","toString","https://example.invalid",["study"]]){
    const events=[
      {op:"visit",app:bad},{op:"needFeedback",id:"plan:"+bad,outcome:"helped"},
      {op:"themeFeedback",theme:bad,vote:"up"},{op:"engineOutcome",engine:bad,vote:"up"},
      {op:"preference",preview:{rule:bad}},{op:"cycleDecide",preview:{aim:bad,method:"units"}},
      need({steps:[{kind:bad}]})
    ];
    for(const e of events){
      if(e.op==="needFeedback"&&Array.isArray(bad))continue;
      assert.equal(observe(state,e,{recorded:true,applied:true,retained:true}),false);
    }
  }
  assert.deepEqual(state,{});
});

test("newly adopted order supersedes the old order without generating a second target",()=>{
  const state={};
  observe(state,verdict("helped"),{},day(0));
  const reverse=need({steps:[{kind:"pad"},{kind:"library"}]});
  observe(state,reverse,applied,day(1));
  assert.deepEqual(candidates(state),[]);
  observe(state,reverse,applied,day(2));
  assert.equal(keys(state).filter(k=>k.startsWith("sequence:")).length,1);
  assert.ok(keys(state).includes("sequence:home:study"));
  assert.equal(observe(state,{op:"engineOutcome",engine:"needs",vote:"undo",previous:"up"},{},day(2)),false);
});
