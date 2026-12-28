"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {createServiceAgent}=require("../release/engine/serviceAgent.cjs");

function fixture(){
  const agent=createServiceAgent();
  let blocked=false,active=true;
  const events=[];
  const host={guard(){},id:randomUUID,blocked:()=>blocked,foreground:()=>active,sensitive:s=>s.includes("CREDENTIALMARK"),
    read:async()=>({}),feedback:async req=>{
      events.push(req);
      return {enabled:false,items:[],platform:{level:4,persistent:false,paused:false,actions:{}},assistance:{level:4,persistent:false,paused:false,actions:{}}};
    }};
  const taskId=randomUUID();
  const send=(event,args={})=>agent.handle({action:"platform",event,taskId,...args},host);
  const design=async(goal,args={})=>{
    const response=await send("design",{goal,...args});
    assert.ok(response.design,response.clarify);
    return response.design;
  };
  const run=(d,inputs={},rows)=>send("run",{version:d.version,inputs,...(rows?{rows}:{})});
  return {agent,host,events,send,design,run,hide:()=>active=false,stop:()=>blocked=true};
}
const ops=d=>d.steps.map(s=>s.op);
const single=(d,value)=>({[d.fields[0].id]:value});
const labelRow=(d,values)=>Object.fromEntries(d.fields.map((field,i)=>[field.id,values[i]]));
const last=r=>Object.values(r.outputs).at(-1);

test("A free-form goal produces a composed dataflow with independent numeric projections",async()=>{
  const f=fixture();
  const d=await f.design("把多次测量的数据去重后，画出趋势，再给出均值、极差和总和。");
  assert.deepEqual(ops(d),["local.unique","local.chart","local.describe"]);
  assert.deepEqual(d.steps[1].from,[d.steps[0].id]);
  assert.deepEqual(d.steps[2].from,[d.steps[0].id]);
  const result=await f.run(d,single(d,"1\n4\n1\n10"));
  const revised=await f.send("revise",{goal:"去掉图表，保留数字汇总和去重",version:d.version});
  assert.deepEqual(ops(revised.design),["local.unique","local.describe"]);
  assert.ok(revised.design.views.every(view=>view.type!=="chart"));
  assert.match(last(result),/均值 5\n/);assert.match(last(result),/极差 9/);
  assert.equal(result.outputs[d.steps[1].id].split("\n").length,4);
  assert.equal(result.checks.length,3);assert.ok(result.checks.every(x=>x.verified));
  assert.equal(Object.keys(result.assessment.dimensions).length,10);
  assert.equal(JSON.stringify(f.events).includes("1\\n4"),false);
  assert.ok(f.events.some(x=>x.code==="flow"&&x.event==="complete"));
});

test("An unknown subject yields typed input fields, sortable records and composable sums",async()=>{
  const f=fixture();
  const d=await f.design("给我做一个天文夜观工作台，记录天体名称、观测地点、能见度和备注，能按能见度排序并导出表格。");
  assert.equal(d.repeat,true);
  assert.equal(d.views.filter(v=>v.type==="table").length,1);
  assert.equal(d.views[0].from,d.steps.at(-1).id);
  assert.deepEqual(d.fields.map(x=>x.label),["天体名称","观测地点","能见度","备注"]);
  assert.equal(d.fields[2].type,"number");
  const rows=[labelRow(d,["星甲","北","10","晴；无风"]),labelRow(d,["星乙","西","2","薄云"])];
  const result=await f.run(d,{},rows);
  assert.deepEqual(last(result).split("\n"),["天体名称\t观测地点\t能见度\t备注","星乙\t西\t2\t薄云","星甲\t北\t10\t晴；无风"]);
  const c=await f.design("帮我创建一个活动登记表，字段为队名、场次、到场人数，按队名分组求和。");
  const totals=await f.run(c,{},[labelRow(c,["甲","A","3"]),labelRow(c,["甲","B","5"]),labelRow(c,["乙","A","12"])]);
  assert.equal(last(totals),"队名\t到场人数合计\n甲\t8\n乙\t12");
  const date=await f.design("每笔登记展区、编号、完成日期、负责人，按完成日期倒序。");
  assert.deepEqual(ops(date),["local.record","local.orderDesc"]);
  const day=await f.run(date,{},[labelRow(date,["甲","3","2025-01-02","A"]),labelRow(date,["乙","2","2026-01-01","B"])]);
  assert.match(last(day),/负责人\n乙/);
  await assert.rejects(f.run(date,{},[labelRow(date,["甲","3","2025-02-31","A"])]));
});

