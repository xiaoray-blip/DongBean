"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const marker="MEMORY_ONLY_DEMO_42";

function renderModule(file,window,imports={}){
  const output=buildSync({entryPoints:[resolve(__dirname,"../src",file)],platform:"node",format:"cjs",
    write:false,jsx:"automatic"}).outputFiles[0].text;
  const app={exports:{}};
  new Function("module","exports","require","window","requestAnimationFrame",output)(
    app,app.exports,key=>Object.hasOwn(imports,key)?imports[key]:require(key),window,()=>{});
  return app.exports;
}

function conversation(view){
  return renderModule("platform/help/conversation.ts",{dongBeanEngine:{}},{
    "../../lib/store":{loadState:()=>({privacyMode:view.private})},
    "../engineGateway":{invokeBackendEngine:async(op,args)=>{
      assert.equal(op,"ask");view.sent.push(args);return view.answer;
    }}
  });
}

test("旧宿主的记忆记录只用于当轮，暂停后不进入下一条问题",async()=>{
  const output=buildSync({stdin:{resolveDir:resolve(__dirname,"../src"),contents:[
    'export {createCore} from "./lib/coreV2";','export {askQuestion} from "./platform/help/conversation";'
  ].join("\n")},bundle:true,platform:"node",format:"cjs",write:false,external:["*?worker&inline"],
    define:{"import.meta.env":"{}"}}).outputFiles[0].text;
  const app={exports:{}},payloads=[];
  let calls=0;
  const window={dongBeanEngine:{dispatch:async req=>{
    payloads.push(req);
    const res=await core.dispatch(req);
    if(payloads.length===1)assert.equal(res.used.length,1);
    return res;
  }}};
  new Function("module","require","window","localStorage",output)(app,require,window,{getItem(){return null}});
  const {askQuestion,createCore}=app.exports;
  const core=createCore({ask:async(system,user)=>{
    calls++;
    if(calls===1){assert.ok(system.includes(marker));return marker;}
    assert.ok(!system.includes(marker));
    assert.ok(!user.includes(marker));
    return "done";
  }});
  const confirm=async req=>core.dispatch({op:"confirm",token:(await core.dispatch(req)).token});
  await confirm({op:"settings",memory:true});
  await confirm({op:"remember",text:"纸鹤工程备注是 "+marker});
  const first=await askQuestion("haven",[],{role:"user",content:"纸鹤工程备注是什么"},"");
  assert.equal(first[1].content,marker);
  assert.ok(first.every(m=>m.localOnly));
  assert.ok(!first[1].memory);
  await confirm({op:"settings",memory:false});
  await askQuestion("haven",first,{role:"user",content:"下一题"},"");
  assert.equal(calls,2);
  assert.deepEqual(payloads[1].history,[]);
});

test("帮助只续传普通问答，保留偏好标签和历史长度上限",async()=>{
  const view={sent:[],private:false};
  const {askQuestion,conversationHistory}=conversation(view);
  let turns=[];
  async function next(query,answer={},clip=""){
    view.answer={response:"public reply",used:[],...answer};
    turns=await askQuestion("haven",turns,{role:"user",content:query},clip);
    return view.sent.at(-1);
  }
  const visible=["public","public reply"];
  await next("public");
  for(const flags of [{localOnly:true},{used:["id"]},{used:"invalid"},{memoryUsed:true},
    {via:"preference",memoryUsed:true},{via:"software"},{via:"calculation"},{via:"correction"}]){
    const sent=await next(marker,{...flags,response:marker});
    assert.deepEqual(sent.history.map(m=>m.content),visible);
    assert.ok(turns.slice(-2).every(m=>m.localOnly));
    if(flags.memoryUsed)assert.equal(turns.at(-1).memory,flags.via==="preference"?"来自本机偏好":"已参考本机偏好");
  }
  await next("clip",{},"attached");
  assert.ok(turns.slice(-2).every(m=>m.localOnly));
  view.private=true;
  assert.deepEqual((await next("private")).history,[]);
  assert.equal(view.sent.at(-1).private,true);
  assert.ok(turns.slice(-2).every(m=>m.localOnly&&!m.reviewId));
  view.private=false;
  assert.deepEqual((await next("continue")).history,[]);
  const legacy=[{role:"user",content:marker},{role:"assistant",content:marker,used:1},
    {role:"user",content:marker,clipped:true},{role:"assistant",content:marker}];
  assert.deepEqual(conversationHistory(legacy,650),[]);
  const messages=Array.from({length:8},(_,i)=>({role:i%2?"assistant":"user",
    content:String(i).repeat(700),reviewId:"no"}));
  for(const limit of [220,480,650]){
    const history=conversationHistory(messages,limit);
    assert.equal(history.length,6);
    assert.deepEqual(history[0],{role:"user",content:"2".repeat(limit)});
    assert.ok(history.every(m=>m.content.length===limit));
  }
});

