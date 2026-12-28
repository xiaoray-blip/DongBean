"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {plan,reserve,seal,review}=require("../electron/reviewSplit.cjs");
const {groupId,pickBatch}=require("../electron/preferenceBatch.cjs");
const rows=n=>Array.from({length:n},(_,i)=>({id:"r"+i,question:"如何准备案例"+i,answer:"采用核对结果"+i,role:"learn",used:""}));

test("成长面板默认显示自动分组及等待原因，保留原有手动计划",()=>{
  const {buildSync}=require("esbuild");
  const React=require("react");
  const {renderToStaticMarkup}=require("react-dom/server");
  const source=buildSync({entryPoints:[path.resolve(__dirname,"../src/space/RoomAccess36.tsx")],
    platform:"node",bundle:true,format:"cjs",write:false,jsx:"automatic",external:["react","*?worker&inline"],
    loader:{".css":"empty"},define:{"import.meta.env":"{}"}}).outputFiles[0].text;
  const mod={exports:{}};
  new Function("module","require",source)(mod,require);
  const render=(n,policy)=>{
    const all=rows(n);
    const growth={enabled:true,available:n,checks:0,scheduledTraining:true,partition:plan(all,all,12).status,policy};
    return renderToStaticMarkup(React.createElement(mod.exports.RoomGrowth,{data:{growth}}));
  };
  const waiting=render(9);
  assert.match(waiting,/自动分组/);
  assert.match(waiting,/至少 10 条/);
  assert.match(waiting,/<button disabled="">只训练一份候选/);
  assert.doesNotMatch(waiting,/每批新样例/);
  const ready=render(16);
  assert.match(ready,/训练池 12 条.*回归 2 道.*盲测 2 道/);
  assert.doesNotMatch(ready,/<button disabled="">只训练一份候选/);
  assert.match(render(9,{enabled:true,threshold:8}),/每批新样例/);
});

test("自动分组只让获准的优质记录进入，保留题来源不能由参数伪造",()=>{
  const all=rows(21);
  Object.assign(all[0],{manualOnly:true});
  Object.assign(all[1],{generated:true});
  Object.assign(all[2],{role:"anchor"});
  Object.assign(all[3],{used:"earlier"});
  all[4].answer="好的";
  all[5].question="请帮我填写家庭地址";
  all[6].question="重复 甲";
  all[7].question="重 复，甲！";
  all[8].question=all[9].answer;
  // Row 10 has no current authorization. Ten independent records remain.
  const input=all.filter((_,i)=>i!==10);
  const {split,status}=plan(all,input,12);
  assert.deepEqual(status,{ready:true,eligible:10,training:6,anchors:2,blind:2,limit:12});
  assert.deepEqual(Object.values(split).flat(),all.slice(11));
  assert.equal(plan(all,input,5),undefined);
  assert.equal(plan(all,input,25),undefined);
  assert.equal(plan(all,input,6.5),undefined);
});
test("分组跨越批量上限也不拆，同服务、细节、倒序活动必须处在同一用途",()=>{
  const all=rows(22);
  all[0].preferenceKey="time:reads:code";
  all[21].preferenceKey="sequence:code:reads";
  all[1].preferenceKey="detail:journal:size";
  all[20].preferenceKey="service:journal";
  const orig=structuredClone(all);
  for(let cap=6;cap<=24;cap++){
    const {split,status}=plan(all,all,cap);
    assert.equal(status.training,Math.min(18,cap));
    const slot=row=>Object.keys(split).find(k=>split[k].includes(row));
    assert.equal(slot(all[0]),slot(all[21]));
    assert.equal(slot(all[1]),slot(all[20]));
    assert.equal(pickBatch(split.free,status.training).length,status.training);
    assert.equal(new Set(Object.values(split).flat()).size,status.training+status.anchors+status.blind);
    assert.deepEqual(plan(all,all,cap).status,status);
  }
  assert.deepEqual(all,orig);
  all[21].manualOnly=true;
  assert.equal(plan(all,all,12).status.eligible,20);
});
test("仅三个不可再分的任务组即使满十二条也等待，第四组到达才可分组",()=>{
  const all=rows(16);
  for(const [i,row] of all.entries())
    row.preferenceKey=["time","layout","calendar","quiet"][i%4]+":task"+Math.floor(i/4);
  const first=all.slice(0,12);
  assert.equal(plan(first,first,12).status.ready,false);
  const {split,status}=plan(all,all,12);
  assert.deepEqual(status,{ready:true,eligible:16,training:8,anchors:4,blind:4,limit:12});
  const roles=new Map();
  for(const [role,records] of Object.entries(split))for(const r of records){
    const id=groupId(r,r.id);
    if(roles.has(id))assert.equal(roles.get(id),role);
    roles.set(id,role);
  }
  assert.equal(roles.size,4);
  assert.equal(pickBatch(split.free,8).length,8);
});
test("复验绑定原分组，撤销任一项或改变来源就停止，报告只传计数",()=>{
  const all=rows(12),{split}=plan(all,all,12),id="run";
  reserve(split);
  for(const r of split.free)r.used=id;
  const round={id,partition:seal(split,id),samples:split.free.length};
  const data={examples:all};
  assert.deepEqual(round.partition,{anchors:2,blind:2});
  assert.equal(review(data,round,()=>true).cases.length,2);
  for(const row of all)assert.throws(()=>review(data,round,r=>r!==row));
  assert.throws(()=>review({examples:all.slice(1)},round,()=>true));
  assert.throws(()=>review(data,undefined,()=>true));
  split.blind[0].question=split.free[0].answer;
  assert.throws(()=>review(data,round,()=>true));
});

test("偏好出现次数改变列表顺序时，历史盲测和抢占后的重试次序保持稳定",()=>{
  const all=rows(16);
  for(const [i,row] of all.entries())
    row.preferenceKey=["time","layout","calendar","quiet"][i%4]+":task"+Math.floor(i/4);
  const {split}=plan(all,all,12);
  reserve(split);
  const reordered=[...all].reverse();
  assert.deepEqual(plan(reordered,reordered,12).split,split);
  const id="saved";
  for(const row of split.free)row.used=id;
  const round={id,samples:split.free.length,partition:seal(split,id)};
  const suite=examples=>review({examples},round,()=>true).cases;
  assert.deepEqual(suite(all),suite(reordered));
});