test("Unknown fields, order, negation and CSV punctuation are preserved",async()=>{
  const f=fixture();
  const form=await f.design("我想给社区的交换书做个登记模块，需要书名、捐赠人、册数，统计一共收到多少册，来源相同的放在一起。");
  assert.deepEqual(form.fields.map(x=>x.label),["书名","捐赠人","册数"]);
  const d=await f.design("帮我搭一个把片段按行拆开、去掉首尾空格、转成大写、排序、去重，最后再编号的工具。");
  assert.deepEqual(ops(d),["local.split","local.trim","local.upper","local.sort","local.unique","local.number"]);
  assert.equal(last(await f.run(d,single(d,"z\n a \nZ"))),"1. A\n2. Z");
  const csv=await f.design("整理表格");
  assert.equal(last(await f.run(csv,single(csv,'类别,说明\n甲,"晴；无风"'))),"类别\t说明\n甲\t晴；无风");
  const no=await f.design("把这些数值绘成图，不要去重，也不要排序。");
  assert.deepEqual(ops(no),["local.chart"]);
  const pairs=await f.design("我需要给每个练习项目设置一个预计分钟数，合计时长，按预计用时从长到短排列。");
  assert.deepEqual(ops(pairs),["local.record","local.describe","local.orderDesc"]);
  const timed=await f.run(pairs,{},[labelRow(pairs,["A","3"]),labelRow(pairs,["B","15"])]);
  assert.match(last(timed),/预计分钟数\nB\t15/);
});

test("Independent operands and branch outputs cannot silently feed the wrong operation",async()=>{
  const f=fixture();
  const d=await f.design("先算两个日期间隔，再统计这段文字字数。");
  assert.deepEqual(ops(d),["local.interval","local.count"]);
  assert.equal(d.fields.length,3);
  const date=await f.run(d,labelRow(d,["2024-02-28","2024-03-01","春天"]));
  assert.equal(date.outputs[d.steps[0].id],"相隔天数 2");
  assert.match(last(date),/字符数 2/);
  const todo=await f.design("把我刚选中的内容变成待办清单，统计有多少条。");
  assert.deepEqual(ops(todo),["local.tasks","local.count"]);
  assert.match(last(await f.run(todo,single(todo,"- [ ] 调试\n- [ ] 验证"))),/非空行 2/);
  const p=await f.design("按来源统计出现次数，同时保留一份去重的原始清单。");
  assert.deepEqual(p.steps[1].from,[p.fields[0].id]);
});

test("Only bound local or approved tools run, and unsupported operations stay with the original host",async()=>{
  const f=fixture();
  const x=await f.send("design",{goal:"统计每段字数后用外部程序处理。"});
  assert.equal(x.handoff[0].op,"program");
  const d=x.design;
  assert.deepEqual(ops(d),["local.lengths"]);
  assert.equal(x.catalog.some(x=>x.op==="confirm"&&!x.available),true);
  assert.ok(x.catalog.length>100);
  const response=await f.run(d,single(d,"第一段\n二"));
  assert.equal(response.handoff[0].op,"program");
  for(const patch of [{op:"engine.confirm"},{op:"nativeOpen"},{op:"local.lengths",from:["s1"]},{params:{script:"not allowed"}}]){
    const forged=structuredClone(d);
    Object.assign(forged.steps[0],patch);
    await assert.rejects(f.send("revise",{version:d.version,design:forged}));
  }
  assert.equal((await f.send("probe",{goal:"我想给这次活动做一个协管员。"})).accepted,true);
  for(const goal of ["不需要建立工作台","请解释去重有什么影响","我想学视频剪辑"])
    assert.equal((await f.send("probe",{goal})).accepted,false);
  for(const goal of ["我想做一个记录员，下次活动要用。","不需要建立工作台，也不要保存，解释一下为什么去重会改变平均值？","打开 file:///synthetic"]){
    const q=await f.send("design",{goal});
    assert.ok(q.clarify);assert.equal(q.design,undefined);
  }
});

