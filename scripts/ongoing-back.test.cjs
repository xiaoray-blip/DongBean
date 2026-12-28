"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const {create}=require("../electron/feedbackCenter.cjs");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

const options={enabled:true,habits:true,memory:true,includePreferences:false};
const words="纸飞机沿直线飞行。纸飞机落下。\n三角形具有稳定的形状。";
const table={left:"项目,数值\n甲,9\n乙,2",right:"项目,数值\n乙,2\n甲,10"};
const job={text:"CHECKONLY  1\nCHECKONLY  1\nz",rules:["trim"]};

function fixture(data={examples:[],paused:false}){
  let at=new Date(2026,3,7,8).valueOf(),quiet=false,visible=true,level=4;
  const notices=[];
  let proof=0,lastTool=false,used=false;
  const file=(tool=false)=>{proof++;lastTool=tool;used=false};
  const center=create({data,persistence:true,now:()=>at,quiet:()=>quiet,
    context:()=>({learningAllowed:true,needsAllowed:true,level}),
    save(){},approve:async(_,args)=>notices.push(args.notice)});
  const feedback=req=>center.handle(req);
  const agent=createServiceAgent();
  const host={id:randomUUID,guard(){},blocked:()=>quiet||data.paused,sensitive:text=>/private-secret/.test(text),
    read:async()=>({}),foreground:()=>visible,feedback};
  host.afterDownload=()=>{
    const start=proof;
    return tool=>!!(proof>start&&!used&&lastTool===tool&&(used=true));
  };
  const send=req=>agent.handle(req,host);
  const run=(kind,args={})=>send({action:"execute",kind,assist:true,
    ...(kind==="compare"?table:kind==="study"?{text:words}:job),...args});
  const assist=(kind,event,args={})=>send({action:"assist",kind,event,...args});
  const atRun=(receipt,event,args={})=>assist(receipt.kind,event,{assistId:receipt.assistId,...args});
  const atOffer=(offer,event)=>atRun(offer,event,{offerId:offer.offer.id});
  const status=()=>feedback({action:"status"});
  return {host,data,file,agent,feedback,send,run,assist,atRun,atOffer,notices,status,
    configure:args=>feedback({action:"configure",...options,...args}),
    enable:()=>feedback({action:"configure",...options,assistMemory:true}),
    outcome:(r,event,args={})=>send({action:"outcome",kind:r.kind,session:r.session,event,...args}),
    quiet:x=>quiet=x,visible:x=>visible=x,level:x=>level=x,next:()=>at+=86400000};
}

test("The opt-in service uses verified task facts, never renderer-supplied authority",async()=>{
  const f=fixture();
  const legacy=await f.send({action:"execute",kind:"create",...job});
  assert.equal("assistId" in legacy,false);
  const task=await f.run("create");
  assert.ok(task.assistId);assert.equal(task.session,"");
  const ask=await f.atRun(task,"ask");
  assert.equal(ask.offer.action,"list");assert.ok(ask.offer.rules.includes("unique"));
  assert.equal(ask.offer.verified,true);assert.ok(ask.offer.checks>=4);
  assert.equal(ask.mode,"create");assert.equal(ask.goal,"experience");
  assert.equal(Object.keys(ask.assessment.dimensions).length,10);
  assert.deepEqual(Object.keys(ask.assessment.dimensions),Object.keys(ask.assessment.weights));
  assert.equal(JSON.stringify(ask).includes("CHECKONLY"),false);
  assert.equal((await f.atRun(task,"apply",{offerId:randomUUID()})).mode,"silent");
  for(const forged of [{verified:true},{source:"local"},{success:true},{accepted:1},{text:"CHECKONLY"}])
    await assert.rejects(f.atRun(task,"ask",forged));
  await assert.rejects(f.atRun(task,"blocked",{index:1}));
  const valid=await f.atOffer(ask,"prepare");
  ask.offer.rules.splice(0);
  const applied=await f.atOffer(ask,"apply");
  assert.deepEqual(applied.offer.rules,valid.offer.rules);
  assert.equal(applied.mode,"execute");
  assert.equal((await f.atOffer(ask,"apply")).mode,"silent");
  await f.atOffer(ask,"undo");
  const replacement=await f.run("create");
  assert.equal((await f.atRun(task,"ask")).mode,"silent");
  await f.atRun(replacement,"complete");
  assert.equal((await f.atRun(replacement,"inspect")).mode,"silent");
  assert.equal((await f.atRun(replacement,"ask")).offer.action,"list");
  assert.equal(f.data.feedback,undefined);
});

