"use strict";
// Compile the production Service Agent first. All data and clock values below
// are synthetic. No profile, model download, network or training is needed.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {create}=require("../electron/feedbackCenter.cjs");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

const options={enabled:true,habits:true,memory:true,includePreferences:false};
const sample="纸飞机沿直线飞行。纸飞机落下。\n三角形具有稳定的形状。";
const table={left:"项目,数值\n甲,9\n乙,2",right:"项目,数值\n乙,2\n甲,10"};
const initial={width:"standard",hints:"shown"};
function setup(data={examples:[],paused:false}){
  let now=new Date(2026,2,11,9).valueOf(),quiet=false,visible=true,fail=false;
  const notices=[];
  const center=create({data,persistence:true,now:()=>now,quiet:()=>quiet,context:()=>({learningAllowed:true,needsAllowed:true}),
    save(){if(fail)throw Error("synthetic vault failure")},approve:async(_,args)=>notices.push(args.notice)});
  const feedback=req=>center.handle(req);
  const agent=createServiceAgent();
  const host={id:randomUUID,guard(){},blocked:()=>quiet||data.paused,sensitive:text=>/private-secret/.test(text),
    read:async()=>({}),foreground:()=>visible,feedback};
  const send=req=>agent.handle(req,host);
  const run=(kind,args={})=>send({action:"execute",kind,...(kind==="compare"?table:{text:sample}),...args});
  const event=(run,event,args={})=>send({action:"outcome",kind:run.kind,session:run.session,event,...args});
  const change=(run,event,choices)=>send({action:"detail",kind:run.kind,session:run.session,event,...(choices?{choices}:{})});
  const status=()=>feedback({action:"status"});
  const suggestions=async kind=>(await feedback({action:"suggestions"})).items.find(row=>row.service===kind)?.defaults;
  const row=async key=>(await status()).details.find(item=>item.key===key);
  return {agent,host,data,center,feedback,send,run,event,change,notices,row,status,suggestions,
    enable:opts=>feedback({action:"configure",...options,detailMemory:true,...opts}),
    next:()=>{now+=86400000},advance:ms=>{now+=ms},quiet:value=>{quiet=value},visible:value=>{visible=value},fail:value=>{fail=value}};
}

test("Older grants never opt in. Consent, privacy and withdrawal invalidate all detailed evidence and tokens",async()=>{
  const f=setup();
  await f.feedback({action:"configure",...options});
  assert.equal((await f.status()).detailMemory,false);
  const old=await f.run("study",{choices:{width:"wide"},baselineChoices:initial});
  assert.ok(old.session&&!old.detail);
  assert.equal((await f.change(old,"keep",{width:"wide"})).recorded,false);
  assert.equal(f.data.feedback.details,undefined);
  await f.enable();
  assert.equal(f.notices.length,2);
  assert.match(f.notices.at(-1),/细项反馈/);
  assert.equal((await f.change(old,"keep",{width:"wide"})).recorded,false);
  const launch=await f.run("study",{choices:initial});
  assert.equal(launch.detail,true);
  await f.change(launch,"keep",{width:"standard"});
  assert.equal((await f.suggestions("study")).width,"standard");
  const snapshot=JSON.stringify(f.data.feedback.details);
  for(const flag of ["private","quiet","demo","restored"]){
    const attempt=await f.run("study",{[flag]:true,baselineChoices:initial,choices:{width:"wide"}});
    assert.ok(!attempt.session&&!attempt.detail);
  }
  await f.run("study",{text:"private-secret",choices:{width:"wide"},baselineChoices:initial});
  assert.equal(JSON.stringify(f.data.feedback.details),snapshot);
  const current=await f.run("study",{choices:initial});
  f.quiet(true);
  assert.deepEqual((await f.status()).details,[]);
  assert.equal((await f.change(current,"change",{width:"narrow"})).recorded,false);
  f.quiet(false);
  await f.enable({detailMemory:false});
  assert.equal(f.data.feedback.details,undefined);
  assert.deepEqual((await f.status()).details,[]);
  await f.enable();
  assert.equal((await f.change(current,"change",{width:"wide"})).recorded,false);
  assert.deepEqual((await f.status()).details,[]);
});

