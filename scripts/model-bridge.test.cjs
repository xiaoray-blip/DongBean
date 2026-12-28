"use strict";
// Exercise the real service process, authenticated management API and both
// directions of the inference channel. The only upstream is a local fixture.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const http=require("node:http");
const {randomBytes}=require("node:crypto");
const {openEngine}=require("../release/engine/engine.cjs");
const server=require("../electron/localServer.cjs");

test("Live routing across the desktop process and the web service", {timeout:35000}, async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),"model-ipc-"));
  const requests=[],native=[];
  const mock=http.createServer(async(req,res)=>{
    let raw="";
    for await(const chunk of req) raw+=chunk;
    const {model,messages}=JSON.parse(raw);
    requests.push({url:req.url,auth:req.headers.authorization,model,messages});
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify({choices:[{message:{content:model}}]}));
  });
  await new Promise(resolve=>mock.listen(0,"127.0.0.1",resolve));
  const key=randomBytes(32).toString("hex");
  const info=await server.startLocalServer({execPath:process.execPath,
    serverEntry:path.resolve(__dirname,"../server/server.mjs"),dataDir,
    models:{key,askBuiltin:async (system,user)=>{
      native.push({system,user});
      return JSON.stringify({reply:"native",actions:[]});
    },imageToUrl:()=>"data:image/png;base64,QQ=="}});
  const approve=async()=>false;
  const engine=openEngine({routeModel:(p,s)=>server.routeModel(p,s,approve)});
  t.after(()=>{
    engine.close();server.stopLocalServer();
    mock.closeAllConnections();mock.close();
    fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:4});
  });
  assert.equal(info.ready,true);
  const auth={authorization:"Bearer "+info.apiKey,"content-type":"application/json"};
  const url=info.baseUrl+"/api/v1/llm/routes";
  const post=(body,endpoint=url)=>fetch(endpoint,{method:"POST",headers:auth,body:JSON.stringify(body)});
  const get=async()=> (await fetch(url,{headers:auth})).json();
  assert.equal((await fetch(url)).status,401);
  assert.equal((await fetch(url,{method:"POST",body:"{}"})).status,401);
  const orig=await get();
  assert.equal(orig.revision,0);
  const baseUrl="http://127.0.0.1:"+mock.address().port+"/v1";
  const a={id:"fixture-a",label:"A",baseUrl,model:"fixture-a",apiKey:"synthetic-model-key"};
  const b={id:"fixture-b",label:"B",baseUrl,model:"fixture-b",vision:true};
  assert.equal((await post({profile:a,revision:0},url+"/test")).status,200);
  assert.equal((await get()).revision,0);
  assert.doesNotMatch(JSON.stringify(requests[0].messages),/fixture-question/);
  const first=await (await post({...orig,global:a.id,profiles:[a,b],overrides:{webAssistant:b.id,vision:b.id}})).json();
  assert.equal(first.revision,1);
  assert.doesNotMatch(JSON.stringify(first),/synthetic-model-key/);
  const ask=async extra=>(await engine.dispatch({op:"ask",text:"fixture-question",...extra})).response;
  assert.equal(await ask(),a.model);
  assert.equal(requests.at(-1).auth,"Bearer "+a.apiKey);
  assert.equal(await ask({surface:"webAssistant"}),b.model);
  assert.equal(requests.at(-1).auth,undefined);
  assert.equal(requests.at(-1).url,"/v1/chat/completions");
  const image=await engine.dispatch({op:"vision",width:32,height:32,bgra:Buffer.alloc(4096).toString("base64")});
  assert.equal(image.text,b.model);
  assert.equal(requests.at(-1).messages[1].content[1].type,"image_url");
  const second=await (await post({...first,global:b.id,overrides:{webAssistant:"builtin"}})).json();
  assert.equal(await ask(),b.model);
  const result=await (await post({message:"hello"},info.baseUrl+"/api/v1/agent/chat")).json();
  assert.equal(result.reply,"native");
  assert.equal(native.length,1);
  assert.equal((await post(first)).status,409);
  const remote={...a,id:"fixture-c",baseUrl:"https://demo.example.invalid/v1"};
  const third=await (await post({...second,profiles:[...second.profiles,remote],overrides:{},global:remote.id,allowCloud:true})).json();
  const count=requests.length;
  await assert.rejects(ask(),/取消/);
  await assert.rejects(server.routeModel({engine:"companion",user:"test",system:"test"},new AbortController().signal,
    async()=>{await post({...third,global:a.id}); return true;}),/配置已改变/);
  assert.equal(requests.length,count);
  assert.equal(await ask({surface:"webAssistant"}),a.model);
  const ac=new AbortController();ac.abort();
  await assert.rejects(server.routeModel({engine:"companion"},ac.signal,approve),{name:"AbortError"});
});