test("Study escalates only for a valid current exercise and fades after two attempts",async()=>{
  const f=fixture();
  const task=await f.run("study");
  assert.equal((await f.atRun(task,"blocked",{index:11})).mode,"silent");
  const hint=await f.atRun(task,"blocked",{index:0});
  assert.equal(hint.mode,"guide");assert.equal(hint.offer.action,"practice");
  const source=await f.atRun(task,"blocked",{index:0});
  assert.equal(source.offer.action,"excerpt");
  assert.equal(task.result.blocks[source.offer.index],task.result.cards[0].excerpt);
  assert.equal((await f.atOffer(hint,"apply")).mode,"silent");
  assert.equal((await f.atRun(task,"blocked",{index:0})).mode,"silent");
  await f.atRun(task,"leave");
  assert.equal((await f.atOffer(source,"apply")).mode,"silent");
});

test("Consecutive reading exercises share a document, not a completion or a hint",async()=>{
  const f=fixture();
  await f.enable();
  const task=await f.run("study");
  const open=await f.atRun(task,"ask");
  assert.equal(open.offer.action,"practice");
  await f.atOffer(open,"apply");
  assert.equal((await f.atRun(task,"answered",{index:0})).recorded,false);
  assert.deepEqual((await f.status()).assistance,[]);
  assert.equal((await f.atRun(task,"inspect")).mode,"silent");
  for(const event of ["ask","blocked","answered"]){
    assert.equal((await f.atRun(task,event,{index:0})).mode,"silent");
  }
  assert.equal((await f.atRun(task,"ask")).offer.index,1);
  const direct=await f.atRun(task,"ask",{index:1});
  assert.equal(direct.offer.action,"practice");
  assert.equal(direct.offer.index,1);
  const hint=await f.atRun(task,"blocked",{index:1});
  assert.equal(hint.offer.index,1);
  assert.equal((await f.atOffer(direct,"apply")).mode,"silent");
  const source=await f.atRun(task,"blocked",{index:1});
  assert.equal(source.offer.action,"excerpt");
  assert.equal(task.result.blocks[source.offer.index],task.result.cards[1].excerpt);
  await f.atOffer(source,"apply");
  assert.equal((await f.atRun(task,"answered",{index:0})).recorded,false);
  assert.equal((await f.atRun(task,"answered",{index:1})).recorded,true);
  assert.equal((await f.atRun(task,"answered",{index:1})).recorded,false);
  assert.equal((await f.status()).assistance[0].accepted,1);
  assert.equal((await f.atRun(task,"ask",{index:11})).mode,"silent");
  await assert.rejects(f.atRun(task,"ask",{index:12}));
});

test("Alternating exercises cannot replay a stale offer or replenish a hint budget",async()=>{
  const f=fixture();
  await f.enable();
  const task=await f.run("study");
  const a=await f.atRun(task,"blocked",{index:0});
  const b=await f.atRun(task,"blocked",{index:1});
  assert.equal((await f.atOffer(a,"apply")).mode,"silent");
  await f.atOffer(b,"apply");
  const again=await f.atRun(task,"blocked",{index:0});
  assert.equal(again.offer.action,"excerpt");
  assert.equal((await f.atRun(task,"blocked",{index:0})).mode,"silent");
  assert.equal((await f.atRun(task,"answered",{index:1})).recorded,false);
  assert.equal((await f.atRun(task,"answered",{index:0})).recorded,false);
  assert.equal((await f.atOffer(again,"apply")).mode,"silent");
  assert.deepEqual((await f.status()).assistance,[]);
});

