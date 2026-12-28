"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const source=buildSync({stdin:{resolveDir:resolve(__dirname,"../src/lib/service/platform"),contents:[
  'export {PlatformService} from "./platform";',
  'export {selectDesign} from "./selection";',
  'export {plan} from "./planner";',
  'export {registry} from "./registry";'
].join("\n")},bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const load=new Function("module","require","performance",source);
function setup(t){
  const clock={at:0,now(){return this.at}},m={exports:{}};
  load(m,require,clock);
  const {PlatformService,plan,registry,selectDesign}=m.exports;
  const service=new PlatformService(),taskId=randomUUID(),activity=[];
  t.after(()=>service.reset());
  const host={sensitive:()=>false,guard(){},foreground:()=>true,blocked:()=>false,read:async()=>({}),
    id:randomUUID,platform:{},feedback:async row=>{activity.push(row);return {enabled:false,items:[]}}};
  const send=(event,args={})=>service.handle({action:"platform",taskId,event,...args},host,{guard(){},restricted:()=>false});
  const design=(goal,args)=>send("design",{goal,...args});
  const run=(d,value)=>send("run",{version:d.version,...(Array.isArray(value)?
    {rows:value.map(row=>Object.fromEntries(d.fields.map((f,i)=>[f.id,row[i]])))}:
    {inputs:{[d.fields[0].id]:value}})});
  const controller=new AbortController(),signal=controller.signal;
  const catalog=async()=>new Map((await registry(host,{signal})).map(a=>[a.capability.id,a]));
  const choose=(base,prior,catalog,goal,options)=>selectDesign(base,prior,catalog,
    {explicit:false,start:0,load:0,signal,goal,...options});
  return {clock,host,send,design,run,plan,catalog,choose,controller,activity};
}
const group="字段为类别、金额，按类别汇总金额后再按金额降序";
const chain="质量优先，按行拆开、去掉首尾空格、转成大写、按自然顺序排列、去重，最后再编号";
const last=reply=>Object.values(reply.outputs).at(-1);

test("D9→D11 有合格基线时按等待代价停止可选提案，用户明确要求对照则保留",async t=>{
  const f=setup(t),catalog=await f.catalog();
  const goal="按行拆分，再去重";
  const base=f.plan(goal,catalog).design;
  let calls=0;
  const inspect=async (load,ask=goal)=>f.choose(base,undefined,catalog,ask,{load,propose:async()=>{
    calls++;
    return base.steps.map(s=>s.op);
  }});
  const pressure=await inspect(0.9);
  assert.equal(calls,0);
  assert.equal(pressure.selection.reason,"cost");
  assert.ok(pressure.selection.wait.cost>=pressure.selection.wait.gain);
  assert.equal(pressure.selection.source,"rules");
  assert.deepEqual(pressure.design,base);
  const quiet=await inspect(0);
  assert.equal(calls,1);
  assert.equal(quiet.selection.reason,"agreed");
  assert.ok(quiet.selection.wait.cost<quiet.selection.wait.gain);
  const requested=await inspect(.9,"请本机模型"+goal);
  assert.equal(calls,2);
  assert.equal(requested.selection.reason,"agreed");
  f.clock.at=quiet.selection.firstMs-47;
  const late=await inspect(0);
  assert.equal(calls,2);
  assert.equal(late.selection.reason,"cost");
  assert.equal(late.selection.withinFirst,true);
  assert.doesNotMatch(JSON.stringify(late.selection.wait),/拆分|去重|local|steps|goal/);
});

test("D6 深度决策在交付前推演完整纯操作链，推演不读取材料也不产生运行回执",async t=>{
  const f=setup(t);
  const reply=await f.design(chain,{source:"PRIVATE_FIXTURE"});
  assert.deepEqual(reply.design.steps.map(s=>s.op),["local.split","local.trim","local.upper","local.sort","local.unique","local.number"]);
  assert.equal(reply.selection.depth,"deep");
  const ev=reply.selection.evidence.rules;
  assert.deepEqual(ev.trial,{state:"checked",attempts:2,passed:2,checkedSteps:12,changed:0});
  assert.ok(ev.firstWork<ev.finishWork&&ev.reusable===6);
  assert.equal(reply.verified,undefined);assert.equal(reply.cycle,undefined);
  assert.equal(reply.outputs,undefined);
  assert.ok(f.activity.every(r=>r.event==="read"));
  assert.doesNotMatch(JSON.stringify(reply.selection),/local\.|PRIVATE|按行|列名|编号|field/);
  assert.equal(last(await f.run(reply.design," b10 \nb2\n B10 ")),"1. B2\n2. B10");
});