test("引擎对已核准的本机纠正标记 localOnly，外部路由只见当轮可用资料",async t=>{
  const {openEngine}=require("../release/engine/engine.cjs"),received=[];
  const app=openEngine({routeModel:async request=>{received.push(request);return "ordinary";}});
  t.after(()=>app.close());
  const run=(op,data)=>app.dispatch({op,...data});
  const approve=async(op,data)=>run("confirm",{token:(await run(op,data)).token});
  await approve("settings",{learn:true,level:3});
  await approve("settings",{memory:true});
  const question="纸船研究第一步是什么？",answer="检查纸船尺寸。";
  await approve("correction",{question,answer});
  const local=await run("ask",{text:question});
  assert.equal(local.via,"correction");
  assert.equal(local.localOnly,true);
  assert.ok(!local.memoryUsed);
  assert.equal(received.length,0);
  await approve("remember",{text:"纸鹤工程备注是 "+marker});
  const external=await run("ask",{text:"纸鹤工程备注是什么"});
  assert.deepEqual(external.used,[]);
  assert.ok(!external.localOnly);
  assert.equal(received.length,1);
  assert.ok(!JSON.stringify(received).includes(marker));
  assert.equal((await run("runtime")).running,false);
});

// Execute the component's own event handlers with React-shaped state cells,
// retaining state across renders without a browser or microphone.
function partner(){
  const view={sent:[],private:false,notices:[]},cells=[];
  let cursor=0;
  const state=init=>{
    const i=cursor++;
    if(!(i in cells))cells[i]=typeof init==="function"?init():init;
    return [cells[i],v=>{cells[i]=typeof v==="function"?v(cells[i]):v;}];
  };
  const window={setInterval:()=>0,clearInterval(){},dongBeanEngine:{dispatch:async req=>{
    assert.deepEqual(req,{op:"voice",action:"start"});
    return "暂时不要执行";
  }}};
  const {Partner36}=renderModule("space/Partner36.tsx",window,{
    "../platform/help/useAnswerWait":renderModule("platform/help/useAnswerWait.ts",window,{
      "../answerQueue":renderModule("platform/answerQueue.ts",window),
      "react":{useEffect(){},useState:state,useRef:v=>state({current:v})[0]}
    }),
    "react":{useEffect(){},useState:state,useRef:v=>state({current:v})[0]},
    "../en/tr":{tr:zh=>zh},
    "../platform/personalSpace":{loadAppearance:()=>({})},
    "../platform/beanLook":{},"../components/LiveCompanion":{},"../components/FeedbackActions":{},
    "../platform/help/BaseWarmup":{BaseWarmup:()=>null},"../lib/memory22":{},"./partner36.css":{},
    "../lib/identity":{readIdentity:()=>({frame:"hidden",personality:"p",interest:"i"}),
      personalities:{p:["test"]},interests:{i:["test"]}},
    "../lib/unifiedFeedback":{feedbackHost:()=>!view.private,feedback:async()=>view.permission?view.permission():{enabled:false}},
    "../platform/help/conversation":conversation(view)
  });
  function render(){
    cursor=0;
    const tree=Partner36({send:async(op,args)=>{
      assert.equal(op,"ask");view.sent.push(args);return view.answer;
    },notice:m=>view.notices.push(m),busy:false,selection:"选段",status:{memory:true}});
    const rows=[];
    function visit(node){
      if(Array.isArray(node))return node.forEach(visit);
      if(!node?.props)return;
      rows.push(node);visit(node.props.children);
    }
    visit(tree);
    return rows;
  }
  const find=predicate=>render().find(predicate)?.props;
  const input=()=>find(node=>node.type==="textarea");
  const button=name=>find(node=>node.type==="button"&&(node.props.children===name||node.props.className===name));
  const edit=value=>input().onChange({target:{value}});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  async function ask(text,flags={}){
    edit(text);
    view.answer={response:"answer",...flags};
    assert.equal(button("发送").disabled,false);
    button("发送").onClick();
    await flush();
    return view.sent.at(-1);
  }
  return {view,render,find,input,button,edit,ask,flush};
}

