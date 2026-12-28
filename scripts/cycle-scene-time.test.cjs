"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {buildSync}=require("esbuild");
const source=buildSync({
  entryPoints:[require("node:path").resolve(__dirname,"../src/lib/serviceAgent.ts")],
  bundle:true,platform:"node",format:"cjs",external:["*?worker&inline"],write:false
}).outputFiles[0].text;
const load=new Function("module","require","performance",source);
const list={action:"execute",kind:"create",text:"sample 10\n sample 2 \nsample 2",
  rules:["trim","compact","unique","sort","number"]};
const entries=[
  ["plan",{action:"plan",text:"帮我做一个去重、排序并编号的清单工具"}],
  ["create",list],
  ["compare",{action:"execute",kind:"compare",left:"项目,数值\n甲,7\n乙,4",right:"项目,数值\n甲,7\n丙,3"}],
  ["study",{action:"execute",kind:"study",text:"月球围绕地球公转。月面存在环形山。\n月球反射太阳光。"}],
  ["board",{action:"composeBoard",preset:"custom",recipe:{style:"stack",shapes:["sphere","cone","box"]}}],
  ["resources",{action:"resources",kind:"compare",key:randomUUID(),text:"图表制作 合成占位"}]
];
function layer(t){
  const clock={ms:0,now(){return this.ms}},lib={exports:{}};
  load(lib,require,clock);
  const agent=lib.exports.createServiceAgent();
  t.after(()=>agent.reset());
  const host={id:randomUUID,sensitive:()=>false,guard(){},foreground:()=>true,blocked:()=>false,
    read:async()=>({}),feedback:async()=>({enabled:false,items:[]})};
  return {agent,host,clock,send:req=>agent.handle(req,host)};
}

test("TP1 显式计划、学习、比较、清单、看板、资源发现返回同口径的两个时间目标",async t=>{
  const f=layer(t);
  for(const [name,req] of entries){
    const result=await f.send(req);
    const r=result.serviceTurn;
    assert.ok(r,name);
    assert.equal(r.scene,name);
    assert.equal(r.outcome,"unknown");
    assert.ok(r.firstMs>0&&r.finishMs>r.firstMs);
    assert.equal(r.withinFirst,true);
    assert.equal(r.withinFinish,true);
    assert.equal(r.elapsedMs,0);
    assert.doesNotMatch(JSON.stringify(r),/sample|图表|月球|项目|[0-9a-f]{8}-/);
  }
  await assert.rejects(f.send({...list,serviceTurn:{outcome:"met"}}));
});

test("T6 授权等待计入原时限，超时后不再向模型发送请求，本机经核验的任务仍可交付",async t=>{
  const f=layer(t);
  let auth=0,asks=0;
  f.host.assess=async()=>({identity:"public-test",source:"cloud",budget:2,current:async()=>true,
    authorize:async()=>{auth++;f.clock.ms+=420;return true},
    ask:async()=>{asks++;return "{}"}});
  const answer=await f.send({...list,assist:true});
  assert.equal(auth,1);
  assert.equal(asks,0);
  assert.equal(answer.allocation.mode,"tool");
  assert.equal(answer.result.output,"1. sample 2\n2. sample 10");
  assert.equal(answer.serviceTurn.elapsedMs,420);
  assert.equal(answer.serviceTurn.withinFirst,false);
  assert.equal(answer.serviceTurn.withinFinish,true);
});

test("T5–T7 记忆读取耗尽首次预算时，普通执行和主动帮助均不启动模型探测",async t=>{
  for(const assist of [false,true]){
    const f=layer(t);let assessments=0;
    f.host.feedback=async()=>{f.clock.ms+=500;return {enabled:false,items:[]}};
    f.host.assess=async()=>{assessments++};
    const result=await f.send({...list,assist});
    assert.equal(assessments,0);
    assert.equal(result.allocation.calls,0);
    assert.equal(result.serviceTurn.elapsedMs,500);
    assert.equal(result.serviceTurn.withinFirst,false);
  }
});

test("T5 画布计时从开始验证持续至完成，未通过与取消不能取得完成回执",async t=>{
  const f=layer(t);
  const send=(event,operationId)=>f.send({action:"canvas",event,template:2,operationId});
  const {operationId}=await send("begin");
  f.clock.ms+=1800;
  const result=await send("finish",operationId);
  assert.equal(result.serviceTurn.scene,"canvas");
  assert.equal(result.serviceTurn.elapsedMs,1800);
  assert.equal(result.serviceTurn.withinFinish,false);
  assert.equal((await send("finish",operationId)).serviceTurn,undefined);
  const next=await send("begin");
  assert.equal((await send("cancel",next.operationId)).serviceTurn,undefined);
  assert.equal((await send("finish",next.operationId)).ok,false);
});

