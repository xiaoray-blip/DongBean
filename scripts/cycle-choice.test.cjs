"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {buildSync}=require("esbuild");
const source=buildSync({
  entryPoints:[require("node:path").resolve(__dirname,"../src/lib/serviceAgent.ts")],
  bundle:true,platform:"node",format:"cjs",write:false,external:["*?worker&inline"]
}).outputFiles[0].text;
const load=new Function("module","require","performance",source);
function scene(t){
  const clock={at:0,now(){return this.at}},lib={exports:{}};
  load(lib,require,clock);
  const agent=lib.exports.createServiceAgent();t.after(()=>agent.reset());
  const host={id:randomUUID,guard(){},foreground:()=>true,blocked:()=>false,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:false,items:[]}),platform:{}};
  const goal="按行拆分，再去重";
  const design=(extra={})=>agent.handle({action:"platform",event:"design",taskId:randomUUID(),goal,...extra},host);
  return {clock,agent,host,design};
}

test("D1、I7 模型保留操作名却改接原始输入、替换视图或添加字段时无法夺取原目标",async t=>{
  const f=scene(t),base=(await f.design()).design;
  assert.deepEqual(base.steps.map(s=>s.op),["local.split","local.unique"]);
  for(const edit of [
    d=>{d.steps[1].from=[d.fields[0].id];d.views.push({id:"alias",label:"原数据",type:"list",from:d.steps[0].id})},
    d=>{d.views[0].type="chart"},
    d=>{d.fields[0].type="date"},
    d=>{d.fields.push({...d.fields[0],id:"other",label:"额外材料"});d.steps[0].from=["other"];d.steps[1].from=[d.fields[0].id];
      d.views.push({id:"alias",label:"原数据",type:"list",from:d.steps[0].id})}
  ]){
    const draft=structuredClone(base);draft.title="未通过的候选";edit(draft);
    f.host.platform.propose=async()=>draft;
    const result=await f.design({allowLocalModel:true});
    assert.notEqual(result.design.title,draft.title);
    assert.equal(result.selection.source,"rules");
    assert.equal(result.selection.eligible,1);
    assert.equal(result.selection.reason,"contract");
    assert.equal(result.design.steps[1].from[0],result.design.steps[0].id);
  }
});

test("D5、D7、D8 授权后比较两个达标方案，同等时采用模型，无关附加工作保留本机规则",async t=>{
  const f=scene(t),base=(await f.design()).design;
  let calls=0,extra=false;
  f.host.platform.propose=async()=>{
    calls++;
    const draft=structuredClone(base);
    draft.title="合成提案";
    const id=draft.steps[0].id;
    draft.steps[0].id="different";
    for(const s of draft.steps)s.from=s.from.map(x=>x===id?"different":x);
    for(const v of draft.views)if(v.from===id)v.from="different";
    if(extra){
      draft.steps.push({id:"unasked",label:"大写",op:"local.upper",from:[draft.steps[1].id]});
      draft.views.push({id:"last",label:"额外结果",type:"list",from:"unasked"});
    }
    return draft;
  };
  const local=await f.design();
  assert.equal(calls,0);
  assert.equal(local.selection.source,"rules");
  const chosen=await f.design({allowLocalModel:true});
  assert.equal(chosen.design.title,"合成提案");
  assert.equal(chosen.selection.source,"model");
  assert.equal(chosen.selection.eligible,2);
  assert.deepEqual(Object.keys(chosen.selection.weights),["quality","time","preference","effort","cost","continuity"]);
  extra=true;
  const retained=await f.design({allowLocalModel:true});
  assert.notEqual(retained.design.title,"合成提案");
  assert.equal(retained.selection.eligible,1);
  assert.equal(retained.selection.source,"rules");
  assert.equal(retained.selection.reason,"contract");
  assert.equal(retained.selection.evidence.model,undefined);
  assert.equal(calls,2);
  assert.doesNotMatch(JSON.stringify(retained.selection),/合成|拆分|原始|different|unasked/);
});

test("D11 模型明确超时不覆盖已有设计，依据剩余时间和等待偏好动态调权",async t=>{
  const f=scene(t),base=(await f.design()).design;
  const fast=await f.design({goal:"尽快按行拆分，再去重"});
  const thorough=await f.design({goal:"质量优先按行拆分，再去重"});
  assert.ok(fast.selection.weights.time>thorough.selection.weights.time);
  assert.ok(fast.selection.finishMs<thorough.selection.finishMs);
  f.host.platform.propose=async()=>{f.clock.at+=20000;return {...base,title:"迟到的提案"}};
  const latest=await f.design({allowLocalModel:true});
  assert.notEqual(latest.design.title,"迟到的提案");
  assert.equal(latest.selection.reason,"deadline");
  assert.equal(latest.selection.source,"rules");
});

