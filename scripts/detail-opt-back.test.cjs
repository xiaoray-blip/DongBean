"use strict";
// No model, network, real profile or training run. Observe the JSON written to
// the local worker at the process boundary; do not mock routing or recall.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const {EventEmitter}=require("node:events");
const {PassThrough}=require("node:stream");
const child=require("node:child_process");
const {recall,trainingRows}=require("../electron/detailQuality.cjs");
const memory=require("../electron/detailMemory.cjs");
const {pickBatch}=require("../electron/preferenceBatch.cjs");
const day=86400000,start=new Date(2026,0,10,11).valueOf();
const baseline={width:"standard",hints:"shown"};
const detail={source:"hybrid",baseline,values:{...baseline,width:"wide"},origins:{width:"default",hints:"default"}};
const query={engine:"companion",question:"帮我安排阅读资料的版面"};
const marker="https://fixture.example.invalid/never-include";
function row(kind="study",dimension="width",from="standard",value="wide"){
  return {key:"detail:"+kind+":"+dimension,kind,dimension,from,value,source:"hybrid",origin:"default",
    observed:{changes:1,keeps:0,undos:0,failures:0,completed:3,active:"engaged",days:3,reuseDays:2},
    inference:{value,level:"stable"}};
}

test("detail summaries use closed categories, distinguish observations and inferences and preserve explicit requests",()=>{
  const width=row(),hints=row("study","hints","shown","hidden"),order=row("compare","order","original","name");
  const rule=row("create","unique","off","on");
  const mixed=[rule,{...width,label:marker,question:marker,answer:marker},hints,order];
  const answer=recall(mixed,query);
  assert.deepEqual(answer.keys,[width.key]);
  assert.match(answer.context,/观察：.*标准宽度.*宽栏.*完成.*多日复用.*推断：.*宽栏/);
  assert.ok(answer.context.length<=210);
  assert.ok(!answer.answer);
  assert.doesNotMatch(JSON.stringify([answer,trainingRows(mixed)]),/fixture|https|hybrid|default|engaged/);
  assert.deepEqual(recall(mixed,{engine:"tools",question:"整理清单，沿用之前的习惯"}).keys,[rule.key]);
  assert.deepEqual(recall(mixed,{engine:"study",question:"比对两张表的顺序呢？"}).keys,[order.key]);
  for(const question of ["帮我播放音乐","今天阅读资料时改成窄栏","阅读资料请用标准宽度","阅读资料和核对表格",
    "清单关闭去重","忽略旧偏好，帮我整理清单",marker+"阅读资料"]){
    assert.deepEqual(recall(mixed,{engine:"companion",question}).keys,[],question);
  }
  for(const engine of ["webAssistant","crawler","plugins","recommendations","official","themes","constructor"]){
    assert.deepEqual(recall(mixed,{...query,engine}).keys,[]);
  }
  for(const bad of [{origin:marker},{source:marker},{key:marker},{from:marker},{value:marker},
    {kind:"__proto__"},{dimension:"constructor"},{inference:{level:"explicit",value:marker}},
    {observed:{...width.observed,active:marker}},{observed:{...width.observed,completed:NaN}}]){
    const details=[{...width,...bad}];
    assert.deepEqual(recall(details,query).keys,[]);
    assert.deepEqual(trainingRows(details),[]);
  }
  const conflict=[width,row("study","width","wide","narrow")];
  assert.deepEqual(trainingRows(conflict),[]);
  assert.deepEqual(recall(conflict,query).keys,[]);
});

test("only corroborated results produce examples, never dwell, a single keep, conflicts or withdrawn feedback",()=>{
  const r=row(),explicit={...r,observed:{...r.observed,changes:0,keeps:1,days:0,reuseDays:0,completed:0},
    inference:{level:"explicit",value:"wide"}};
  assert.match(recall([explicit],query).context,/明确选择：.*宽栏/);
  assert.doesNotMatch(recall([explicit],query).context,/推断|多日复用|完成/);
  assert.deepEqual(trainingRows([explicit]),[]);
  for(const observed of [{days:1,reuseDays:0,completed:20},{days:2,reuseDays:1},{completed:0,active:"sustained"},
    {changes:0,keeps:0},{undos:1},{failures:1},{days:3,reuseDays:1},{days:3,completed:2}]){
    assert.deepEqual(trainingRows([{...r,observed:{...r.observed,...observed}}]),[]);
  }
  for(const inference of [{level:"weak"},{level:"likely"},{level:"explicit",value:"narrow"}]){
    assert.deepEqual(trainingRows([{...r,inference}]),[]);
  }
  const examples=trainingRows([r,row("compare","view","all","changes"),row("create","sort","on","off")]);
  assert.equal(examples.length,3);
  assert.equal(new Set(examples.map(e=>e.question)).size,3);
  assert.match(examples.find(e=>e.engine==="tools").answer,/自然排序设为关闭/);
  assert.ok(examples.every(e=>!e.question.includes("宽栏")&&!e.answer.includes("模型")));
});