test("Independent revisions, interrupted edits, undo, save and reload never retain raw inputs",async()=>{
  const f=fixture();
  const d=await f.design("去重再排序");
  const old=structuredClone(d);
  d.fields[0].label="文字";
  const update=await f.send("revise",{version:d.version,design:d});
  assert.equal(update.design.version,d.version+1);
  await assert.rejects(f.run(old,single(old,"x")));
  const restore=await f.send("undo",{version:update.design.version});
  assert.equal(restore.design.fields[0].label,old.fields[0].label);
  const marker="ONLY_ON_THIS_RUN";
  await f.run(restore.design,single(restore.design,marker));
  const saved=await f.send("save",{version:restore.design.version});
  await f.send("leave");
  const listing=await f.send("list");
  assert.equal(listing.modules.length,1);
  assert.doesNotMatch(JSON.stringify(listing),/ONLY_ON_THIS_RUN/);
  const loaded=await f.send("load",{moduleId:saved.moduleId});
  assert.equal(last(await f.run(loaded.design,single(loaded.design,"b\na\nb"))),"a\nb");
  await f.send("forget",{moduleId:saved.moduleId});
  assert.equal((await f.send("list")).modules.length,0);
  assert.doesNotMatch(JSON.stringify(f.events),/ONLY_ON_THIS_RUN/);
});

test("Cancelling feedback settings invalidates old offers but leaves the current module editable",async()=>{
  const f=fixture();
  const first=await f.design("先去重，求均值");
  const input=single(first,"1\n1\n5");
  const edited=await f.send("revise",{version:first.version,goal:"增加趋势图"});
  await f.send("save",{version:edited.design.version});
  f.agent.resetFeedback();
  const done=await f.run(edited.design,input);
  assert.equal(done.verified,true);
  assert.match(Object.values(done.outputs).join("\n"),/均值 3/);
  const kept=await f.send("undo",{version:edited.design.version});
  assert.deepEqual(ops(kept.design),ops(first));
  assert.equal((await f.send("list")).modules.length,1);
  const upper=await f.design("转为大写");
  const pending=await f.run(upper,single(upper,"abc\nabc"));
  assert.ok(pending.suggestion);
  f.agent.resetFeedback();
  await assert.rejects(f.send("next",{version:upper.version,suggestionId:pending.suggestion.id}));
  f.agent.reset();
  assert.equal((await f.send("list")).modules.length,0);
  await assert.rejects(f.run(upper,single(upper,"xyz")));
});

test("Quiet disposal is scoped to its own task and preserves sibling and legacy receipts",async()=>{
  const f=fixture();
  const legacy=await f.agent.handle({action:"execute",kind:"create",text:"a\\na",rules:["trim"],assist:true},f.host);
  const ask={action:"assist",kind:"create",event:"ask",assistId:legacy.assistId};
  assert.ok((await f.agent.handle(ask,f.host)).offer);
  const a=await f.design("去重再排序");
  const saved=await f.send("save",{version:a.version});
  const updated=await f.send("revise",{version:a.version,goal:"再编号"});
  const b=randomUUID();
  await f.send("design",{taskId:b,goal:"统计数值"});
  await f.send("leave",{taskId:b,quiet:true});
  const restored=await f.send("undo",{version:updated.design.version});
  assert.equal(last(await f.run(restored.design,single(a,"b\na\nb"))),"a\nb");
  assert.equal((await f.send("list")).modules[0].id,saved.moduleId);
  const old=await f.agent.handle({action:"assist",kind:"create",event:"ask",assistId:legacy.assistId},f.host);
  assert.ok(old.offer);
});