test("伙伴先显示完整答复，评价权限未返回时可继续下一问，迟到授权不附到另一条",async()=>{
  const {view,ask,render,button,edit,flush}=partner();
  const permission=Promise.withResolvers();
  let checked=0;
  view.permission=()=>{checked++;return permission.promise};
  try{
    await ask("one",{response:"answer one",reviewId:"older-answer"});
    assert.equal(checked,1);
    assert.ok(JSON.stringify(render()).includes("answer one"));
    edit("two");
    assert.equal(button("发送").disabled,false);
    view.permission=()=>({enabled:true});
    await ask("two",{response:"answer two",reviewId:"current-answer"});
    permission.resolve({enabled:true});await flush();
    const tree=JSON.stringify(render());
    assert.ok(tree.includes("answer two")&&tree.includes("current-answer"));
    assert.ok(!tree.includes("older-answer"));
  }finally{permission.resolve({enabled:false})}
});

test("伙伴评价权限等待期间转入私密会话，不能继续显示本轮评价入口",async()=>{
  const {view,ask,render,flush}=partner();
  const permission=Promise.withResolvers();
  view.permission=()=>permission.promise;
  await ask("one",{reviewId:"review-outdated"});
  view.private=true;permission.resolve({enabled:true});await flush();
  assert.ok(!JSON.stringify(render()).includes("review-outdated"));
});

test("伙伴对话保留可见的本机记录计数，下一轮不带相关问题、回答或标识",async()=>{
  const {view,button,ask,render}=partner();
  await ask("public",{used:[]});
  await ask(marker,{used:["notebook-id"],response:marker});
  const shown=JSON.stringify(render());
  assert.ok(shown.includes(marker)&&shown.includes("条本机记录"));
  assert.ok(!shown.includes("notebook-id")&&!shown.includes("已参考本机偏好"));
  const visible=[{role:"user",content:"public"},{role:"assistant",content:"answer"}];
  const next=await ask("host marker",{localOnly:true});
  assert.deepEqual(next.history,visible);
  button("附上选段").onClick();
  assert.equal((await ask("excerpt")).excerpt,"选段");
  const prefs=await ask("prefs",{memoryUsed:true});
  assert.deepEqual(prefs.history,visible);
  assert.ok(JSON.stringify(render()).includes("已参考本机偏好"));
  view.private=true;
  assert.deepEqual((await ask("private")).history,[]);
  view.private=false;
  assert.deepEqual((await ask("later")).history,visible);
  assert.equal(view.notices.length,0);
});

test("伙伴语音超长时全文仍可编辑，按钮和回车都不能提交前缀",async()=>{
  const {view,edit,input,button,find,flush,ask}=partner();
  const original="甲".repeat(3999);
  edit(original);
  button("p36-mic").onClick();
  await flush();
  assert.equal(input().value,original+"暂时不要执行");
  assert.equal(input().disabled,false);
  assert.ok(find(x=>x.props.role==="alert"));
  for(const key of ["发送","设计空间","p36-mic"])assert.equal(button(key).disabled,true);
  input().onKeyDown({key:"Enter",nativeEvent:{},preventDefault(){}});
  await flush();
  assert.equal(view.sent.length,0);
  assert.equal((await ask("暂时不要执行")).text,"暂时不要执行");
});