test("I5、D10、D16、D15、I7 只补足唯一可证的列绑定，随后正式运行并验证真实输出",async t=>{
  const f=setup(t);
  for(const [goal,name,values,expected] of [
    [group,"金额合计",[["甲","6"],["甲","2"],["乙","13"]],"类别\t金额合计\n乙\t13\n甲\t8"],
    ["字段为组别、个数，按组别统计次数，再按组别排序","类别",[["B","2"],["A","7"],["A","6"]],"类别\t次数\nA\t2\nB\t1"],
    ["字段为标签、温度（°C），按温度排序","温度(°C)",[["A","20"],["B","5"]],"标签\t温度(°C)\nB\t5\nA\t20"],
    ["规范表格，按分区合计费用，按费用从高到低","费用合计","分区,费用\nA,17\nB,8\nB,11","分区\t费用合计\nB\t19\nA\t17"]
  ]){
    const reply=await f.design(goal);
    assert.ok(reply.design,reply.clarify);
    assert.equal(reply.selection.gap,"column");
    assert.equal(reply.selection.repaired,true);
    const ev=reply.selection.evidence.rules.trial;
    assert.equal(ev.state,"checked");assert.equal(ev.changed,1);
    assert.equal(ev.checkedSteps,2*reply.design.steps.length);
    assert.equal(reply.design.steps.at(-1).columns[0],name);
    assert.equal(reply.outputs,undefined);
    assert.equal(last(await f.run(reply.design,values)),expected);
  }
});

test("D10/D19 多个数值、明确指定其他列、字段别名冲突或上游已移除的列都不能猜测",async t=>{
  const f=setup(t),ok=await f.design("按行拆分");
  let calls=0;
  f.host.platform.propose=async()=>{calls++;return ok.design};
  for(const [goal,gap] of [
    ["字段为城市、收入、支出，按城市合计","ambiguous"],
    ["字段为类别、金额，按类别汇总利润","column"],
    ["字段为类别、金额（元）、金额（kg），按金额升序","column"],
    ["字段为城市、收入、支出，按城市汇总收入，按支出排序","column"]
  ]){
    const reply=await f.design(goal,{allowLocalModel:true});
    assert.equal(reply.design,undefined);
    assert.equal(reply.selection.gap,gap);
    assert.equal(reply.selection.source,"clarify");
    assert.equal(reply.selection.eligible,0);
    assert.match(reply.clarify,/列名/);
    assert.equal(reply.verified,undefined);
  }
  assert.equal(calls,0);
  assert.equal(last(await f.run(ok.design,"a\nb")),"a\nb");
});

test("D15 只改自然语言修订新增的步骤，确认过的声明、原版本和撤销不被覆盖",async t=>{
  const f=setup(t);
  const prior=(await f.design("字段为类别、金额，按类别汇总金额")).design;
  const revised=await f.send("revise",{version:prior.version,goal:"再按金额降序"});
  assert.equal(revised.selection.repaired,true);
  assert.equal(revised.selection.evidence.rules.retained,prior.steps.length);
  assert.deepEqual(revised.design.steps.slice(0,prior.steps.length),prior.steps);
  const manual=structuredClone(revised.design);
  manual.steps.at(-1).columns=["金额"];
  const kept=await f.send("revise",{version:revised.design.version,design:manual});
  assert.equal(kept.selection.source,"declared");
  assert.deepEqual(kept.design.steps,manual.steps);
  assert.equal(kept.selection.evidence,undefined);
  const back=await f.send("undo",{version:kept.design.version});
  assert.deepEqual(back.design.steps,revised.design.steps);
  assert.equal(last(await f.run(back.design,[["A","1"],["B","3"]])),"类别\t金额合计\nB\t3\nA\t1");
  const initial=await f.send("undo",{version:back.design.version});
  const literal=await f.send("revise",{version:initial.design.version,goal:"再按金额合计降序"});
  assert.equal(literal.selection.repaired,undefined);
  assert.deepEqual(literal.design.steps,revised.design.steps);
});

test("D6 样例不能证明开放输入不合格，真实材料符合时仍可运行",async t=>{
  const f=setup(t);
  const result=await f.design("质量优先，提取物料列，再汇总数值");
  const probe=result.selection.evidence.rules.trial;
  assert.equal(probe.state,"inconclusive");
  assert.equal(probe.passed,1);
  assert.equal(result.selection.eligible,1);
  const done=await f.run(result.design,"物料,组别\n12,A\n3,B");
  assert.match(last(done),/均值 7\.5/);
});