test("Leaving a resource view keeps only the short retry window for that model identity",async()=>{
  for(const preempt of [false,true]){
    const f=fixture();
    let identity="first",started,release,calls=0;
    const entered=new Promise(resolve=>{started=resolve});
    const slow=new Promise(resolve=>{release=resolve});
    f.host.resources={checkpoint:()=>0,reset(){},collect:async()=>({index:["练习","手册","公开数据"].map((word,i)=>
      ({title:"合成样本"+word,url:"https://fixture.example/"+i,detail:"数据分析 图表实例"}))})};
    f.host.assess=async engine=>{
      assert.equal(engine,"recommendations");
      return {source:"local",identity,budget:3,current:async()=>true,ask:async()=>{
        calls++;started();if(identity==="first")await slow;
        return "{}";
      }};
    };
    const plan=()=>({action:"resources",key:randomUUID(),kind:"compare",text:"图表 合成筛选条件"});
    const request=plan();
    const timer=setTimeout(release,1500);
    const task=f.send(request);
    if(preempt){
      await entered;
      f.agent.leaveResources(request.key);
      await assert.rejects(task);
    }else{
      assert.equal((await task).allocation.mode,"tool");
      f.agent.leaveResources(request.key);
    }
    release();clearTimeout(timer);
    const next=plan();
    const cached=await f.send(next);
    assert.ok(cached.items.length>=3);
    assert.equal(cached.allocation.calls,0);
    assert.equal(calls,1);
    f.agent.leaveResources(next.key);
    identity="second";
    assert.equal((await f.send(plan())).allocation.calls,1);
    assert.equal(calls,2);
  }
});

test("Comparison locates a real unmatched row before differences and respects the intervention level",async()=>{
  const f=fixture();
  const task=await f.run("compare",{left:table.left+"\n丙,4"});
  f.level(0);
  assert.equal((await f.atRun(task,"inspect")).mode,"silent");
  f.level(2);
  assert.equal((await f.atRun(task,"inspect")).mode,"prepare");
  f.level(4);
  const check=await f.atRun(task,"inspect");
  assert.equal(check.offer.action,"review");
  assert.equal(check.mode,"collaborate");
  assert.equal(task.result.rows[check.offer.index].reason,"仅左表");
  assert.equal((await f.atRun(task,"inspect")).mode,"silent");
  const delta=await f.atRun(await f.run("compare"),"ask");
  assert.equal(delta.offer.action,"changes");
  assert.equal(delta.offer.index,0);
  f.visible(false);
  assert.equal((await f.atOffer(delta,"apply")).mode,"silent");
});

test("Media starts locally, and pause, erasure and isolation also cover explicit requests",async()=>{
  const f=fixture();
  await f.enable();
  for(const topic of ["first","clip","subtitle","resources"]){
    const offer=await f.assist("media","start",{topic});
    assert.equal(offer.offer.action,topic);
    assert.equal((await f.atOffer(offer,"apply")).offer.action,topic);
  }
  assert.equal((await f.assist("media","pause")).paused,true);
  const again=fixture(structuredClone(f.data));
  assert.equal((await again.assist("media","status")).paused,true);
  assert.equal((await again.assist("media","start",{topic:"subtitle"})).mode,"silent");
  await again.assist("media","resume");
  assert.equal((await again.assist("media","start",{topic:"subtitle"})).offer.action,"subtitle");
  await again.assist("media","forget");
  assert.deepEqual((await again.status()).assistance,[]);
  const before=await f.run("study");
  for(const flags of [{private:true},{quiet:true},{demo:true},{restored:true},{text:"private-secret"}])
    assert.equal("assistId" in await f.run("study",flags),false);
  assert.equal((await f.atRun(before,"ask")).mode,"silent");
  f.quiet(true);
  assert.equal((await f.assist("media","start")).mode,"silent");
});