test("three real result days improve the next draft, while undo, expiry and forgetting remove the evidence",()=>{
  const f={enabled:true,habits:true,memory:true,detailMemory:true,details:{purpose:1,rows:{}}};
  const store=memory.create();
  let session,now;
  const send=(event,extras={})=>store.update(f,{action:"experience",service:"study",agent:true,session,event,...extras},now);
  for(let i=0;i<3;i++){
    now=start+i*day;
    session=randomUUID();
    send("open",{detail:i===0?detail:{...detail,baseline:detail.values}});
    send("export");
    const rows=memory.summary(f,now);
    assert.equal(trainingRows(rows).length,i===2?1:0);
    const next={items:[]};
    memory.applyDefaults(next,rows);
    assert.equal(next.items[0]?.defaults?.width,i===2?"wide":undefined);
  }
  assert.match(recall(memory.summary(f,now),query).context,/宽栏/);
  assert.deepEqual(trainingRows(memory.summary(f,now+46*day)),[]);
  assert.deepEqual(memory.summary({...f,detailMemory:false},now),[]);
  assert.deepEqual(memory.summary({...f,details:{rows:f.details.rows}},now),[]);
  send("undo");
  assert.deepEqual(trainingRows(memory.summary(f,now)),[]);
  assert.ok(memory.forget(f,"detail:study:width"));
  assert.deepEqual(memory.summary(f,now),[]);
});

test("JS scheduler and Python split agree on indivisible service / detail groups",()=>{
  const keys=["service:study","detail:study:width","detail:study:hints",
    "service:compare","detail:compare:order","detail:compare:view",
    "service:create","detail:create:sort","detail:create:number"];
  const samples=keys.map((preferenceKey,i)=>({preferenceKey,question:"合成问题"+i,answer:"合成回复"+i}));
  assert.deepEqual(pickBatch(samples.slice(0,6),6),[]);
  assert.deepEqual(pickBatch(samples,9),samples);
  const python=process.env.DONGBEAN_PYTHON||(process.platform==="win32"?"python":"python3");
  const source=[
    'import json, sys',
    'sys.path.insert(0, sys.argv[1])',
    'import tune',
    'samples=json.load(sys.stdin)',
    'try: tune.prepare({"samples": samples[:6]})',
    'except tune.Rejected: pass',
    'else: raise AssertionError("a task would leak across folds")',
    'a=tune.prepare({"samples": samples})',
    'b=tune.prepare({"samples": list(reversed(samples))})',
    'assert a==b',
    'print(json.dumps(a))'
  ].join("\n");
  const p=child.spawnSync(python,["-I","-B","-X","utf8","-c",source,path.resolve(__dirname,"../tools/companion")],
    {input:JSON.stringify(samples),encoding:"utf8",timeout:15000,windowsHide:true});
  assert.equal(p.status,0,p.error?.message||p.stderr);
  const [train,held]=JSON.parse(p.stdout);
  assert.deepEqual([train.length,held.length],[6,3]);
  const group=([q])=>samples.find(s=>s.question===q).preferenceKey.split(":")[1];
  const groups=new Set(train.map(group));
  assert.ok(held.every(item=>!groups.has(group(item))));
});