test("D6、D10、D19 没有可交付设计时给出澄清，不能把模型建议视作执行授权",async t=>{
  const f=scene(t);
  const raw=await f.design({goal:"构建模块，做一件事情"});
  assert.equal(raw.design,undefined);
  assert.equal(raw.selection.source,"clarify");
  assert.equal(raw.selection.eligible,0);
  assert.ok(raw.clarify);
  assert.equal(raw.verified,undefined);
  const base=(await f.design()).design;
  f.host.platform.propose=async()=>({...base,steps:[{...base.steps[0],op:"engine.confirm"}]});
  const r=await f.design({goal:"构建模块，做一件事情",allowLocalModel:true});
  assert.equal(r.selection.source,"clarify");
  assert.equal(r.selection.eligible,0);
  assert.equal(r.design,undefined);
});

test("T6 有本机方案时可选推理只用首次余量，质量优先和无方案时保留深度预算",async t=>{
  const f=scene(t),prior=(await f.design()).design;
  const budgets=[];
  f.host.platform.propose=async(_goal,_local,_signal,hint)=>{
    budgets.push(hint);
    f.clock.at+=701;
    return {...prior,title:"太慢"};
  };
  const run=goal=>f.design({goal,allowLocalModel:true});
  const late=await run("按行拆分，再去重");
  assert.equal(late.selection.reason,"deadline");
  assert.equal(late.selection.source,"rules");
  assert.notEqual(late.design.title,"太慢");
  assert.deepEqual(budgets[0],{sequence:2,prepare:true});
  const deep=await run("质量优先按行拆分，再去重");
  assert.equal(deep.selection.source,"model");
  assert.equal(budgets[1],undefined);
  const fresh=await run("构建模块，做一件事情");
  assert.equal(fresh.selection.source,"model");
  assert.equal(budgets[2],undefined);
});

test("I7 快速提案只确认完整同序的本机操作，错序、缺项及越权不得替换结构",async t=>{
  const f=scene(t),base=(await f.design()).design;
  const route=base.steps.map(s=>s.op);
  for(const seq of [route,[...route].reverse(),[route[0]],["engine.run"],[...route,"local.sort"]]){
    f.host.platform.propose=async()=>seq;
    const reply=await f.design({allowLocalModel:true});
    assert.deepEqual(reply.design.steps,base.steps);
    assert.equal(reply.selection.reason,seq===route?"agreed":"contract");
    assert.equal(reply.selection.eligible,1);
    assert.equal(reply.verified,undefined);
  }
});

test("T6 原生确认可占用剩余总时间，但不增加实际推理预算，确认到期后不能继续",async t=>{
  const f=scene(t);
  let confirmMs=950,computeMs=230;
  f.host.platform.propose=async(_goal,_local,signal,hint,confirming)=>{
    assert.ok(signal&&!signal.aborted);
    assert.deepEqual(hint,{sequence:2,prepare:true});
    const done=confirming();
    f.clock.at+=confirmMs;
    done();
    f.clock.at+=computeMs;
    done();
    return ["local.split","local.unique"];
  };
  const submit=async()=>(await f.design({allowLocalModel:true})).selection;
  const agreed=await submit();
  assert.equal(agreed.reason,"agreed");
  assert.ok(agreed.elapsedMs>agreed.firstMs&&agreed.elapsedMs<agreed.finishMs);
  computeMs=601;
  assert.equal((await submit()).reason,"deadline");
  confirmMs=agreed.finishMs-4;computeMs=5;
  assert.equal((await submit()).reason,"deadline");
});

test("OB 冷启动只准备模型，明确不要等时不请求推理，作用域限于本次请求",async t=>{
  const f=scene(t);
  let count=0;
  f.host.platform.propose=async()=>{
    count++;return Symbol.for("dongbean.preparingBase");
  };
  const cold=await f.design({allowLocalModel:true});
  assert.equal(cold.selection.reason,"preparing");
  assert.equal(cold.selection.source,"rules");
  assert.equal(cold.verified,undefined);
  const immediate=await f.design({allowLocalModel:true,goal:"不用等，按行拆分，再去重"});
  assert.equal(immediate.selection.source,"rules");
  assert.equal(immediate.selection.reason,"immediate");
  assert.equal((await f.design()).selection.reason,"only");
  assert.equal(count,1);
});