test("DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续",async t=>{
  const f=setup(t),catalog=await f.catalog();
  const base=f.plan("按行拆分，再去重",catalog).design;
  const extra=structuredClone(base);
  extra.steps.push({id:"x",label:"额外项",op:"local.upper",from:[base.steps[1].id]});
  extra.views.push({id:"vv",label:"额外项",type:"list",from:"x"});
  const decision=await f.choose(base,base,catalog,"质量优先，一步步教我",{load:0.8,propose:async()=>extra});
  const {rules}=decision.selection.evidence;
  // An extended operation must not be trialled or scored against the
  // shorter request. Check its actual cost on a separately requested turn.
  assert.equal(decision.selection.eligible,1);
  assert.equal(decision.selection.reason,"contract");
  assert.equal(decision.selection.evidence.model,undefined);
  const requested=await f.choose(extra,base,catalog,"质量优先，一步步教我",
    {load:0.8,propose:async()=>structuredClone(extra)});
  assert.equal(requested.selection.eligible,2);
  const {model}=requested.selection.evidence;
  assert.deepEqual(Object.keys(rules.values),["quality","time","preference","effort","cost","continuity"]);
  assert.equal(rules.trial.state,"checked");assert.equal(model.trial.state,"checked");
  assert.equal(rules.retained,2);assert.equal(model.retained,2);
  assert.equal(rules.firstWork,model.firstWork);assert.ok(rules.finishWork<model.finishWork);
  assert.ok(model.values.preference>rules.values.preference);
  assert.ok(model.values.effort<rules.values.effort&&model.values.cost<rules.values.cost);
  assert.ok(rules.values.continuity>0&&rules.manual>0);
  assert.equal(decision.selection.source,"rules");
  assert.deepEqual(decision.design.steps,base.steps);
  const fast=await f.choose(base,undefined,catalog,"尽快");
  assert.ok(fast.selection.weights.time>decision.selection.weights.time);
  assert.ok(fast.selection.weights.cost<decision.selection.weights.cost);
  assert.ok(fast.selection.weights.continuity<decision.selection.weights.continuity);
});

test("I7 真实宿主、替换的实现、外加验证器都不会被推演调用，不能借用授权",async t=>{
  const f=setup(t);
  let runs=0;
  f.host.platform={inventory:async()=>[{id:"host.use.synthetic",op:"use",label:"旋转序列",domain:"tools",
    available:true,input:"lines",output:"lines",permission:"sandbox",description:"合成工具"}],
    run:async()=>{runs++;return "test"}};
  const request=await f.design("质量优先，请先去重，然后旋转序列，最后再编号");
  assert.equal(request.selection.evidence.rules.trial.state,"unsupported");
  assert.equal(request.selection.evidence.rules.approvals,1);
  for(const field of ["run","verify"]){
    const catalog=await f.catalog(),d=f.plan(group,catalog).design;
    catalog.get("local.orderDesc")[field]=()=>{runs++;throw Error("must not run")};
    const result=await f.choose(d,undefined,catalog,group);
    assert.equal(result.selection.source,"clarify");
    assert.equal(result.design,undefined);
    assert.equal(d.steps.at(-1).columns[0],"金额");
  }
  assert.equal(runs,0);
});

test("D16 原 T6、T7 余量与中途撤权限制推演，迟到的补足没有准入资格",async t=>{
  const f=setup(t),catalog=await f.catalog(),d=f.plan(group,catalog).design;
  const timed=await f.choose(d,undefined,catalog,group,{guard:()=>{f.clock.at+=8}});
  assert.equal(timed.selection.reason,"deadline");
  assert.equal(timed.design,undefined);
  f.clock.at=500;
  const fast=await f.choose(d,undefined,catalog,"尽快，"+group);
  assert.equal(fast.selection.reason,"deadline");assert.equal(fast.design,undefined);
  f.clock.at=0;
  const immediate=await f.choose(d,undefined,catalog,"不用等，"+group);
  assert.equal(immediate.selection.source,"clarify");assert.equal(immediate.design,undefined);
  let once=0;
  await assert.rejects(f.choose(d,undefined,catalog,group,{guard:()=>{
    if(++once===5)throw Error("scope changed");
  }}),/scope changed/);
  let guarded=0;
  await assert.rejects(f.choose(d,undefined,catalog,group,{guard:()=>{
    if(++guarded===5)f.controller.abort(Error("revoked"));
  }}),/revoked/);
  assert.equal(d.steps.at(-1).columns[0],"金额");
});