test("Runtime registration is typed, lock-aware and removed before the next call",async()=>{
  const f=fixture();
  const cap={id:"host.use.synthetic",op:"use",label:"旋转序列",domain:"tools",available:true,
    input:"lines",output:"lines",permission:"sandbox",description:"只读合成样本"};
  let calls=0,listed=true,reads=0;
  f.host.platform={inventory:async()=>{reads++;return listed?[cap]:[]},run:async(id,[s])=>{
    calls++;assert.equal(id,cap.id);return s.split("\n").reverse().join("\n");
  }};
  const d=await f.design("请先去重，然后旋转序列，最后再编号");
  assert.deepEqual(ops(d),["local.unique","host.use.synthetic","local.number"]);
  assert.equal(last(await f.run(d,single(d,"a\nb\na"))),"1. b\n2. a");
  listed=false;
  await assert.rejects(f.run(d,single(d,"a\nb")));
  const before=reads;
  for(const flags of [{private:true},{quiet:true},{restored:true},{demo:true}])
    assert.equal((await f.send("catalog",flags)).ok,false);
  assert.equal(calls,1);assert.equal(reads,before);
});

test("Inspected output can suggest a verified secondary view, which can be dismissed or undone",async()=>{
  const f=fixture();
  const d=await f.design("把每行数据去重");
  const first=await f.run(d,single(d,"3\n2\n1\n1"));
  assert.ok(first.suggestion);
  const next=await f.send("next",{version:d.version,suggestionId:first.suggestion.id});
  assert.ok(next.design.steps.length>d.steps.length);
  const restored=await f.send("undo",{version:next.design.version});
  const again=await f.run(restored.design,single(d,"3\n2\n1\n1"));
  if(again.suggestion){
    await f.send("dismiss",{version:restored.design.version,suggestionId:again.suggestion.id});
    await assert.rejects(f.send("next",{version:restored.design.version,suggestionId:again.suggestion.id}));
  }
});

test("A completed measurement plan does not propose unrelated text processing or negated actions",async()=>{
  const f=fixture();
  const d=await f.design("把多次测量的数据去重后，画出趋势，再给出均值、极差和总和。");
  const result=await f.run(d,single(d,"13\n2\n5\n5"));
  assert.equal(result.suggestion,undefined);
  const respect=await f.design("绘制趋势图，不要去重、排序。");
  assert.deepEqual(ops(respect),["local.chart"]);
  const current=await f.design("先去重再排序");
  const follow=await f.send("revise",{version:current.version,goal:"去掉刚才的排序"});
  assert.deepEqual(ops(follow.design),["local.unique"]);
  const list=await f.send("revise",{version:follow.design.version,goal:"再改成列表"});
  assert.equal(list.design.views.at(-1).type,"list");
});

test("Runtime tools can be composed after matching real outcomes but cannot execute on inspection",async()=>{
  const f=fixture();
  const live={id:"host.use.reverse",op:"use",domain:"tools",label:"反转序列",
    permission:"sandbox",available:true,input:"lines",output:"lines",description:"合成操作"};
  let ran=0;
  f.host.platform={inventory:async()=>[live],run:async(_,values)=>{ran++;return values[0].split("\n").reverse().join("\n")}};
  const original=f.host.feedback;
  f.host.feedback=async req=>{
    const result=await original(req);
    if(req.code==="use"){
      result.platform.persistent=true;
      result.platform.actions.use={accepted:3,days:3,dismissed:0,failed:0};
    }
    return result;
  };
  const d=await f.design("逐行去重");
  const run=await f.run(d,single(d,"alpha\nbeta"));
  assert.equal(ran,0);
  assert.match(run.suggestion.label,/反转序列/);
  const next=await f.send("next",{version:d.version,suggestionId:run.suggestion.id});
  assert.equal(ran,0);
  assert.equal(f.events.filter(x=>x.code==="use"&&x.event==="complete").length,0);
  const result=await f.run(next.design,single(d,"alpha\nbeta"));
  assert.equal(last(result),"beta\nalpha");
  assert.equal(ran,1);
  const completion=f.events.find(x=>x.code==="use"&&x.event==="complete");
  assert.ok(completion.token);
  const back=await f.send("undo",{version:next.design.version});
  assert.deepEqual(ops(back.design),["local.unique"]);
  assert.ok(f.events.some(x=>x.event==="undo"&&x.token===completion.token));
  assert.equal((await f.run(back.design,single(d,"alpha\nbeta"))).suggestion,undefined);
});

