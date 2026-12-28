"use strict";
// The coordinator, static catalog and scheduler are real. All resource adapters,
// history and time-sensitive host state are synthetic. No URL is ever opened.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const path=require("node:path");
const bundle=require("esbuild").buildSync({stdin:{resolveDir:path.resolve("src/lib/service"),
  contents:'export {createServiceAgent} from "../serviceAgent";export * from "./resourcePlan";export * from "./resourceCatalog";export {ServiceScheduler} from "./cycle/scheduler";export {ResourcePreparation} from "./resourcePreparation";export {suite} from "./adaptive/resources";'},
  bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","exports","require",bundle)(mod,mod.exports,require);
const api=mod.exports;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const normalized=items=>items.map(({id,...item})=>item);
function fixture(t){
  const state={kind:"data",visible:true,paused:false,pressure:0,version:0,signals:{},muted:false};
  const traces={collected:[],read:[],history:[],jobs:[]};
  const agent=api.createServiceAgent(()=>({idle:1,total:1,free:1-state.pressure,capacity:1}));
  t.after(()=>agent.reset());
  const host={
    id:randomUUID,guard(){},blocked:()=>state.paused,foreground:()=>state.visible,sensitive:()=>false,
    async read(op){
      traces.read.push(op);
      if(op==="status")return {boards:[{id:"board",cells:[state.kind]}],slot:{id:"board"}};
      return op==="spaceRead"?{space:{locked:[]}}:{};
    },
    async feedback(req){
      traces.history.push(req);
      if(req.action==="resourceSignals")return {enabled:true,resources:state.signals,version:state.version};
      return {enabled:true,items:state.muted?[{service:"compare",negative:2,confidence:1,positive:0}]:[]};
    },
    resources:{checkpoint:()=>0,reset(){},observe(){},async collect(plan,signal){
      traces.collected.push({...plan,live:!signal.aborted});
      return state.sources??{};
    }}
  };
  const send=q=>agent.handle(q,host);
  const home=(opts={})=>send({action:"home",...opts});
  const request=(opts={})=>send({action:"resources",key:"sample",kind:"compare",...opts});
  return {state,traces,agent,home,request,host};
}
test("P3 按真实工作区优先项提前准备，首次匹配确实复用，无额外采集、读写、模型或桌面操作",async t=>{
  const f=fixture(t);
  const installed=api.ServiceScheduler.prototype.defer;
  t.mock.method(api.ServiceScheduler.prototype,"defer",function(key,priority,work,expires,discarded){
    f.traces.jobs.push({key,priority,expires});
    return installed.call(this,key,priority,work,expires,discarded);
  });
  const start=performance.now();
  assert.equal((await f.home()).priority,"compare");
  const before=structuredClone(f.traces);
  await wait(155);
  assert.deepEqual(f.traces,before);
  assert.equal(before.collected.length,0);
  assert.deepEqual(before.history,[{action:"suggestions"}]);
  assert.equal(before.jobs.length,1);
  assert.equal(before.jobs[0].priority,3);
  assert.ok(before.jobs[0].expires>start&&before.jobs[0].expires<start+145);
  // Count real normalizations instead of inferring work from the receipt.
  const NativeURL=global.URL;
  let parsed=0;
  global.URL=class extends NativeURL{constructor(...args){super(...args);parsed++}};
  t.after(()=>{global.URL=NativeURL});
  const warm=await f.request();
  const warmWork=parsed;
  assert.ok(warm.items.length>=3);
  assert.equal(warm.preparedPublicCount,warm.items.length);
  assert.equal(warm.serviceTurn.ready,false);
  assert.equal(f.traces.collected.length,1);
  assert.equal(f.traces.collected[0].apps,false);
  assert.equal(f.traces.collected[0].network,false);
  const cold=await f.request({refresh:true});
  assert.ok(warmWork>=warm.items.length&&parsed-warmWork>warmWork);
  t.diagnostic(JSON.stringify({publicCandidates:warm.items.length,warmUrlChecks:warmWork,coldUrlChecks:parsed-warmWork}));
  assert.equal(cold.preparedPublicCount,undefined);
  assert.deepEqual(normalized(cold.items),normalized(warm.items));
  assert.notEqual(cold.session,warm.session);
  assert.ok(!cold.items.some(a=>warm.items.some(b=>a.id===b.id)));
});
test("显式主题提前准备后不复用原文、排除名单、排序、来源权限或凭证",async t=>{
  const f=fixture(t);
  const first=await f.request({text:"Python 数据处理 SYNTHETIC_ONLY"});
  assert.equal(first.preparedPublicCount,undefined);
  await wait(145);
  assert.equal(f.traces.collected.length,1);
  assert.ok(!JSON.stringify(f.traces).includes("SYNTHETIC_ONLY"));
  const excludeHosts=[new URL(first.items[0].url).hostname.replace(/^www\./,"")];
  f.state.version++;
  for(const type of ["tool","example","guide","reference","data","practice","media"])
    f.state.signals["data/public/"+type]={dismissed:true};
  f.state.sources={
    index:[{title:"Python 资料",url:"https://doc.example/python",detail:"synthetic details"},
           {title:"Python 无效",url:"https://127.0.0.1/test"}],
    network:[{title:"公开来源",url:"https://fixture.example/manual"},
             {title:"私有参数",url:"https://fixture.example/manual?never=1"}],
    apps:[{id:"demo",label:"测试应用",kinds:["dev"]}]
  };
  const row=await f.request({text:"Python",network:true,apps:true,excludeHosts});
  const current=row.items.filter(x=>x.source==="public");
  assert.equal(row.preparedPublicCount,first.items.length-1);
  assert.equal(current.length,row.preparedPublicCount);
  assert.ok(current.every(x=>x.dismissed));
  assert.ok(!row.items.some(x=>x.url===first.items[0].url));
  assert.deepEqual(row.items.slice(0,3).map(x=>x.source),["index","network","app"]);
  assert.ok(!JSON.stringify(row).includes("synthetic details"));
  assert.equal(f.traces.collected.length,2);
  assert.equal(f.traces.collected[1].network,true);
  assert.equal(f.traces.collected[1].apps,true);
  f.state.signals={};f.state.version++;f.state.sources={};
  const next=await f.request({text:"Python"});
  assert.equal(next.preparedPublicCount,first.items.length);
  assert.deepEqual(normalized(next.items),normalized(first.items));
});
test("改主题和场景、离开、重置、隐私与刷新都会阻断过期复用",async t=>{
  const f=fixture(t);
  await f.home();await wait(145);
  assert.equal((await f.request({text:"英语"})).preparedPublicCount,undefined);
  assert.equal((await f.request()).preparedPublicCount,undefined);
  await wait(145);
  assert.ok((await f.request()).preparedPublicCount);
  f.agent.leaveResources("sample");
  assert.equal((await f.request()).preparedPublicCount,undefined);
  f.agent.resetFeedback();
  await wait(145);
  assert.equal((await f.request()).preparedPublicCount,undefined);
  await wait(145);
  await f.home({private:true});
  assert.equal((await f.request()).preparedPublicCount,undefined);
  await wait(145);
  assert.equal((await f.request({kind:"study",text:"数据分析 图表实例"})).preparedPublicCount,undefined);
});
test("无目标、静默、负反馈、离开前台、设备繁忙和主动取消不留下准备结果",async t=>{
  for(const mode of ["empty","quiet","muted","hidden","pressure","reset"]){
    const f=fixture(t);
    if(mode==="empty")f.state.kind="unknown";
    if(mode==="pressure")f.state.pressure=1;
    if(mode==="muted")f.state.muted=true;
    const row=await f.home(mode==="quiet"?{quiet:true}:{});
    if(mode==="muted")assert.equal(row.priority,undefined);
    if(mode==="hidden")f.state.visible=false;
    if(mode==="reset")f.agent.reset();
    await wait(155);
    f.state.visible=true;
    assert.equal((await f.request()).preparedPublicCount,undefined,mode);
    assert.equal(f.traces.collected.length,1);
    f.agent.reset();
  }
});
test("预计算原料严格来自当前版本公共目录，副本与伪造条目无法取得信任",()=>{
  const text="Python SYNTHETIC_ONLY";
  const plan=api.resourcePlan(api.resourceInput({kind:"compare",key:"synthetic-key",text,
    excludeHosts:["fake.example"]}),{},{enabled:false,items:[]});
  const prepared=api.preparePublic(plan);
  const raw=JSON.stringify(prepared);
  assert.ok(!/SYNTHETIC_ONLY|synthetic-key|fake\.example/.test(raw));
  assert.ok(Object.isFrozen(prepared)&&Object.isFrozen(prepared.topic)&&Object.isFrozen(prepared.rows));
  assert.ok(prepared.rows.every(r=>Object.isFrozen(r)));
  assert.equal(api.matchesPublic(plan,prepared),true);
  assert.equal(api.matchesPublic({...plan,topic:[...plan.topic]},prepared),false);
  assert.equal(api.matchesPublic({...plan,kind:"board"},prepared),false);
  const altered=structuredClone(prepared);
  altered.rows[0].url="https://attacker.example/";
  assert.equal(api.matchesPublic(plan,altered),false);
  const rows=api.resourceCandidates(plan,{},text,altered);
  assert.ok(!JSON.stringify(rows).includes("attacker.example"));
  assert.deepEqual(rows,api.resourceCandidates(plan,{},text));
});
test("准备期限不滑动，延迟的队列回调、超时及失效任务不能恢复旧候选",()=>{
  let now=0;
  const jobs=[];
  const queue={cancel(){},defer(key,priority,work,until){jobs.push({key,priority,work,until});return true}};
  const previews=new api.ResourcePreparation(queue,()=>now);
  const host={foreground:()=>true},access={guard(){},restricted:()=>false};
  const start=(kind="study",until=120)=>{
    const task=previews.begin(),scope=api.publicScope(kind);
    previews.stage(task,scope,host,access,until);
    return (signal=new AbortController().signal)=>jobs.at(-1).work(signal);
  };
  const read=()=>previews.match(previews.begin(),api.publicScope("study"),host,access);
  const late=start();
  now=120;late();
  assert.equal(read(),undefined);
  now=0;
  start()(AbortSignal.abort());
  assert.equal(read(),undefined);
  start();
  const stale=jobs.at(-1);
  start("compare");
  stale.work(new AbortController().signal);
  assert.equal(read(),undefined);
  start()();
  now=299999;
  assert.ok(read());
  now++;
  assert.equal(read(),undefined);
});
test("预备的公共目录不能跳过首次方案竞争，换模型仍重新评测",async t=>{
  const f=fixture(t),calls=[];
  let version=1;
  f.host.assess=async()=>{
    const born=version;
    return {identity:"synthetic-"+born,source:"local",budget:2,current:async()=>born===version,
      ask:async(_,input)=>{
        const {kind,phase}=JSON.parse(input);
        calls.push({born,kind,phase});
        if(phase==="program")return JSON.stringify({prepare:{read:["guide","reference","practice"],
          build:["example","tool","guide"],audit:["data","example","tool"],play:["media","practice","guide"]},finish:3});
        return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>[k,[api.suite[k].easy[1],api.suite[k].hard[1]]])));
      }};
  };
  await f.home();await wait(145);
  assert.equal(calls.length,0);
  const first=await f.request();
  assert.ok(first.preparedPublicCount&&first.allocation?.candidateId);
  assert.equal(first.serviceTurn.ready,false);
  assert.equal(calls.length,2);
  version++;
  const second=await f.request();
  assert.ok(second.preparedPublicCount&&second.allocation?.candidateId);
  assert.notEqual(second.allocation.candidateId,first.allocation.candidateId);
  assert.equal(second.serviceTurn.ready,false);
  assert.deepEqual(calls.map(c=>c.born),[1,1,2,2]);
});