test("Old grants do not store assistance, suppression is reversible and independent of task quality",async()=>{
  const f=fixture();
  assert.equal((await f.configure({})).assistMemory,false);
  const old=await f.atRun(await f.run("create"),"ask");
  assert.equal(old.persistent,false);
  await f.atOffer(old,"dismiss");
  assert.equal(f.data.feedback.assistance,undefined);
  f.agent.reset();
  await f.enable();
  assert.match(f.notices.at(-1),/持续帮助/);
  const offer=await f.atRun(await f.run("create"),"ask");
  assert.equal(offer.persistent,true);
  assert.equal((await f.atOffer(offer,"dismiss")).recorded,true);
  assert.equal((await f.status()).assistance[0].dismissed,1);
  const fresh=fixture(structuredClone(f.data));
  assert.equal((await fresh.atRun(await fresh.run("create"),"inspect")).mode,"silent");
  assert.equal((await f.atOffer(offer,"undo")).recorded,true);
  assert.deepEqual((await f.status()).assistance,[]);
  assert.equal((await f.atOffer(offer,"undo")).recorded,false);
  await fresh.configure({assistMemory:false});
  assert.equal(fresh.data.feedback.assistance,undefined);
  assert.equal(JSON.stringify(f.data).includes("CHECKONLY"),false);
});

test("A suggestion requires the matching next verified result and a separate completed outcome",async()=>{
  for(const scenario of ["previous","wrong rules","new receipt"]){
    const f=fixture();
    await f.enable();
    const run=await f.run("create");
    const suggestion=await f.atRun(run,"ask");
    await f.atOffer(suggestion,"apply");
    const result=scenario==="previous"?run:await f.run("create",{
      rules:scenario==="wrong rules"?["trim","number"]:suggestion.offer.rules,
      appliedOfferId:suggestion.offer.id});
    assert.deepEqual((await f.status()).assistance,[]);
    f.file();
    assert.equal((await f.outcome(result,"export",{method:"list"})).recorded,true);
    const accepted=(await f.status()).assistance;
    if(scenario==="new receipt"){
      assert.equal(accepted[0].accepted,1);
      assert.equal((await f.outcome(result,"undo")).recorded,true);
      assert.deepEqual((await f.status()).assistance,[]);
    }else assert.deepEqual(accepted,[]);
    assert.equal(JSON.stringify(f.data.feedback.assistance).includes(suggestion.offer.id),false);
    assert.equal(JSON.stringify(f.data.feedback.assistance).includes("CHECKONLY"),false);
  }
});

test("One deadline covers slow discovery and provider work, with no late retry or model credit",async()=>{
  const f=fixture();
  let asked=0,release;
  const pending=new Promise(resolve=>{release=resolve});
  f.host.assess=async()=>{
    await wait(200);
    return {source:"local",identity:"synthetic-a",budget:3,current:async()=>true,
      ask:async()=>{asked++;await pending;return "{}"}};
  };
  const started=performance.now();
  const timer=setTimeout(release,1600);
  const result=await f.run("compare");
  clearTimeout(timer);
  release();
  assert.ok(performance.now()-started<950);
  assert.equal(result.verified,true);
  assert.equal(result.allocation.mode,"tool");
  assert.equal(result.result.changed,1);
  await wait(30);
  assert.equal(asked,1);
  assert.equal(result.allocation.calls,1);
  const repeat=await f.run("compare");
  assert.equal(repeat.allocation.calls,0);
  assert.equal(asked,1);
  f.host.assess=async()=>({source:"local",identity:"other-version",budget:3,
    current:async()=>true,ask:async()=>{asked++;return "{}"}});
  assert.equal((await f.run("compare")).allocation.calls,1);
  assert.equal(asked,2);
  const reports=await f.send({action:"capabilities"});
  assert.equal(reports.reports.every(row=>row.allocation.steps.every(step=>step.passed===0)),true);
});

test("A declined provider grant never becomes a measured failure",async()=>{
  const f=fixture();
  let asked=0;
  f.host.assess=async()=>({source:"cloud",identity:"synthetic-b",budget:2,current:async()=>true,
    authorize:async()=>false,ask:async()=>{asked++;return "{}"}});
  const result=await f.run("study");
  assert.equal(result.verified,true);
  assert.equal(asked,0);
  assert.equal(result.allocation.calls,0);
  assert.deepEqual((await f.send({action:"capabilities"})).reports,[]);
});