test("Exact field rollback after keep, export and repeated edits does not undo the other setting",async()=>{
  const f=setup();await f.enable();
  const book=await f.run("study",{choices:initial});
  await f.change(book,"change",{width:"wide",hints:"hidden"});
  await f.change(book,"keep",{width:"wide",hints:"hidden"});
  await f.event(book,"export",{method:"excerpt"});
  assert.deepEqual(await f.suggestions("study"),{width:"wide",hints:"hidden"});
  assert.equal((await f.change(book,"undo",{width:"standard"})).recorded,true);
  assert.deepEqual(await f.suggestions("study"),{hints:"hidden"});
  assert.equal((await f.change(book,"undo",{width:"standard"})).recorded,false);
  const width=await f.row("detail:study:width");
  assert.equal(width.observed.undos,1);
  assert.equal(width.observed.completed,0);
  assert.equal(width.inference.level,"none");
  assert.equal((await f.row("detail:study:hints")).observed.completed,1);
  await f.change(book,"change",{width:"wide"});
  await f.change(book,"change",{width:"narrow"});
  await f.change(book,"undo",{width:"wide"});
  assert.equal((await f.row(width.key)).value,"wide");
  await f.change(book,"change",{width:"standard"});
  assert.equal((await f.row(width.key)).inference.level,"none");
  await f.feedback({action:"forget",key:"detail:study:hints"});
  assert.equal((await f.change(book,"keep",{hints:"hidden"})).recorded,false);
  assert.equal(await f.suggestions("study"),undefined);
});

test("A held field, fresh receipt and verified completion on separate days enable local recall and controlled examples",async()=>{
  const f=setup();await f.enable();
  for(let i=0;i<3;i++){
    const book=await f.run("study",{choices:initial});
    await f.change(book,"change",{width:"wide"});
    assert.ok((await f.event(book,"export",{method:"excerpt"})).recorded);
    assert.equal((await f.event(book,"export",{method:"excerpt"})).recorded,false);
    const row=await f.row("detail:study:width");
    assert.equal(row.observed.reuseDays,i);
    assert.equal(row.observed.days,i+1);
    assert.equal(row.origin,"default");
    assert.equal(row.source,"tool");
    assert.equal(row.inference.level,["weak","likely","stable"][i]);
    f.next();
  }
  assert.equal((await f.suggestions("study")).width,"wide");
  assert.match(f.center.recall("learning","阅读资料的宽度")?.detail.context,/宽栏/);
  assert.equal(f.center.recall("webAssistant","阅读资料的宽度")?.detail,undefined);
  assert.equal(f.center.recall("learning","本次阅读资料用窄栏")?.detail,undefined);
  assert.equal(f.data.examples.length,0);
  await f.enable({includePreferences:true});
  const derived=f.data.examples.find(x=>x.preferenceKey==="detail:study:width");
  assert.ok(derived&&f.center.usable(derived));
  f.data.policy={enabled:true};
  await f.feedback({action:"forget",key:derived.preferenceKey});
  assert.equal(f.data.examples.some(x=>x.preferenceKey===derived.preferenceKey),false);
  assert.equal(f.center.usable(derived),false);
  assert.equal(f.data.policy,null);
  assert.equal(await f.suggestions("study"),undefined);
});

