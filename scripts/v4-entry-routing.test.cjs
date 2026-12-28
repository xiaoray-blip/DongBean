"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const script=buildSync({stdin:{resolveDir:resolve(__dirname,"../src/platform"),contents:[
  'export {invokeBackendEngine,cancelPlatformTasks} from "./engineGateway";',
  'export {perform} from "./generated/data";',
  'export {initialDetails} from "./serviceDesk/useDetails";',
  'export {moduleIntent,moduleFollowup,moduleControl} from "./generated/intent";',
  'export {planRequest,scheduleRequest} from "./WorldRequest";',
  'export {createServiceAgent} from "../lib/serviceAgent";'
].join("\n")},bundle:true,jsx:"automatic",platform:"node",format:"cjs",write:false,
  external:["react","*?worker&inline"],define:{"import.meta.env":"{}"}}).outputFiles[0].text;

function renderer(t,dispatch){
  const window=new EventTarget(),app={exports:{}};
  window.dongBeanEngine={dispatch};
  new Function("module","require","window","localStorage",script)(app,require,window,{getItem:()=>null});
  t.after(app.exports.cancelPlatformTasks);
  return {...app.exports,window};
}

async function within(work){
  let timer;
  try{
    return await Promise.race([work,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("still waiting on a different operation")),1500);
    })]);
  }finally{clearTimeout(timer)}
}

test("N 意图识别把翻译和改写中的时间视作材料，日程、文件、复合指令仍走原有入口",async t=>{
  const calls=[];
  const {scheduleRequest:when,planRequest:plan}=renderer(t,r=>{calls.push(r.op);return Promise.resolve(null)});
  for(const sentence of [
    "请把“周三晚上电影院见”译成日语，只写译文。","请将「请明天提醒我打开画板」改写成正式通知。",
    "翻译一下：周五早上七点开门。","请帮我润色这句话：下周一交报告。",
    "请从“上午开门，下午关门”中提取关门时段，直接给原文。",
    "把‘明天做一个清单去重工具’翻译成英文","请把\"每天七点提醒我起床\"改成一句礼貌的请求。"
  ]){
    assert.equal(when(sentence),"now",sentence);
    assert.equal(await plan(sentence),undefined,sentence);
  }
  assert.deepEqual(calls,[]);
  assert.equal(when("明天翻译会议资料"),"choose");
  assert.equal(when("今天下午专注二十分钟"),"choose");
  assert.equal(when("提醒我明天翻译这段话"),"schedule");
  assert.equal(when("把“下午开会”翻译成英文并加入日程"),"schedule");
  assert.equal(when("把“明天开会”加入日程"),"schedule");
  await plan("翻译这段话：明天开会","media").catch(()=>{});
  assert.ok(calls.includes("serviceAgent"));
});

test("挂起问答期间，目标探测与规划、偏好读取、真实版本的结果回执均能完成",async t=>{
  const pending=Promise.withResolvers(),began=Promise.withResolvers();
  const calls=[];
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  const host={id:randomUUID,guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:true,items:[],changed:true,detailMemory:true,
      platform:{persistent:true,research:true,level:4,paused:false,researchSample:sample,actions:{flow:sample}}})};
  const api=renderer(t,async req=>{
    calls.push(req.event||req.action||req.op);
    if(req.op==="ask"){began.resolve();return pending.promise;}
    if(req.op==="feedbackCenter")return {ok:true,feedback:{enabled:true,detailMemory:true,items:[
      {service:"study",positive:4,negative:0,confidence:.72,defaults:{width:"wide",hints:"hidden"}}
    ]}};
    if(req.op==="serviceAgent")return service.handle(req,host);
    throw Error("unexpected operation");
  });
  const service=api.createServiceAgent();
  t.after(()=>{pending.resolve(null);service.reset()});
  const taskId=randomUUID(),act=op=>api.perform(taskId,op,false);
  const {design}=await act({event:"design",goal:"按行拆分"});
  const version=design.version;
  const run=()=>act({event:"run",version,inputs:{[design.fields[0].id]:"甲\n乙\n甲"}});
  const r=await run();
  assert.equal(r.verified,true);
  const first=api.invokeBackendEngine("ask",{text:"上一轮"});
  await within(began.promise);
  const goal="专注15分钟";
  assert.equal(api.moduleIntent(goal),"probe");
  const plan=api.perform(randomUUID(),{event:"probe",goal},false).then(result=>{
    assert.equal(result.accepted,false);
    return api.planRequest(goal);
  });
  const [focus,defaults,ack]=await within(Promise.all([plan,api.initialDetails("study",new AbortController().signal),
    act({event:"satisfied",version,runId:r.cycle.runId})]));
  assert.equal(focus.kind,"focus");
  assert.equal(focus.minutes,15);
  assert.deepEqual(defaults,{width:"wide",hints:"hidden"});
  assert.equal(ack.cycle.outcome,"met");
  const next=await within(run());
  await assert.rejects(within(act({event:"unsatisfied",version,runId:r.cycle.runId})),e=>!e.message.includes("still waiting"));
  const unmet=await within(act({event:"unsatisfied",version,runId:next.cycle.runId}));
  assert.equal(unmet.cycle.outcome,"unmet");
  for(const event of ["ask","probe","plan","suggestions","satisfied","unsatisfied"])assert.ok(calls.includes(event));
  pending.resolve({response:"ok"});
  assert.equal((await first).response,"ok");
});

