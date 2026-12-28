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

async function pair(t){
  const {service,host,send}=setup(t);
  const profile={persistent:true,paused:false,research:false,level:4,actions:{}};
  host.feedback=async req=>({enabled:true,changed:true,items:[],platform:{...profile}});
  async function task(goal="逐行去重"){
    const taskId=randomUUID();
    const start=(event,args={})=>send({taskId,action:"platform",event,...args});
    const {design}=await start("design",{goal});
    const {version}=design;
    const call=(event,args={})=>start(event,{version,...args});
    const run=(text="z\na\na")=>call("run",{inputs:{[design.fields[0].id]:text}});
    return {call,run,start,taskId,design};
  }
  return {service,host,profile,task};
}
test("TP0 同领域的长期暂停在写入确认前阻断旧建议，失联后只由已确认的恢复解锁",async t=>{
  const {host,task}=await pair(t),a=await task(),b=await task();
  const text="3\n2\n1\n1";
  const old=await b.run(text);
  assert.ok(old.suggestion);
  const previous=host.feedback;
  const entered=Promise.withResolvers(),waiting=Promise.withResolvers();
  host.feedback=q=>{if(q.event==="pause"){entered.resolve();return waiting.promise}return previous(q)};
  const pending=a.call("pause");
  await entered.promise;
  try{
    assert.equal((await b.call("inspect")).suggestion,undefined);
    const stop=await by(420,pending);
    assert.equal(stop.paused,true);
    assert.equal(stop.feedbackUnconfirmed,true);
    assert.equal((await b.call("status")).paused,true);
    assert.equal((await b.run(text)).suggestion,undefined);
    assert.equal((await b.call("precompute",{inputs:{[b.design.fields[0].id]:"new"}})).accepted,false);
    assert.equal((await b.call("resume")).paused,false);
    assert.equal((await a.call("status")).paused,false);
    const fresh=await b.run(text);
    assert.equal(fresh.cycle.reused,0);
    assert.ok(fresh.suggestion);
    assert.notEqual(fresh.suggestion.id,old.suggestion.id);
  }finally{
    waiting.resolve(await previous({}));
    await pending.catch(()=>{});
  }
  assert.equal((await b.call("status")).paused,false);
});
test("V5–V7 无关目录增删仅淘汰端口索引，重排不丢索引，纯分支仍须实际匹配",async t=>{
  const {host,task}=await pair(t);
  const cap={op:"read",domain:"resources",label:"合成",permission:"sandbox",available:false,
    input:"text",output:"text",description:"合成"};
  const rows=[{...cap,id:"host.read.alpha"},{...cap,id:"host.read.beta"}];
  host.platform={inventory:async()=>rows,run:async()=>assert.fail("不得执行宿主")};
  const a=await task("先去重，再排序");
  await delay(125);
  assert.equal((await a.run()).cycle.prepared,true);
  rows.reverse();
  const same=await a.run();
  assert.equal(same.cycle.prepared,true);
  assert.equal(same.cycle.reused,2);
  rows.pop();
  const less=await a.run();
  assert.equal(less.cycle.prepared,false);
  assert.equal(less.cycle.reused,2);
  const other=await a.run("p\nb\nb");
  assert.equal(other.cycle.reused,0);
  assert.equal(Object.values(other.outputs).at(-1),"b\np");
});
test("V4 / I4 同目标采纳新步骤仅复用未变的纯前缀，不转移前一版本的授权、凭证或使用结论",async t=>{
  const {task}=await pair(t),f=await task("按行拆分");
  const first=await f.run(" a \na\nb\n a ");
  assert.ok(first.suggestion);
  const updated=await f.call("next",{suggestionId:first.suggestion.id});
  const d=updated.design;
  assert.ok(d.steps.length>1);
  assert.notEqual(d.version,f.design.version);
  await assert.rejects(f.call("satisfied",{runId:first.cycle.runId}));
  const args={version:d.version,inputs:{[d.fields[0].id]:" a \na\nb\n a "}};
  const second=await f.start("run",args);
  assert.equal(second.cycle.matched,1);
  assert.equal(second.cycle.reused,1);
  assert.equal(second.cycle.selection,"delta");
  assert.notEqual(first.cycle.runId,second.cycle.runId);
  assert.equal(second.cycle.outcome,"unknown");
  const changed=await f.start("run",{...args,inputs:{[d.fields[0].id]:" a \nc\nc"}});
  assert.equal(changed.cycle.reused,0);
});
function commands(){
  const src=buildSync({stdin:{contents:'export {bindExecution} from "./platform/execute";export {localTransforms} from "./platform/registry";',
    resolveDir:resolve(__dirname,"../src/lib/service"),loader:"ts"},bundle:true,platform:"node",format:"cjs",write:false}).outputFiles[0].text;
  const mod={exports:{}};new Function("module","require",src)(mod,require);return mod.exports;
}
test("CMD / V6 一次性指令绑定实现与权限，换函数、换验证器、撤销或重复执行一律阻断",async t=>{
  const {task}=await pair(t),{design}=await task(),{bindExecution,localTransforms}=commands();
  const input={action:"platform",taskId:randomUUID(),event:"run",version:design.version,inputs:{[design.fields[0].id]:"a\na"}};
  const hooks={guard(){},observed(){},signal:new AbortController().signal};
  const command=bindExecution(design,input,localTransforms());
  assert.equal((await command.run(hooks)).verified,true);
  await assert.rejects(command.run(hooks));
  for(const field of ["run","verify","permission","replace"]){
    const map=localTransforms(),adapter=map.get(design.steps[0].op);
    const cmd=bindExecution(design,input,map);
    let calls=0;
    if(field==="replace")map.set(design.steps[0].op,{...adapter});
    else if(field==="permission")adapter.capability.permission="sandbox";
    else adapter[field]=()=>{calls++;return field==="run"?"a":true};
    await assert.rejects(cmd.run(hooks));
    assert.equal(calls,0);
  }
  const abort=new AbortController();abort.abort();
  await assert.rejects(bindExecution(design,input,localTransforms()).run({...hooks,signal:abort.signal}));
});

test("没有确认内容的暂停仍然明确报告未确认，不能靠另一个任务的临时设置撤销",async t=>{
  const {host,task}=await pair(t),a=await task(),b=await task();
  const before=host.feedback;
  host.feedback=async()=>({enabled:true,items:[]});
  const stopped=await a.call("pause");
  assert.equal(stopped.feedbackUnconfirmed,true);
  assert.equal(stopped.paused,true);
  const c=await task();
  host.feedback=async()=>({enabled:true,items:[],platform:{persistent:false,paused:false,level:2,actions:{}}});
  assert.equal((await c.call("pause")).paused,true);
  host.feedback=before;
  assert.equal((await b.call("status")).paused,true);
  assert.equal((await b.call("resume")).paused,false);
  assert.equal((await a.call("status")).paused,false);
});