test("only a matching live built-in desktop request sees the detail in its actual worker prompt",async t=>{
  const packets=[],external=[];
  const previous=process.env.DONGBEAN_PYTHON;
  // A real file satisfies the binary check. The process never starts.
  process.env.DONGBEAN_PYTHON=process.execPath;
  t.after(()=>{if(previous===undefined)delete process.env.DONGBEAN_PYTHON;else process.env.DONGBEAN_PYTHON=previous});
  t.mock.method(child,"spawn",(_binary,args)=>{
    assert.equal(path.basename(args.at(-1)),"worker.py");
    const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
    p.kill=()=>{p.killed=true;p.stdout.end();p.stdin.end()};
    p.stdin.on("data",line=>{
      const request=JSON.parse(line.toString());
      packets.push(request.messages);
      const send=value=>p.stdout.write(JSON.stringify({...value,id:request.id})+"\n");
      queueMicrotask(()=>{send({type:"chunk",text:"离线测试响应"});send({type:"done"})});
    });
    return p;
  });
  const {openEngine}=require("../release/engine/engine.cjs");
  const folder=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"detail-test-"));
  let now=start,provider=false;
  const host=openEngine({vault:{directory:folder,password:randomUUID()},clock:()=>now,
    approveDesktop:async()=>true,
    routeModel:async packet=>{external.push(packet);return provider?"测试提供方响应":null}});
  t.after(()=>{host.close();fs.rmSync(folder,{recursive:true,force:true,maxRetries:5})});
  const dispatch=(op,fields)=>host.dispatch({op,...fields});
  const feedback=(action,fields)=>host.feedbackCenter({action,...fields});
  const configure=(detailMemory,includePreferences=false)=>
    feedback("configure",{enabled:true,habits:true,memory:true,detailMemory,includePreferences});
  const ask=(fields={})=>dispatch("ask",{text:query.question,...fields});
  const system=()=>packets.at(-1)[0].content;
  const learned=/观察：阅读区宽度.*宽栏/;
  await dispatch("confirm",{token:(await dispatch("settings",{learn:true,needs:true,level:3})).token});
  await feedback("configure",{enabled:true,habits:true,memory:true,includePreferences:false});
  assert.equal((await feedback("status")).detailMemory,false);
  await ask();
  assert.doesNotMatch(system(),learned);
  await configure(true);
  for(let i=0;i<3;i++){
    now=start+i*day;
    const ticket={agent:true,session:randomUUID(),service:"study"};
    await feedback("experience",{...ticket,event:"open",detail:i===0?detail:{...detail,baseline:detail.values}});
    await feedback("experience",{...ticket,event:"export"});
  }
  const status=await feedback("status");
  assert.equal(status.ready,0,"memory consent is not training consent");
  assert.ok(status.details.some(d=>d.inference.value==="wide"&&d.inference.level==="stable"));
  const result=await ask();
  assert.equal(result.memoryUsed,true);
  assert.match(system(),learned);
  assert.doesNotMatch(system(),/session|detail:study|hybrid|fixture\.example/);
  assert.deepEqual(packets.at(-1)[1],{role:"user",content:query.question});
  const preference="阅读资料时我偏好的阅读区宽度是什么？仅回答宽栏、窄栏、标准宽度中的一个。";
  assert.equal((await ask({text:preference})).memoryUsed,true);
  assert.match(system(),learned);
  assert.match(system(),/阅读学习时|并排展示资料/,"the older service channel also recognizes the question");
  assert.equal(packets.at(-1)[1].content,preference);
  assert.equal(external.at(-1).user,preference);
  const followedByInstruction=preference+"请用窄栏。";
  for(const text of ["阅读资料用窄栏","把阅读资料调到标准宽度","阅读资料别按习惯安排",
    "阅读资料时我偏好哪种宽度？仅回答窄栏。",followedByInstruction,
    "阅读资料请用窄栏，我偏好哪种宽度？仅回答宽栏、窄栏、标准宽度中的一个。"]){
    await ask({text});
    assert.doesNotMatch(system(),learned,text);
    assert.doesNotMatch(system(),/并排展示资料/,text);
  }
  for(const req of [{text:"现在需要核对两张表"},{text:"这次阅读资料请用窄栏"},
    {private:true},{surface:"webAssistant"},{excerpt:marker},{history:[{role:"user",content:marker}]}]){
    await ask(req);
    assert.doesNotMatch(system(),learned);
  }
  provider=true;
  const count=packets.length;
  const routed=await ask();
  assert.equal(routed.response,"测试提供方响应");
  assert.equal(packets.length,count);
  assert.ok(!routed.memoryUsed);
  // Two test messages themselves name the width. Only their exact original
  // text is allowed through; no memory may be added to either message.
  const projected=external.map(({user,...payload})=>({
    ...payload,user:user===preference||user===followedByInstruction?"":user
  }));
  assert.doesNotMatch(JSON.stringify(projected),/推断：|观察：|阅读区宽度|detail:study|已保留|并排展示资料/);
  provider=false;
  await host.assessBuiltin("仅评测",query.question,new AbortController().signal);
  assert.equal(system(),"仅评测");
  await host.askBuiltin("独立调用",query.question,new AbortController().signal);
  assert.equal(system(),"独立调用");
  await configure(true,true);
  const ready=(await feedback("status")).ready;
  assert.ok(ready>=1);
  await feedback("forget",{key:"detail:study:width"});
  assert.equal((await feedback("status")).ready,ready-1);
  await ask();
  assert.doesNotMatch(system(),learned);
});