test("A generated module does not take over the published list tool or a report of past activity",async()=>{
  const f=fixture();
  for(const goal of ["帮我做一个去重排序并且编号的清单工具","帮我做一个去重、排序并编号的清单工具",
    "帮我做一个去重的清单工具","帮我做一个清单降序排序工具","我昨天做了去重和排序",
    "帮我清理首尾空白、合并连续空格","请把前后空格去重","去除两端空格，然后去重并编号"])
    assert.equal((await f.send("probe",{goal})).accepted,false,goal);
  for(const goal of ["帮我搭个工作模块，把多行内容换成大写。","清单去重，再画出趋势图",
    "帮我清理首尾空白、合并连续空格，再大写","给清单去重、绘图、平均值","建一个工作模块，去重"])
    assert.equal((await f.send("probe",{goal})).accepted,true,goal);
  const combined=await f.design("帮我清理首尾空白、合并连续空格，再大写");
  assert.deepEqual(ops(combined),["local.trim","local.compact","local.upper"]);
  assert.equal(last(await f.run(combined,single(combined," a   b  "))),"A B");
  const d=await f.design("帮我搭个工作模块，把多行内容换成大写。");
  assert.deepEqual(ops(d),["local.upper"]);
  assert.equal(last(await f.run(d,single(d,"abc\nZ"))),"ABC\nZ");
});

test("Rejected numeric and search material cannot become text for a later operation",async()=>{
  for(const [goal,bad,valid,first] of [
    ["四则运算，再统计字数",[["1/0"],["2+"]],["(3+4)*2"],"local.math"],
    ["原文检索，再统计字数",[["黄河向东流","田野"]],["黄河向东流","黄河"],"local.find"],
    ["求均值",[["地区,描述\n东,晴\n南,雨"]],["地区,高度\n东,8\n南,5"],"local.describe"]
  ]){
    const f=fixture(),d=await f.design(goal);
    assert.equal(ops(d)[0],first);
    if(first!=="local.describe")assert.deepEqual(d.steps[1].from,[d.steps[0].id]);
    for(const sample of bad){
      const rejected=await f.run(d,labelRow(d,sample));
      assert.equal(rejected.ok,false);
      assert.equal(rejected.outputs,undefined);
      assert.equal(f.events.some(event=>event.event==="complete"),false);
    }
    assert.equal((await f.run(d,labelRow(d,valid))).verified,true);
  }
});

test("Invalid data gets progressive guidance, not a success or a fabricated tool",async()=>{
  const f=fixture();
  const d=await f.design("计算均值和极差");
  for(const mode of ["hint","guide"]){
    const rejected=await f.run(d,single(d,"无数字"));
    assert.equal(rejected.ok,false);
    assert.equal(rejected.mode,mode);
    assert.equal(rejected.outputs,undefined);
  }
  assert.equal(f.events.some(x=>x.event==="complete"),false);
  assert.equal((await f.run(d,single(d,"3\n8"))).verified,true);
});

test("A model suggests only a checked declaration, never an operation or a grant",async()=>{
  const f=fixture();
  let calls=0;
  const good=await f.design("逐行去重");
  f.host.platform={propose:async(_goal,catalog)=>{
    calls++;assert.ok(catalog.every(x=>x.permission==="local"));
    const draft=structuredClone(good);draft.title="合成建议";
    if(calls>1)draft.steps[0].op="engine.confirm";
    return draft;
  }};
  assert.equal((await f.send("probe",{goal:"合并文本后去重"})).accepted,true);
  assert.equal(calls,0);
  const chosen=await f.design("逐行去重",{allowLocalModel:true});
  assert.equal(chosen.title,"合成建议");
  const checked=await f.design("逐行去重",{allowLocalModel:true});
  assert.notEqual(checked.title,"合成建议");
  assert.deepEqual(ops(checked),["local.unique"]);
});