test("Saving a verified tool is distinct from keeping rules or exporting text",async()=>{
  const f=fixture();
  await f.enable();
  const task=await f.run("create",{rules:["trim","compact","unique","number"]});
  const proposal=await f.atRun(task,"ask");
  assert.equal(proposal.offer.action,"save");
  await f.atOffer(proposal,"apply");
  const tool={method:"list",artifact:"tool"};
  await assert.rejects(f.outcome(task,"keep",tool));
  await f.outcome(task,"keep");
  assert.deepEqual((await f.status()).assistance,[]);
  f.file(false);
  await f.outcome(task,"export",{method:"list"});
  assert.deepEqual((await f.status()).assistance,[]);
  await f.outcome(task,"export",tool);
  assert.deepEqual((await f.status()).assistance,[]);
  const again=await f.atRun(task,"ask");
  await f.atOffer(again,"apply");
  f.file(true);
  await f.outcome(task,"export",tool);
  assert.equal((await f.status()).assistance[0].accepted,1);
  f.next();
  await f.outcome(task,"export",tool);
  assert.equal((await f.status()).assistance[0].accepted,1);
});

test("Assisted answers require the same generated card, and never count as independent mastery",async()=>{
  for(const index of [0,1]){
    const f=fixture();
    await f.enable();
    const task=await f.run("study");
    assert.ok(task.result.cards.length>=2);
    const suggestion=await f.atRun(task,"blocked",{index:0});
    await f.atOffer(suggestion,"apply");
    const answer=await f.atRun(task,"answered",{index});
    assert.equal(answer.recorded,index===0);
    assert.equal((await f.status()).assistance.length,index===0?1:0);
    assert.equal((await f.atRun(task,"answered",{index})).recorded,false);
    const memory=await f.feedback({action:"suggestions"});
    assert.equal(memory.items.some(item=>item.mastered),false);
  }
});

test("Media clip distress progresses from one hint to a bounded walkthrough",async()=>{
  const f=fixture();
  const first=await f.assist("media","blocked",{topic:"clip"});
  assert.equal(first.mode,"hint");
  assert.equal(first.offer.action,"clip");
  const second=await f.atRun(first,"blocked");
  assert.equal(second.mode,"guide");
  assert.notEqual(first.offer.detail,second.offer.detail);
  assert.equal((await f.atRun(first,"blocked")).mode,"silent");
  await f.atRun(first,"leave");
  assert.equal((await f.atOffer(second,"apply")).mode,"silent");
});

test("Native save proof is frame-bound, MIME-specific and consumable only once",()=>{
  const {EventEmitter}=require("node:events");
  const entry=require.resolve("electron"),saved=require.cache[entry];
  let policy;
  try{
    require.cache[entry]={id:entry,loaded:true,exports:{}};
    policy=require("../electron/homeSession.cjs");
  }finally{if(saved)require.cache[entry]=saved;else delete require.cache[entry]}
  const wc=Object.assign(new EventEmitter(),{session:new EventEmitter(),mainFrame:{send(){}},isDestroyed:()=>false});
  policy.bindLocalDownloads({webContents:wc});
  const download=(state="completed",mime="application/json",source=wc)=>{
    const item=Object.assign(new EventEmitter(),{getURL:()=>"blob:null/"+randomUUID(),getMimeType:()=>mime});
    wc.session.emit("will-download",{},item,source);
    item.emit("done",{},state);
  };
  download();
  const verify=policy.afterDownload(wc);
  assert.equal(verify(true),false);
  download("cancelled");
  download("failed");
  download("completed","application/json",{});
  assert.equal(verify(true),false);
  download("completed","text/plain");
  assert.equal(verify(true),false);
  download();
  assert.equal(verify(true),true);
  assert.equal(verify(true),false);
});

test("Unavailable feedback cannot masquerade as a successful change or bypass an existing pause",async()=>{
  const f=fixture();
  await f.enable();
  await f.assist("media","pause");
  const fresh=fixture(structuredClone(f.data));
  const access=fresh.host.feedback;
  fresh.host.feedback=async()=>{throw Error("pending synthetic confirmation")};
  for(const op of ["resume","forget","status","start"])
    assert.equal((await fresh.assist("media",op)).ok,false);
  assert.equal((await fresh.run("study")).verified,true);
  fresh.host.feedback=access;
  assert.equal((await fresh.assist("media","status")).paused,true);
  assert.equal((await fresh.assist("media","start")).mode,"silent");
});