test("确认令牌和修改反馈仍按顺序执行，伪装为读取的带参数请求也无法插队",async t=>{
  const pending=Promise.withResolvers(),began=Promise.withResolvers(),calls=[];
  const {invokeBackendEngine:send}=renderer(t,async req=>{
    calls.push(req.event||req.action||req.op);
    if(req.op==="settings"){began.resolve();return pending.promise;}
    return {ok:true};
  });
  t.after(()=>pending.resolve(null));
  const first=send("settings",{});await within(began.promise);
  const jobs=[send("confirm",{token:"synthetic"}),send("feedbackCenter",{action:"clear"}),
    send("feedbackCenter",{action:"suggestions",extra:true}),
    send("serviceAgent",{action:"platform",event:"dismiss",taskId:randomUUID(),version:2}),
    send("serviceAgent",{action:"platform",event:"satisfied",taskId:randomUUID(),version:2})];
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,["settings"]);
  pending.resolve({ok:true});
  await within(Promise.all([first,...jobs]));
  assert.deepEqual(calls,["settings","confirm","clear","suggestions","dismiss","satisfied"]);
});

test("读取偏好超时、撤回许可和停止时放弃默认值，后续迟到结果不会重用",async t=>{
  const jobs=[];
  const {initialDetails,window,cancelPlatformTasks}=renderer(t,()=>{
    const job=Promise.withResolvers();jobs.push(job);return job.promise;
  });
  const read=()=>initialDetails("study",new AbortController().signal);
  assert.equal(await within(read()),undefined);
  const second=read();
  window.dispatchEvent(new Event("dongbean:detail-permission"));
  assert.equal(await within(second),undefined);
  const third=read();cancelPlatformTasks();
  assert.equal(await within(third),undefined);
  assert.equal(jobs.length,3);
  for(const job of jobs)job.resolve({ok:true,feedback:{enabled:true,detailMemory:true,items:[]}});
});

test("暂停、拒绝和结束仅匹配完整命令，不误认疑问、否定、指定步骤修改或复合操作",t=>{
  const {moduleControl,moduleFollowup}=renderer(t,async()=>null);
  for(const text of ["暂停帮助","不要再打扰我","请暂停这类帮助。","pause help"])assert.equal(moduleControl(text),"pause");
  for(const text of ["不需要这条建议","先不用了","No thanks"])assert.equal(moduleControl(text),"dismiss");
  for(const text of ["取消本次任务","不要继续运行","关闭这个模块","Stop running"])assert.equal(moduleControl(text),"end");
  for(const text of ["暂停","停止","取消刚才的操作"])assert.equal(moduleControl(text),"clarify");
  for(const text of ["不要再排序","取消刚才的排序","再加上编号"]){
    assert.equal(moduleControl(text),undefined);assert.ok(moduleFollowup(text));
  }
  for(const text of ["怎么暂停帮助？","不要停止运行","关闭模块并导出结果","不要取消任务","讲讲结束模块的影响","stop running?"])
    assert.equal(moduleControl(text),undefined);
});
