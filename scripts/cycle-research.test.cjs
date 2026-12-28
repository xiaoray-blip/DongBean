"use strict";
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {build}=require("esbuild");

let LocalResearch,verify,baseline,edges;
before(async()=>{
  const result=await build({
    stdin:{resolveDir:path.resolve(__dirname,"../src/lib/service"),contents:[
      'export {LocalResearch} from "./cycle/research";',
      'export {verify} from "./cycle/research/verify";',
      'export {baseline} from "./cycle/research/experiment";',
      'export {edges} from "./platform/improve";'
    ].join("\n")},
    platform:"node",target:"node22",bundle:true,format:"esm",write:false
  });
  ({LocalResearch,verify,baseline,edges}=await import("data:text/javascript;base64,"+
    Buffer.from(result.outputFiles[0].contents).toString("base64")));
});
const sample=(accepted,dismissed=0,failed=0)=>({accepted,dismissed,failed,days:accepted+dismissed+failed});
const local={weight:5,exact:true,related:true,next:false,local:true};
const run=agent=>agent.run(new AbortController().signal);

test("无授权不读取学习数据，无效、冲突与含额外字段的快照被过滤",()=>{
  const agent=new LocalResearch(),empty=agent.report();
  const unreadable=new Proxy({},{getPrototypeOf(){throw Error("未经授权不应访问")}});
  for(const denied of [undefined,false,1,"true"])agent.observe(unreadable,denied);
  for(const row of [null,{},sample(0),sample(1),sample(1,1),sample(2,2,1),sample(31),sample(-2,4),
    sample(2.5),sample(NaN),sample(Infinity),sample("3"),Object.create(sample(4)),{...sample(4),days:3},
    {...sample(2),material:"私有正文"},{...sample(3),get accepted(){throw Error("不应读取 getter")}}])
    agent.observe(row,true);
  run(agent);
  assert.deepEqual(agent.report(),empty);
  assert.equal(agent.rank(local),local.weight);
});

test("去重、取消、限额和撤权覆盖排队中与已准入的策略",()=>{
  const agent=new LocalResearch(),empty=agent.report(),row=sample(3);
  agent.observe(row,true);
  agent.observe({...row},true);
  row.accepted=0;
  assert.equal(agent.report().samples,1);
  agent.run(AbortSignal.abort());
  assert.equal(agent.report().experiments,0);
  assert.equal(agent.rank(local),local.weight);
  run(agent);
  const result=agent.report();
  assert.equal(result.version,1);
  assert.ok(result.experiments>1&&result.experiments<=5);
  agent.observe(sample(3),true);
  run(agent);
  assert.deepEqual(agent.report(),result);
  result.policy.continuity=99;
  result.results[0].control.after=99;
  assert.notDeepEqual(agent.report(),result);
  for(let days=2;days<=30;days++){
    agent.observe(sample(days),true);
    agent.observe(sample(0,days),true);
  }
  assert.equal(agent.report().samples,32);
  agent.observe(sample(3),false);
  run(agent);
  assert.deepEqual(agent.report(),empty);
  assert.equal(agent.rank(local),local.weight);
});

test("不同信号触发不同实验，准入只改变符合条件的本机排序",()=>{
  for(const [row,goal,features] of [
    [sample(2),"continuity",local],
    [sample(0,2),"intent",{...local,next:true,exact:false,related:false,weight:6}],
    [sample(1,0,2),"exact",{...local,related:false,weight:3}]
  ]){
    const agent=new LocalResearch();
    agent.observe(row,true);
    run(agent);
    const {version,metric,results:[result]}=agent.report();
    assert.equal(version,1);
    assert.equal(result.goal,goal);
    assert.equal(metric,"synthetic-pairwise-wins");
    assert.equal(result.status,"admitted");
    for(const measurement of [result.development,result.control]){
      assert.ok(measurement.after>measurement.before);
      assert.ok(measurement.after<=measurement.pairs);
      assert.equal(measurement.regressions,0);
    }
    assert.ok(agent.rank(features)>features.weight&&agent.rank(features)<=features.weight+5);
    assert.equal(agent.rank({...features,local:false}),features.weight);
    assert.equal(agent.rank({...local,exact:false}),local.weight);
    agent.reset();
    assert.equal(agent.rank(features),features.weight);
  }
});

test("更高的开发集得分不能绕过独立准入；无额外收益则保留原版本",()=>{
  const agent=new LocalResearch();
  agent.observe(sample(2),true);
  run(agent);
  const prior=agent.report();
  agent.observe(sample(0,2),true);
  run(agent);
  const report=agent.report(),attempt=report.results.find(x=>x.goal==="intent");
  assert.ok(attempt.development.after>attempt.development.before);
  assert.equal(attempt.control.after,attempt.control.before);
  assert.equal(attempt.status,"rejected");
  assert.equal(report.version,prior.version);
  assert.deepEqual(report.policy,prior.policy);
  agent.observe(sample(0,0,2),true);
  run(agent);
  assert.ok(agent.report().version>prior.version);
});

test("拒绝非法策略、意图降级及留出组中的局部退步",()=>{
  for(const unsafe of [{intent:1,exact:2,continuity:2},{...baseline,intent:6},
    {...baseline,intent:NaN},{...baseline,intent:1.5},{...baseline,run:()=>{}}])
    assert.equal(verify(baseline,unsafe),undefined);
  const trial=verify(baseline,{intent:5,exact:5,continuity:5});
  assert.ok(trial.control.after>trial.control.before);
  assert.ok(trial.control.regressions>0);
  assert.equal(trial.policy,undefined);
});

test("跨自然日必须重新取得仍有效的聚合证据",()=>{
  let now=new Date(2026,0,1,23,59,59).valueOf();
  const agent=new LocalResearch(()=>now);
  agent.observe(sample(4),true);
  run(agent);
  assert.ok(agent.rank(local)>local.weight);
  now+=1000;
  assert.equal(agent.rank(local),local.weight);
  assert.equal(agent.report().samples,0);
  assert.equal(agent.report().version,0);
});

test("对实际工作模块候选重排，无需调用工具或接触材料",()=>{
  const catalog=new Map();
  function add(id,domain,input,output){
    catalog.set(id,{capability:{id,op:id,domain,input,output,permission:"local",available:true},
      run(){throw Error("实验不能运行适配器")}});
  }
  add("local.source","data","text","lines");
  add("local.order","data","lines","lines");
  add("local.plot","overview","numbers","chart");
  const queue=edges({steps:[{id:"s",op:"local.source",from:["x"]}],views:[{from:"s"}]},catalog,
    {outputs:{s:"1\n2"}},new Set(),{paused:false,ignored:new Set()});
  assert.deepEqual(queue.map(x=>x.cap.id),["local.plot","local.order"]);
  const agent=new LocalResearch();
  const rank=({source,cap,goal,weight})=>agent.rank({exact:source.output===cap.input,
    related:source.domain===cap.domain||source.op===cap.op,next:goal==="immediate",
    local:cap.permission==="local",weight});
  agent.observe(sample(3),true);
  run(agent);
  assert.equal([...queue].sort((a,b)=>rank(b)-rank(a))[0].cap.id,"local.order");
  assert.doesNotMatch(JSON.stringify(agent.report()),/local\.order|local\.source|local\.plot/);
});
