"use strict";
// Always stub the only transport before invoking the module. No public request.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {EventEmitter,getEventListeners} = require("node:events");
const https = require("node:https");
const {literature} = require("../electron/papersV3.cjs");

const item = {title:["实验 <i>bench</i>"],DOI:"10.12345/Experiment.001",issued:{"date-parts":[[2026,3]]},
  abstract:"<jats:p>方案 <jats:b>A</jats:b> 15.0 ms。</jats:p>"};
const reply = items => Buffer.from(JSON.stringify({status:"ok",message:{items}}));
function fixture(t) {
  const requests = [];
  t.mock.method(https,"request",options=>{
    const req=Object.assign(new EventEmitter(),{
      options,destroyed:false,started:false,
      destroy(){this.destroyed=true},
      end(){this.started=true}
    });
    requests.push(req);
    return req;
  });
  const respond=(code=200,extra={},complete=true)=>{
    const response=Object.assign(new EventEmitter(),{
      headers:{"content-type":"application/json; charset=UTF-8",...extra},
      complete,statusCode:code,destroyed:false,destroy(){this.destroyed=true}
    });
    requests.at(-1).emit("response",response);
    return response;
  };
  function send(data,code,headers,complete) {
    const response=respond(code,headers,complete);
    response.emit("data",data);
    response.emit("end");
    return response;
  }
  return {requests,send,respond};
}
test("固定 Crossref 主机和最小查询字段，只返回有限、去重的纯文本资料",async t=>{
  const {requests,send}=fixture(t);
  const controller=new AbortController();
  const term="Urban parks 城市绿地";
  const call=literature(term,controller.signal);
  assert.equal(requests.length,1);
  const {options,started}=requests[0];
  assert(started);
  assert.deepEqual([options.protocol,options.hostname,options.port,options.method],["https:","api.crossref.org",443,"GET"]);
  assert.equal(options.rejectUnauthorized,true);
  assert.equal(options.agent,false);
  const [endpoint,args]=options.path.split("?");
  assert.equal(endpoint,"/works");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(args)),{"query.bibliographic":term,rows:"4",select:"DOI,title,issued,abstract"});
  assert.deepEqual(Object.keys(options.headers).sort(),["Accept","Accept-Encoding","User-Agent"]);
  send(reply([item,{...item,DOI:item.DOI.toLowerCase()},
    {DOI:"10.9101/unpublished",title:["无摘要"],URL:"https://ignored.invalid",author:"不输出"},
    {DOI:"not-a-doi",title:["坏编号"]}]));
  const result=await call;
  assert.equal(result.length,2);
  assert.deepEqual(Object.keys(result[0]),["name","text"]);
  assert.equal(result[0].name,"实验 bench");
  assert.match(result[0].text,/2026/);
  assert.match(result[0].text,/10\.12345\/Experiment\.001/);
  assert.match(result[0].text,/Crossref/);
  assert.match(result[0].text,/方案 A 15\.0 ms/);
  assert.doesNotMatch(JSON.stringify(result),/jats|ignored|不输出|坏编号|[<>]/);
  assert.match(result[1].text,/摘要  未提供/);
  assert.equal(getEventListeners(controller.signal,"abort").length,0);
});
test("无效词在连接前拒绝，返回摘要和标题都有限长",async t=>{
  const {requests,send}=fixture(t);
  for(const value of [null,[],{url:"other"},"  ","x","https://example.test","https：／／host","test?a=1","x&query=test",
    "abc\n查询词","abc\u202etest","test@example.org","口令 dummy","bearer sample","13800138000","a".repeat(100),
    Array(15).fill("one").join(" ")]) await assert.rejects(literature(value),/检索词/);
  assert.equal(requests.length,0);
  const call=literature("quantum optics");
  send(reply(Array.from({length:5},(_,i)=>({...item,DOI:"10.1111/test"+i,title:["X".repeat(420)],abstract:"电".repeat(8000)}))));
  const rows=await call;
  assert.equal(rows.length,4);
  for(const row of rows) {assert(row.name.length<=110);assert(row.text.length<=2300)}
});
test("拒绝一切跳转、压缩、错误状态、错误编码、异常长度、截断和超限分块",async t=>{
  const {requests,respond,send}=fixture(t);
  for (const [status,extra] of [[302,{location:"https://example.test"}],[200,{location:"/works/next"}],
    [500,{}],[200,{"content-type":"text/html"}],[200,{"content-encoding":"gzip"}],
    [200,{"content-length":"262145"}],[200,{"content-length":"n/a"}]]) {
    const count=requests.length;
    const call=literature("任务调度");
    const response=respond(status,extra);
    await assert.rejects(call,/JSON|长度/);
    assert.equal(requests.length,count+1);
    assert(response.destroyed&&requests.at(-1).destroyed);
  }
  for (const data of [Buffer.from("bad"),Buffer.from([0xff,0xaa]),Buffer.from("{}")]){
    const call=literature("材料");
    send(data);
    await assert.rejects(call,/元数据/);
  }
  const partial=literature("材料");
  send(reply([item]),200,{},false);
  await assert.rejects(partial,/中断/);
  const huge=literature("材料");
  const response=respond();
  response.emit("data",Buffer.alloc(256*1024));
  response.emit("data",Buffer.of(1));
  await assert.rejects(huge,/256 KiB/);
  assert(response.destroyed);
});
test("已有取消不发送，接收时可终止，晚到的数据不会重新触发任何请求",async t=>{
  const {requests,respond}=fixture(t);
  const controller=new AbortController();
  const call=literature("时间分片",controller.signal);
  const response=respond();
  response.emit("data",Buffer.from("{"));
  controller.abort();
  response.emit("end");
  await assert.rejects(call,{name:"AbortError"});
  assert(requests[0].destroyed&&response.destroyed);
  assert.equal(getEventListeners(controller.signal,"abort").length,0);
  await assert.rejects(literature("时间分片",controller.signal),{name:"AbortError"});
  assert.equal(requests.length,1);
});
test("超时为整个请求设上限，断开连接并清理监听",async t=>{
  const {requests,respond}=fixture(t);
  let fire;
  t.mock.method(global,"setTimeout",(fn,ms)=>{assert.equal(ms,12000);fire=fn;return undefined});
  const controller=new AbortController();
  const call=literature("磁共振成像",controller.signal);
  const response=respond();
  fire();
  await assert.rejects(call,/超时/);
  assert(requests[0].destroyed&&response.destroyed);
  assert.equal(getEventListeners(controller.signal,"abort").length,0);
});
