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

async function moduleHost(t){
  const f=setup(t),taskId=randomUUID(),events=[],calls=[];
  const cap={id:"host.use.signed",op:"use",label:"文本测试",domain:"tools",available:true,
    input:"lines",output:"lines",permission:"sandbox",description:"只读合成样本",
    ports:[{label:"行列表",type:"lines"}]};
  const original=structuredClone(cap);
  const spare={...structuredClone(cap),id:"host.use.spare",label:"替代"};
  const design={version:1,title:"行测试",summary:"读取各行",
    fields:[{id:"a",label:"输入",type:"textarea",required:true}],
    steps:[{id:"first",op:"local.split",from:["a"],label:"分行"},
      {id:"second",op:cap.id,from:["first"],label:"读取"}],
    views:[{id:"v",label:"行",type:"list",from:"second"}]};
  const inventory=async()=>[cap,spare];
  f.host.feedback=async q=>{events.push(q.event);return {enabled:true,items:[]}};
  f.host.platform={inventory,load:async()=>design,run:async(id,values)=>{calls.push(id);return values[0]}};
  const call=(event,args={})=>f.send({action:"platform",taskId,event,...args});
  const load=()=>call("load",{moduleId:randomUUID()});
  const current=await load();
  const run=(version=current.design.version)=>call("run",{version,inputs:{a:"one\ntwo"}});
  return {...f,cap,spare,original,load,run,calls,events,call,current};
}
test("V1 / V6 同编号能力的端口、标签、用途变化使旧指令失效，后续恢复原元数据也不复活",async t=>{
  for(const mutation of [cap=>cap.ports[0].label="新用途",cap=>cap.description="新说明",cap=>cap.label="更新"]){
    const f=await moduleHost(t);
    mutation(f.cap);
    await assert.rejects(f.run(),/变更|变动|已改变|失效/);
    assert.equal(f.calls.length,0);
    Object.assign(f.cap,structuredClone(f.original));
    await assert.rejects(f.run(),/变更|变动|已改变|失效/);
    const fresh=await f.load();
    assert.equal((await f.run(fresh.design.version)).verified,true);
    assert.deepEqual(f.calls,[f.cap.id]);
  }
});
test("V5 / V7 无关工具升级不影响原指令，私有元数据不进入发布目录",async t=>{
  const f=await moduleHost(t);
  f.spare.label="其他变化";
  f.cap.internalPath="not-for-renderer";
  const listed=await f.call("catalog");
  assert.equal(JSON.stringify(listed).includes("not-for-renderer"),false);
  assert.equal((await f.run()).verified,true);
  assert.deepEqual(f.calls,[f.cap.id]);
});
test("C / H2 运行中换实现、撤销声明或换权限均不交付，也不误记能力失败",async t=>{
  for(const mutation of [f=>f.cap.available=false,f=>f.cap.permission="local",f=>f.cap.ports[0].label="不同",
    f=>f.host.platform.run=async()=>{throw Error("unbound")}]){
    const f=await moduleHost(t);
    f.host.platform.run=async(id,values)=>{f.calls.push(id);mutation(f);return values[0]};
    await assert.rejects(f.run(),/取消|变动|变更|失效/);
    assert.equal(f.calls.length,1);
    assert.equal(f.events.includes("failed"),false);
    assert.equal(f.events.includes("success"),false);
  }
});
test("R0 / I8 非布尔可用标志或伪造的宿主能力描述不得进入执行器",async t=>{
  const f=await moduleHost(t);
  for(const mutation of [{available:1},{ports:[{label:"A",type:"n/a"}]},{label:"x\0"},{description:"x".repeat(5000)}]){
    Object.assign(f.cap,structuredClone(f.original),mutation);
    await assert.rejects(f.load());
    assert.equal(f.calls.length,0);
  }
});