test("旧网页助手只保留合格对话的标题和消息，两个路由都只接受筛选后的正文",async()=>{
  const values=new Map(),data={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const output=buildSync({stdin:{resolveDir:resolve(__dirname,"../src"),contents:[
    'export * from "./lib/assistantThreads";','export {sendAssistantMessage} from "./lib/assistantAgent";'
  ].join("\n")},bundle:true,platform:"node",format:"cjs",write:false,
    external:["./serverConfig","./browsePoolService"],define:{"import.meta.env":"{}"}}).outputFiles[0].text;
  const app={exports:{}},requests=[];
  let remote=false,answer={response:marker,used:["private-id"]};
  const imports={
    "./browsePoolService":{browsePoolApiBase:()=>"mock-only"},
    "./serverConfig":{getServerConfigSync:()=>remote?{serverMode:"remote",remoteBaseUrl:"mock-only"}:{},getBrowseApiKey:()=>null}
  };
  const window={dongBeanEngine:{dispatch:async req=>{requests.push(req);return answer;}}};
  const capture=async(_,request)=>{
    requests.push(JSON.parse(request.body));
    return {json:async()=>({ok:true,reply:"done"})};
  };
  new Function("module","require","window","localStorage","fetch",output)(
    app,key=>imports[key]||require(key),window,data,capture);
  const {createNewAssistantThread,saveAssistantThreads,loadAssistantThreads,
    sendAssistantMessage,buildCompactLlmHistory}=app.exports;
  const thread=createNewAssistantThread();
  const input={message:"纸船实验如何安排",history:[],shareHistory:true,
    pageContext:{title:"",description:"",url:"",headings:[],skeleton:""},activePlugins:[]};
  const local=await sendAssistantMessage(input);
  assert.equal(local.localOnly,true);
  assert.ok(!local.memoryUsed&&!JSON.stringify(local).includes("private-id"));
  const hidden=[{id:"u",role:"user",content:marker},{id:"e",role:"assistant",isError:true,content:"error"},
    {id:"a",role:"assistant",content:local.reply,localOnly:local.localOnly}];
  thread.messages.push(...hidden);
  saveAssistantThreads([thread]);
  assert.deepEqual(loadAssistantThreads(),[]);
  const safe=[{role:"user",content:"visible question"},{role:"assistant",content:"visible answer"}];
  thread.messages.push(...safe.map((row,id)=>({...row,id:String(id)})));
  saveAssistantThreads([thread]);
  const saved=loadAssistantThreads();
  assert.equal(saved.length,1);
  assert.equal(saved[0].title,"visible question");
  assert.ok(!JSON.stringify([...values]).includes(marker));
  assert.deepEqual(buildCompactLlmHistory(thread.messages),safe);
  const long={...thread,messages:[{id:"q",role:"user",content:marker,localOnly:true},
    {id:"a",role:"assistant",content:marker},
    ...Array.from({length:79},(_,i)=>({...safe[i%2],id:String(i)}))]};
  saveAssistantThreads([long]);
  assert.equal(loadAssistantThreads()[0].messages.length,79);
  assert.ok(!JSON.stringify([...values]).includes(marker));
  input.history=thread.messages.slice(1);
  answer={response:"ok",localOnly:true};
  assert.equal((await sendAssistantMessage(input)).localOnly,true);
  assert.deepEqual(requests.at(-1).history,safe);
  answer={response:"ok",memoryUsed:true};
  const prefs=await sendAssistantMessage(input);
  assert.ok(prefs.memoryUsed&&prefs.localOnly);
  const privateReply=await sendAssistantMessage({...input,privateMode:true});
  assert.ok(privateReply.localOnly);
  assert.deepEqual(requests.at(-1).history,[]);
  remote=true;
  assert.equal((await sendAssistantMessage(input)).via,"llm");
  assert.deepEqual(requests.at(-1).history,safe);
  await sendAssistantMessage({...input,shareHistory:false});
  assert.deepEqual(requests.at(-1).history,[]);
});