test("T9 问答在途时其他场景按前台并发缩短时限，结束后恢复",async t=>{
  const f=layer(t),gate=Promise.withResolvers();
  const sample=()=>f.send(entries[0][1]);
  const before=await sample();
  const running=f.agent.answer(()=>gate.promise,()=>{},false);
  const during=await sample();
  gate.resolve({response:"answer"});
  const answer=await running;
  const after=await sample();
  assert.equal(answer.serviceTurn.scene,"ask");
  assert.ok(during.serviceTurn.firstMs<before.serviceTurn.firstMs);
  assert.equal(after.serviceTurn.firstMs,before.serviceTurn.firstMs);
});

async function responsive(work,ms=900){
  // The injected scene clock controls accounting. This real watchdog
  // prevents an ignored host signal from passing via a late resolution.
  let timer;
  try{return await Promise.race([work,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error("前台仍在等待已过期的宿主操作。")),ms);
  })])}finally{clearTimeout(timer)}
}

test("T6 普通执行不会被失联的记忆和日志阻塞，迟到回执不产生任务票据",async t=>{
  for(const missing of ["suggestions","experience"]){
    const f=layer(t),entered=Promise.withResolvers(),late=Promise.withResolvers();
    const actions=[];
    f.host.feedback=async({action})=>{
      actions.push(action);
      if(action===missing){entered.resolve();return late.promise}
      return {enabled:true,items:[]};
    };
    const reply=f.send(list);
    await responsive(entered.promise);
    const out=await responsive(reply);
    assert.equal(out.result.output,"1. sample 2\n2. sample 10");
    assert.equal(out.session,"");
    late.resolve({enabled:true,items:[]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(actions,missing==="experience"?["suggestions","experience"]:["suggestions"]);
    assert.equal((await f.send(entries[0][1])).serviceTurn.firstMs,330);
  }
});

test("TP0 切换档案立即解除旧记忆、问答与授权等待，宿主迟到不能继续",async t=>{
  for(const path of ["memory","ask","authorization"]){
    const f=layer(t),entered=Promise.withResolvers(),late=Promise.withResolvers();
    const hang=()=>{entered.resolve();return late.promise};
    let sent=0;
    if(path==="memory")f.host.feedback=hang;
    if(path==="authorization")f.host.assess=async()=>({identity:"test-zone",source:"cloud",
      budget:2,current:async()=>true,authorize:hang,ask:async()=>{sent++;return "{}"}});
    const pending=path==="ask"?f.agent.answer(hang,()=>{},false):f.send(list);
    const blocked=assert.rejects(pending,/停止|取消|过期|abort/i);
    await responsive(entered.promise);
    f.agent.reset();
    await responsive(blocked,280);
    late.resolve(true);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(sent,0);
    assert.equal((await f.send(entries[0][1])).serviceTurn.firstMs,330);
  }
});

test("A2 资源快照超时即停止，离开期间旧回调不能接着读取或发起发现",async t=>{
  for(const leave of [true,false]){
    const f=layer(t),late=Promise.withResolvers(),ops=[];
    f.host.read=op=>{ops.push(op);return late.promise};
    f.host.resources={collect:async()=>{ops.push("collect");return {}},reset(){}};
    const req=entries.find(([name])=>name==="resources")[1];
    const stopped=assert.rejects(f.send(req));
    assert.deepEqual(ops,["status"]);
    if(leave)f.agent.leaveResources(req.key);
    await responsive(stopped,leave?200:1200);
    late.resolve({});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(ops,["status"]);
    assert.equal((await f.send(entries[0][1])).serviceTurn.firstMs,330);
  }
});

test("T7 默认资源发现到期只交付公开候选，新请求和离开均可取消忽略信号的宿主",async t=>{
  const req=entries.find(([name])=>name==="resources")[1];
  for(const network of [false,true]){
    const f=layer(t),late=Promise.withResolvers(),entered=Promise.withResolvers();
    let token;
    f.host.resources={collect:async(plan,signal)=>{token=signal;entered.resolve();return late.promise},
      checkpoint:()=>0,reset(){}};
    const work=f.send({...req,network});
    await responsive(entered.promise);
    if(network){
      const blocked=assert.rejects(work);
      f.agent.leaveResources(req.key);
      await responsive(blocked,200);
    }else{
      const result=await responsive(work,1200);
      assert.equal(result.networkError,"timeout");
      assert.ok(result.items.length>0);
      assert.ok(result.items.every(item=>item.source==="public"));
    }
    assert.equal(token.aborted,true);
    late.resolve({index:[{title:"图表制作",url:"https://example.com",detail:"sample"}]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal((await f.send(entries[0][1])).serviceTurn.firstMs,330);
  }
});
