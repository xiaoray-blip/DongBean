"use strict";
const {test,before,after}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),{randomUUID}=require("node:crypto");
const temp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(temp,"dongbean-desk-"));
const folder=()=>fs.mkdtempSync(path.join(root,"test-"));
let open,bridge;
before(async()=>{
  await require("./compile-engine.cjs").compile(root);
  // Only the window provider and model replies are replaced. Plans, approval
  // tokens, encryption, worker tests and application lifecycle remain real.
  const uid="selected-now",field="visible-edit";
  const windows=require(path.join(root,"windowsV5.cjs"));
  windows.createWindows=()=>{
    const item={id:uid,title:"测试",pid:99,app:"example.exe"};
    let actions=[],text="";
    return {
      list:async()=>[item],
      grant:async(id,a)=>{actions=a;return {...item,actions}},
      inspect:async()=>({...item,actions,controls:[{id:field,type:"Edit",name:"输入框",actions}]}),
      prepare:async r=>{
        assert(r.control===field&&r.window===uid&&actions.includes(r.action));
        return {preview:{...item,...r},run:async()=>{
          if(r.action==="read")return {text};
          text=r.text;return {done:true};
        }};
      },revoke(){actions=[]},close(){actions=[]}
    };
  };
  bridge=require(path.join(root,"continuityV3.cjs"));
  const connect=bridge.connect;
  bridge.connect=opts=>connect({...opts,ask:opts.options.reply});
  open=require(path.join(root,"engine.cjs")).openEngine;
});
after(()=>{
  assert.equal(fs.realpathSync.native(root),root);
  assert.equal(path.dirname(root),temp);
  assert.match(path.basename(root),/^dongbean-desk-[\w-]{6}$/);
  fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:100});
});
function host(t,opts={}){
  const vault={directory:folder(),password:randomUUID()};
  let h,answer=[],calls=[];
  const reply=async (s,q,privateMode)=>{assert(privateMode);calls.push([s,q]);assert(answer.length);return answer.shift()};
  function restart(){h?.close();h=open({vault,reply,...opts})}
  restart();t.after(()=>h.close());
  const run=(op,extra={})=>h.dispatch({op,...extra});
  const confirm=proposal=>{assert(proposal.token);return run("confirm",{token:proposal.token})};
  const accept=async(op,extra)=>confirm(await run(op,extra));
  async function grant(actions=["read","write"]){
    const [{id}]=await run("windowList",{pid:99});
    await accept("windowGrant",{id,actions});
    const [c]=(await run("windowInspect",{id})).controls;
    return {window:id,control:c.id};
  }
  return {restart,answer,calls,run,accept,confirm,grant};
}
const app={v:1,version:1,stateful:false,name:"标识规范化",steps:[{kind:"upper"}],tests:[{input:"ok",expected:"OK"}]};
test("默认关闭，隐私模式、跨会话、非授权动作、越权参数都不生效",async t=>{
  await assert.rejects(host(t).run("windowList"),/授权/);
  const h=host(t,{desktop:true});
  await assert.rejects(h.run("windowList",{private:true}),/隐私/);
  const target=await h.grant(["read"]);
  await assert.rejects(h.run("windowAction",{...target,action:"write",text:"not allowed"}));
  await assert.rejects(h.run("windowAction",{...target,action:"read",keys:"x"}));
  await assert.rejects(h.run("windowList",{pid:-1}));
  h.restart();
  await assert.rejects(h.run("windowInspect",{id:target.window}));
});
test("读取、传递及写回均需确认，取消系统审批、撤权和停止中断操作",async t=>{
  let allow=true;
  const h=host(t,{desktop:true,approveDesktop:async()=>allow});
  const target=await h.grant();
  const read=async()=>(await h.accept("windowAction",{...target,action:"read"})).text;
  const write=text=>h.accept("windowAction",{...target,action:"write",text});
  await write("fx-03");allow=false;
  await assert.rejects(write("blocked"),/取消/);allow=true;
  assert.equal(await read(),"fx-03");
  const task={source:target,to:target,steps:["upper"]};
  const prepared=await h.accept("desktopTransfer",task);
  assert.equal(prepared.preview.text,"FX-03");
  await h.run("discard");await assert.rejects(h.confirm(prepared));assert.equal(await read(),"fx-03");
  await h.confirm(await h.accept("desktopTransfer",task));
  assert.equal(await read(),"FX-03");
  const late=await h.run("windowAction",{...target,action:"write",text:"NO"});
  await h.run("windowRevoke",{id:target.window});
  await assert.rejects(h.confirm(late));await assert.rejects(read());
  await h.grant();await h.run("stop");await assert.rejects(read());
});
test("系统框仍在等待时撤权，所有窗口失效，晚来的同意无效",async t=>{
  let release,entered;
  const pending=new Promise(r=>{entered=r});
  const h=host(t,{desktop:true,approveDesktop:async kind=>{
    if(kind!=="windowAction")return true;
    entered();return new Promise(r=>{release=r});
  }});
  const target=await h.grant();
  const delayed=h.accept("windowAction",{...target,action:"write",text:"取消交付"});
  await pending;
  const answer=await h.run("windowRevoke",{id:target.window});
  assert(answer.revoked&&answer.allWindows&&answer.workStopped);
  release(true);await assert.rejects(delayed);
  await assert.rejects(h.run("windowInspect",{id:target.window}));
});
test("自然语言只能选择提供的动作或工具，不能写入模型自拟文本、读原文或选择路径",async t=>{
  const h=host(t,{desktop:true});
  const target=await h.grant();
  const req={window:target.window,goal:"写入文字",text:"SOURCE-997"};
  for(const result of ['{"choice":2,"text":"other"}','{"choice":3}','bad']){
    h.answer.push(result);await assert.rejects(h.run("assistWindow",req));
  }
  h.answer.push('{"choice":2}');
  const ready=await h.run("assistWindow",req);
  assert.equal(ready.preview.text,"SOURCE-997");
  await h.confirm(ready);
  const {id}=await h.accept("importSoftware",{app});
  const task={source:target,goal:"规范化名称",choices:[id]};
  for(const reply of [{tools:[2],outputs:[]},{tools:[1],outputs:["sheet"]},{tools:[],outputs:[],write:true}]){
    h.answer.push(JSON.stringify(reply));await assert.rejects(h.run("assistTransfer",task));
  }
  h.answer.push('{"tools":[1],"outputs":[]}');
  const source=await h.accept("assistTransfer",task);assert.equal(source.kind,"windowRead");
  const plan=await h.confirm(source);assert.equal(plan.kind,"desktopTransfer");
  assert.equal((await h.confirm(plan)).text,"SOURCE-997");
  assert(!JSON.stringify(h.calls).includes("SOURCE-997"));
});
test("只学习经允许的已完成步骤，跨重启试制、试用、安装及清除",async t=>{
  const h=host(t);
  const task={source:{text:" Secret-sample-002 \na\nA\n\n"},steps:["clean","upper","unique","sort"]};
  await assert.rejects(h.run("practicePolicy",{enabled:true}));
  await h.accept("settings",{learn:true});
  await h.accept("practicePolicy",{enabled:true,rounds:2});
  for(let i=0;i<2;i++)await h.accept("desktopTransfer",task);
  await h.run("desktopTransfer",task);await h.run("discard");
  assert.equal((await h.run("practice")).items[0].count,2);
  h.restart();assert((await h.run("tick")).idle);
  await h.accept("desktopTransfer",task);
  h.answer.push(JSON.stringify({steps:task.steps}));
  const made=await h.run("tick");
  assert.equal(made.origin,"model");
  assert(!JSON.stringify(h.calls).includes("sample-002"));
  assert(!JSON.stringify(await h.run("practiceInfo",{id:made.draft})).includes("sample-002"));
  assert.equal((await h.run("tryPractice",{id:made.draft,text:" z\nA\nZ\n"})).text,"A\nZ");
  assert.equal((await h.run("software")).apps.length,0);
  const installed=await h.accept("adoptPractice",{id:made.draft});
  assert.equal((await h.accept("desktopTransfer",{source:task.source,software:[installed.id]})).text,"A\nSECRET-SAMPLE-002");
  await h.accept("desktopTransfer",task);
  await h.accept("eraseHabits");
  assert.deepEqual(await h.run("practice"),{budget:0,items:[]});
});
test("批准的示范留一例独立验证，跨重启和升级仍然只保留本机",async t=>{
  const h=host(t,{sync:{directory:folder(),password:randomUUID()}});
  await h.accept("syncLink",{groups:["apps"]});
  let lesson;
  for(const text of ["A","B","HOLDOUT-865"]){
    const {ref}=await h.accept("desktopTransfer",{source:{text}});
    const req={name:"实验",id:lesson?.id,expected:text.toLowerCase(),ref};
    lesson=await h.accept("showWork",req);
    await assert.rejects(h.run("showWork",req));
  }
  h.restart();h.answer.push('{"steps":["lower"]}');
  const draft=await h.run("tick");
  assert(!JSON.stringify(h.calls).includes("HOLDOUT-865"));
  assert(draft.localOnly);
  const {id}=await h.accept("adoptPractice",{id:draft.draft});
  const first=await h.run("softwareInfo",{id});
  await h.accept("importSoftware",{id,app:{...first.app,version:2}});
  assert((await h.run("softwareInfo",{id})).localOnly);
  assert.deepEqual((await h.run("syncNow")).sent,[]);
  await h.accept("rollbackSoftware",{id});assert.deepEqual((await h.run("syncNow")).sent,[]);
  const x=await h.accept("desktopTransfer",{source:{text:"password=bad"}});
  assert.equal(x.ref,undefined);
});
test("连续使用两个已安装工具自动识别组合，独立复算，变更组件后拒绝旧草稿",async t=>{
  const h=host(t);
  await h.accept("settings",{learn:true});
  await h.accept("practicePolicy",{enabled:true,rounds:2});
  const first=await h.accept("importSoftware",{app});
  const next=await h.accept("importSoftware",{app:{...app,name:"逐行整理",steps:[{kind:"clean"}],tests:[{input:" a ",expected:"a"}]}});
  for(const text of [" a1 "," b2 "," c3 "]){
    const out=await h.accept("useSoftware",{id:first.id,text});
    await h.accept("useSoftware",{id:next.id,text:out.text});
  }
  h.restart();
  const job=await h.run("tick");
  assert.equal(job.origin,"composition");assert(job.localOnly&&job.passed>=3);
  assert.equal((await h.run("tryPractice",{id:job.draft,text:" go "})).text,"GO");
  await h.accept("disableSoftware",{id:first.id});
  await assert.rejects(h.run("adoptPractice",{id:job.draft}),/停用/);
  assert.equal(h.calls.length,0);
});
test("保存工作流不会携带内容、执行许可或旧输入，工具变化后必须复核",async t=>{
  const h=host(t);
  const {id}=await h.accept("importSoftware",{app});
  const transfer=await h.accept("desktopTransfer",{source:{text:"case-private-1"},software:[id],steps:["trim"]});
  const saved=await h.accept("saveDeskRecipe",{ticket:transfer.ticket,name:"处理工单"});
  h.restart();
  assert(!JSON.stringify(await h.run("deskRecipes")).includes("private-1"));
  const task={id:saved.id,source:{text:" new-input "}};
  await assert.rejects(h.run("runDeskRecipe",{...task,write:true}));
  assert.equal((await h.accept("runDeskRecipe",task)).text,"NEW-INPUT");
  await h.accept("importSoftware",{id,app:{...app,version:2}});
  await assert.rejects(h.run("runDeskRecipe",task),/更新/);
  await h.accept("removeDeskRecipe",{id:saved.id});
  assert.deepEqual(await h.run("deskRecipes"),[]);
});
test("文件预览失效、私有状态软件、恶意步骤、未授权输出拒绝且不留报告",async t=>{
  const directory=folder(),file=path.join(directory,"例子.txt");
  fs.writeFileSync(file,"new");
  const h=host(t,{handoff:{directory,inputs:["例子.txt"],write:true}});
  const source={file:"例子.txt"};
  const p=await h.run("desktopTransfer",{source,steps:["upper"],formats:["json"],write:true,keep:true});
  fs.writeFileSync(file,"changed");
  await assert.rejects(h.confirm(p),/改变/);
  assert.equal((await h.run("status")).resources.length,0);
  const {id}=await h.accept("importSoftware",{app:{...app,stateful:true,steps:[{kind:"store"}],tests:[{input:"a",expected:"a",expectedState:"a"}]}});
  for(const bad of [{software:[id]},{source:{file:"no.txt"}},{steps:["shell"]},{programs:["chart"]},{keep:true,to:{window:"x",control:"f"}}])
    await assert.rejects(h.run("desktopTransfer",{source,...bad}));
  assert.deepEqual(fs.readdirSync(directory),["例子.txt"]);
});