test("Finite table settings, active time and completed results are independent observations",async()=>{
  const f=setup();await f.enable();
  const original={view:"all",order:"original"};
  const result=await f.run("compare",{choices:original});
  await f.change(result,"change",{view:"changes",order:"difference"});
  const pulse=async(ms=5000)=>{f.advance(ms);return f.change(result,"active")};
  f.visible(false);
  for(let i=0;i<15;i++)await pulse();
  assert.equal((await f.row("detail:compare:order")).observed.active,"none");
  f.visible(true);
  await pulse();await pulse();
  await f.change(result,"finish");
  await pulse(80000);
  assert.equal((await f.row("detail:compare:order")).observed.active,"brief");
  for(let i=0;i<12;i++)await pulse();
  const active=await f.row("detail:compare:order");
  assert.equal(active.observed.active,"sustained");
  assert.equal(active.observed.completed,0);
  assert.equal(active.inference.level,"weak");
  await f.change(result,"keep",{order:"difference"});
  assert.deepEqual(await f.suggestions("compare"),{order:"difference"});
  const newest=await f.run("compare",{choices:{order:"name"},explicit:["order"]});
  assert.deepEqual(await f.suggestions("compare"),{order:"difference"});
  assert.equal((await f.change(result,"keep",{view:"changes"})).recorded,false);
  assert.equal((await f.event(newest,"failed")).recorded,true);
  assert.deepEqual(await f.suggestions("compare"),{order:"difference"});
  assert.equal((await f.row("detail:compare:result")).observed.failures,1);
});

test("Only verified list masks become evidence. A manual mask still wins over every retained choice",async()=>{
  const f=setup();await f.enable();
  const rules=["trim","sort","number"],base=["trim","unique"];
  const list=await f.run("create",{baselineRules:base,rules,text:"l2\nl1\nl2"});
  const edited=(await f.status()).details.map(row=>row.dimension).sort();
  assert.deepEqual(edited,["number","sort","unique"]);
  await f.event(list,"keep");
  assert.deepEqual((await f.run("create")).result.rules,rules);
  assert.deepEqual((await f.run("create",{rules:["unique"]})).result.rules,["unique"]);
  assert.doesNotMatch(JSON.stringify(f.data.feedback.details),/l2|纸飞机|@|https?:|session|token/i);
  const last=await f.run("create");
  await f.event(last,"forget");
  assert.deepEqual((await f.status()).details,[]);
  assert.deepEqual((await f.run("create")).result.rules,base);
});

test("Closed categories, desk-owned identity and write failure prevent invented or partial evidence",async()=>{
  const f=setup();await f.enable();
  const book=await f.run("study",{choices:initial});
  for(const choices of [{width:"other"},{custom:"https://demo.example/"},{hints:"secret"},{order:"name"},[],null]){
    await assert.rejects(f.run("study",{choices}));
  }
  await assert.rejects(f.send({action:"detail",session:book.session,kind:"study",event:"active",duration:70000}));
  await assert.rejects(f.send({action:"detail",session:book.session,kind:"study",event:"keep",source:"model",choices:{width:"standard"}}));
  await assert.rejects(f.feedback({action:"detail",event:"keep",service:"study",session:book.session}));
  f.fail(true);
  assert.equal((await f.change(book,"change",{width:"wide"})).recorded,false);
  f.fail(false);
  assert.deepEqual((await f.status()).details,[]);
  assert.equal((await f.change(book,"change",{width:"wide"})).recorded,false);
});

test("Interrupt and layout feedback remain distinct across a confirmed workflow",async()=>{
  const f=setup();await f.enable();
  const preview={flows:[{day:1,at:"09:17",mode:"grid",level:0,steps:[{kind:"library"},{kind:"pad"}]}]};
  for(let i=0;i<2;i++){
    const token=randomUUID();
    f.center.record({op:"needApply"},{token,preview});
    f.center.record({op:"confirm",token},{applied:true});
    f.next();
  }
  const id="plan:study:home@fixture";
  f.center.record({op:"needFeedback",id,outcome:"failed",reason:"interrupt"},{enabled:true});
  const keys=(await f.status()).preferences.map(r=>r.key);
  assert.ok(keys.includes("sequence:study:home")&&keys.includes("layout:study:home"));
  assert.equal((await f.row("detail:workflow:interrupt")).observed.failures,1);
  f.center.record({op:"needFeedback",id,outcome:"failed",reason:"layout"},{enabled:true});
  const after=(await f.status()).preferences.map(r=>r.key);
  assert.ok(after.includes("sequence:study:home")&&!after.includes("layout:study:home"));
  assert.doesNotMatch(JSON.stringify(f.data.feedback),/09:17|@fixture/);
});

