"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:[resolve(__dirname,"../src/lib/serviceAgent.ts")],
  platform:"node",bundle:true,format:"cjs",external:["*?worker&inline"],write:false}).outputFiles[0].text;
function setup(t) {
  const mod={exports:{}};
  new Function("module","require",bundle)(mod,require);
  const service=mod.exports.createServiceAgent();
  t.after(()=>service.reset());
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,changed:true,items:[]})};
  return {host,service,send:request=>service.handle(request,host)};
}
const list={action:"execute",kind:"create",text:"a\nb\na",rules:["unique"]};
async function by(ms,work){
  const cancel=new AbortController();
  try{return await Promise.race([work,delay(ms,0,{signal:cancel.signal}).then(()=>assert.fail("等待超过用例截止时间"))])}
  finally{cancel.abort()}
}

// A structurally valid draft can still propose unrequested work. It must
// neither participate in scoring nor count towards "ready" choices.
test("Z、I9 额外操作在评分前排除，原目标只有一个合格方案",async t=>{
  const {send,host}=setup(t);
  const design=()=>send({action:"platform",event:"design",taskId:randomUUID(),
    goal:"按行拆分，再去重",allowLocalModel:true});
  const base=(await design()).design;
  assert.equal(base.steps.length,2);
  const next=structuredClone(base);
  next.steps.push({id:"extra",op:"local.upper",label:"额外转换",from:[next.steps[1].id]});
  next.views.push({id:"added",label:"另一个结果",type:"list",from:"extra"});
  host.platform={propose:async()=>next};
  const refused=await design();
  assert.equal(refused.selection.source,"rules");
  assert.equal(refused.selection.eligible,1);
  assert.equal(refused.selection.reason,"contract");
  assert.equal(refused.selection.evidence.model,undefined);
  assert.deepEqual(refused.design.steps,base.steps);
  host.platform.propose=async()=>({...base,title:"原要求"});
  const good=await design();
  assert.equal(good.selection.eligible,2);
  assert.equal(good.selection.source,"model");
  assert.ok(good.selection.evidence.model);
});

function serviceFile(file){
  const compiled=buildSync({entryPoints:[resolve(__dirname,"../src/lib/service/"+file+".ts")],
    platform:"node",bundle:true,format:"cjs",write:false}).outputFiles[0].text;
  const mod={exports:{}};
  new Function("module","require",compiled)(mod,require);
  return mod.exports;
}

test("Z 只有当前范围的可用方案进候选，去重、稳定排序，条件失效不重放",()=>{
  const {readyChoices}=serviceFile("cycle/choices");
  const candidates=[{id:3,rank:95,enabled:false},{id:1,rank:52,enabled:true},
    {id:2,rank:62,enabled:true},{id:2,rank:72,enabled:true},{id:4,rank:52,enabled:true}];
  let scored=0;
  const pool=readyChoices(candidates,x=>String(x.id),x=>x.enabled,(a,b)=>{
    assert.ok(a.enabled&&b.enabled);
    scored++;
    return b.rank-a.rank;
  });
  assert.ok(scored>0);
  assert.equal(pool.size,3);
  assert.equal(pool.take(),candidates[2]);
  candidates[1].enabled=false;
  candidates[0].enabled=true;
  assert.equal(pool.take(),candidates[4]);
  assert.equal(pool.take(),undefined);
  assert.equal(pool.take(),undefined);
  assert.deepEqual(candidates.map(x=>x.id),[3,1,2,2,4]);
  const stale=readyChoices(candidates,x=>String(x.id),x=>x.enabled);
  for(const candidate of candidates)candidate.id*=10;
  assert.equal(stale.take(),undefined);
});

test("CMD 动作随目标绑定，调用方不能替换动作或权限，撤权与重入均失败",async()=>{
  const {bindTurn}=serviceFile("cycle/command");
  const original={family:"ask",scope:"scene",revision:29,epoch:32};
  let actual=0,replaced=0,valid=true;
  const checked=()=>assert.ok(valid,"授权撤回");
  const command=bindTurn(original,checked,async()=>{
    actual++;
    await assert.rejects(command.invoke(),/已使用/);
    return 42;
  });
  original.epoch=0;
  assert.ok(Object.isFrozen(command.descriptor));
  assert.equal(command.descriptor.epoch,32);
  assert.equal(await command.invoke(()=>{},async()=>replaced++),42);
  assert.equal(actual,1);
  assert.equal(replaced,0);
  await assert.rejects(command.invoke(),/已使用/);
  const later=bindTurn(original,checked,async()=>actual++);
  valid=false;
  await assert.rejects(later.invoke(()=>{},async()=>replaced++),/授权撤回/);
  assert.equal(actual,1);
  assert.equal(replaced,0);
  valid=true;
  await assert.rejects(later.invoke(),/已使用/);
  const changed=bindTurn(original,checked,async()=>{valid=false;return 84});
  await assert.rejects(changed.invoke(),/授权撤回/);
});

test("CMD 获取模型状态期间变更执行器，既不能调换也不能重放",async()=>{
  const {Allocator}=serviceFile("adaptive/allocator");
  const {suites}=serviceFile("adaptive/assessment");
  const allocator=new Allocator();
  let called=0;
  const recipe={key:"demo",instructions:"合成方案",trial:()=>1,execute:()=>++called};
  const host={blocked:()=>false,assess:async()=>{recipe.execute=()=>{called+=100;return 999}}};
  try{
    await assert.rejects(allocator.run("study",suites.study,recipe,{host,guard(){},restricted:()=>false}),/已变更/);
    assert.equal(called,0);
  }finally{allocator.reset()}
});

test("CMD 同步执行中撤销本轮，结果不得作为已交付返回",async()=>{
  const {Allocator}=serviceFile("adaptive/allocator");
  const {suites}=serviceFile("adaptive/assessment");
  const allocator=new Allocator(),owner=new AbortController();
  const recipe={key:"demo",instructions:"合成方案",toolOnly:true,trial:()=>1,execute:()=>{
    owner.abort();return "过期结果";
  }};
  try{
    await assert.rejects(allocator.run("study",suites.study,recipe,{
      host:{blocked:()=>false},guard(){},restricted:()=>false,signal:owner.signal
    }),/取消|停止/);
  }finally{allocator.reset()}
});