test("A matching interruption correction wins one of four slots, even without an earlier quiet preference",async()=>{
  for(const level of [0,2]){
    const f=setup();
    await f.enable({includePreferences:true});
    const flows=[{day:1,at:"09:17",mode:"grid",level,steps:[{kind:"library"},{kind:"pad"}]}];
    for(let i=0;i<2;i++){
      const token=randomUUID();
      f.center.record({op:"needApply"},{token,preview:{flows}});
      f.center.record({op:"confirm",token},{applied:true});
      f.next();
    }
    const ask=()=>f.center.recall("needs","帮我安排阅读资料和整理笔记");
    const before=ask();
    assert.equal(before.keys.length,4);
    assert.doesNotMatch(before.context,/打扰过多/);
    for(let i=0;i<2;i++){
      f.center.record({op:"needFeedback",id:"plan:study:home@fixture",outcome:"failed",reason:"interrupt"},{enabled:true});
      f.next();
    }
    const current=ask();
    assert.equal(current.keys.length,4);
    assert.equal(current.keys[0],"failed:study:home");
    assert.match(current.context,/阅读资料、做笔记时曾反馈打扰过多。减少主动打扰/);
    assert.doesNotMatch(current.context,/安排不合适|fixture/);
    assert.ok(f.data.examples.some(r=>r.preferenceKey==="failed:study:home"));
    await f.feedback({action:"forget",key:"detail:workflow:interrupt"});
    assert.deepEqual(ask(),before);
    assert.ok(!f.data.examples.some(r=>r.preferenceKey==="failed:study:home"));
  }
});

test("a saved export credits each unchanged field, never an adjustment during the save dialog",async()=>{
  const f=setup();await f.enable();
  const original={view:"all",order:"original"};
  const r=await f.run("compare",{choices:original});
  await f.change(r,"change",{order:"difference"});
  const captured={view:"all",order:"difference"};
  await f.change(r,"change",{view:"changes"});
  for(const snapshot of [{view:"all"},{...captured,file:"unexpected"},{...captured,view:"changes"},null]){
    await assert.rejects(f.event(r,"export",{method:"all",snapshot}));
  }
  await f.event(r,"export",{method:"all",snapshot:captured});
  assert.equal((await f.row("detail:compare:view")).observed.completed,0);
  assert.equal((await f.row("detail:compare:order")).observed.completed,1);
  const old=await f.run("compare",{choices:original});
  await f.change(old,"change",{view:"changes"});
  await f.event(old,"export",{method:"all"});
  assert.equal((await f.row("detail:compare:view")).observed.completed,0);
  const book=await f.run("study",{choices:initial});
  await f.change(book,"change",{width:"wide",hints:"hidden"});
  await f.event(book,"export",{method:"excerpt",snapshot:{width:"standard",hints:"hidden"}});
  assert.equal((await f.row("detail:study:width")).observed.completed,0);
  assert.equal((await f.row("detail:study:hints")).observed.completed,1);
});

test("forgetting a table view removes its older duplicate, without discarding sort or service totals",async()=>{
  const f=setup();await f.enable({includePreferences:true});
  const choice={view:"changes",order:"difference"};
  for(let day=0;day<3;day++){
    const run=await f.run("compare",{choices:choice,baselineChoices:{view:"all",order:"original"}});
    await f.event(run,"export",{method:"changes",snapshot:choice});
    f.next();
  }
  const item=async()=>(await f.feedback({action:"suggestions"})).items.find(r=>r.service==="compare");
  const expected=await item();
  assert.equal(expected.method,"changes");
  const samples=()=>f.data.examples.filter(r=>r.preferenceKey==="service:compare"||r.preferenceKey==="detail:compare:view");
  assert.equal(samples().length,2);
  await f.feedback({action:"forget",key:"detail:compare:view"});
  assert.equal((await item()).method,undefined);
  assert.equal((await item()).positive,expected.positive);
  assert.deepEqual(await f.suggestions("compare"),{order:"difference"});
  assert.doesNotMatch(JSON.stringify(samples()),/先列出差异项|仅显示变化与待核对项/);
  await f.feedback({action:"forget",key:"service:compare"});
  assert.equal(await item(),undefined);
  assert.ok(!f.data.examples.some(r=>r.preferenceKey?.startsWith("detail:compare:")));
});

test("forget one list bit, keep separate explicit choices and prevent inferred steps replacing an older kept mask",async()=>{
  const f=setup();await f.enable();
  const base=["trim","unique"],full=[...base,"number"];
  const run=await f.run("create",{rules:full,baselineRules:base});
  await f.event(run,"keep");
  await f.feedback({action:"forget",key:"detail:create:number"});
  const item=async()=>(await f.feedback({action:"suggestions"})).items.find(r=>r.service==="create");
  assert.equal((await item()).recipeV1,5);
  assert.deepEqual((await item()).defaults.rules,base);
  assert.deepEqual((await f.run("create")).result.rules,base);

  const old=setup();await old.enable({detailMemory:false});
  await old.event(await old.run("create",{rules:base}),"keep");
  await old.enable({includePreferences:true});
  for(let day=0;day<3;day++){
    const fresh=await old.run("create",{rules:full,baselineRules:base});
    await old.event(fresh,"export",{method:"list"});
    old.next();
  }
  assert.deepEqual((await old.run("create")).result.rules,base);
  assert.equal(old.center.recall("tools","整理清单")?.detail,undefined);
  assert.ok(!old.data.examples.some(r=>r.preferenceKey==="detail:create:number"));
});

test("a temporary pause hides use, a field undo restores the original usable preference",async()=>{
  const f=setup();await f.enable({includePreferences:true});
  const key="detail:study:width",get=()=>f.data.examples.find(r=>r.preferenceKey===key);
  for(let day=0;day<3;day++){
    const run=await f.run("study",{choices:{width:"wide"},baselineChoices:initial});
    await f.event(run,"export",{method:"excerpt",snapshot:{width:"wide",hints:"shown"}});
    f.next();
  }
  assert.ok(f.center.usable(get()));
  const book=await f.run("study",{choices:{width:"wide"}});
  await f.change(book,"change",{width:"narrow"});
  assert.equal(get(),undefined);
  await f.change(book,"undo",{width:"wide"});
  const restored=await f.row(key);
  assert.equal(restored.observed.undos,1);
  assert.equal(restored.observed.days,3);
  assert.equal(restored.inference.level,"stable");
  assert.ok(f.center.usable(get()));
  assert.match(f.center.recall("learning","阅读资料的宽度").detail.context,/宽栏/);
  for(const q of ["阅读资料别按习惯安排","阅读资料用窄栏","把阅读资料调到标准宽度"]){
    assert.equal(f.center.recall("learning",q).detail,undefined,q);
  }
  for(const pause of [v=>f.quiet(v),v=>{f.data.paused=v}]){
    pause(true);
    const state=await f.status();
    assert.equal(state.detailMemory,true);
    assert.deepEqual(state.details,[]);
    assert.equal(f.center.recall("learning","阅读资料的宽度"),null);
    assert.equal(f.center.usable(get()),false);
    await f.enable({detailMemory:state.detailMemory,includePreferences:false});
    pause(false);
    assert.equal((await f.row(key)).observed.days,3);
    await f.enable({includePreferences:true});
  }
});

test("undo restores earlier method and recipe evidence without rewarding the discarded edit",async()=>{
  const f=setup();await f.enable();
  const start={view:"all",order:"original"};
  for(let day=0;day<2;day++){
    const prior=await f.run("compare",{choices:start});
    await f.event(prior,"export",{method:"all",snapshot:start});
    f.next();
  }
  const latest=await f.run("compare",{choices:start});
  const item=async kind=>(await f.feedback({action:"suggestions"})).items.find(r=>r.service===kind);
  assert.equal((await item("compare")).method,"all");
  await f.change(latest,"change",{view:"changes",order:"name"});
  await f.event(latest,"export",{method:"changes",snapshot:{view:"changes",order:"name"}});
  assert.equal((await item("compare")).method,undefined);
  await f.change(latest,"undo",{view:"all"});
  assert.equal((await item("compare")).method,"all");
  assert.equal((await f.row("detail:compare:order")).observed.completed,1);
  const rules=["trim","sort"];
  const earlier=await f.run("create",{rules,baselineRules:["trim","unique"]});
  await f.event(earlier,"keep");
  const revised=await f.run("create",{rules:[...rules,"number"],baselineRules:rules});
  await f.event(revised,"keep");
  assert.equal((await item("create")).recipeV1,25);
  await f.change(revised,"undo");
  assert.equal((await item("create")).recipeV1,9);
  assert.deepEqual((await f.run("create")).result.rules,rules);
});

test("explicitly forgetting a reused list cannot be undone by a late task or field rollback",async()=>{
  for(const sameDay of [true,false]){
    const f=setup();await f.enable({includePreferences:true});
    const baselineRules=["trim","unique"],rules=[...baselineRules,"number"];
    const first=await f.run("create",{baselineRules,rules});
    assert.equal((await f.event(first,"keep")).recorded,true);
    if(!sameDay)f.next();
    const repeated=await f.run("create",sameDay?{baselineRules,rules}:{});
    assert.equal(repeated.route,"reuse");
    await f.event(repeated,"reuse",{method:"list"});
    assert.equal((await f.event(repeated,"unkeep")).recorded,true);
    assert.equal((await f.row("detail:create:number")).inference.level,"none");
    if(sameDay)await f.change(repeated,"undo");
    else await f.event(repeated,"undo");
    const item=(await f.feedback({action:"suggestions"})).items.find(r=>r.service==="create");
    assert.equal(item?.recipeV1,undefined);
    assert.equal(item?.defaults?.rules,undefined);
    assert.equal((await f.row("detail:create:number")).inference.level,"none");
    assert.equal(f.center.recall("tools","整理清单")?.detail,undefined);
    assert.ok(!f.data.examples.some(x=>x.preferenceKey==="detail:create:number"));
    assert.deepEqual((await f.run("create")).result.rules,baselineRules);
  }
});

test("a requested table view or order takes precedence in both recall channels",async()=>{
  const f=setup();await f.enable();
  const saved={order:"name",view:"changes"};
  for(let i=0;i<3;i++){
    const run=await f.run("compare",{baselineChoices:{order:"original",view:"all"},choices:saved});
    await f.event(run,"export",{method:saved.view,snapshot:saved});
    f.next();
  }
  const ask=q=>f.center.recall("companion",q);
  const prior=ask("帮我核对表格");
  assert.match(prior.context,/先列出差异项/);
  assert.match(prior.detail.context,/按项目名排列/);
  for(const q of ["核对表格时我习惯显示全部还是只看差异？","核对表格时我偏好的排序是什么？只回答原表顺序、按项目名排列、变化优先中的一项。"]){
    const recalled=ask(q);
    assert.ok(recalled.keys.includes("service:compare"),q);
    assert.ok(recalled.detail?.keys.length,q);
  }
  for(const q of ["核对表格，显示全部","核对表格采用原始顺序","对照两张表，请保持原表顺序",
    "核对表格只看变化项","对照两张表，按项目名称排序","核对表格，显示所有行"]){
    const next=ask(q);
    assert.equal(next.detail,undefined,q);
    assert.ok(!next.keys.includes("service:compare"),q);
    assert.doesNotMatch(next.context,/差异项|先看变化|按项目名/,q);
  }
  assert.deepEqual(ask("帮我核对表格"),prior,"an explicit override must not forget prior choices");
});
