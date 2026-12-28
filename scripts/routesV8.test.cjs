"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createRoutes}=require("../electron/routesV8.cjs");
test("窗口授权和本步预览必须足够覆盖整个辅助进程，临界期不得发出写入",async()=>{
  // Keep the actual grant, preview and spawn path. Use an isolated clock and
  // a synthetic helper so the test never needs a desktop or a real window.
  const {compileFunction}=require("node:vm"),{PassThrough}=require("node:stream");
  const {EventEmitter}=require("node:events");
  const src=require("node:fs").readFileSync(require.resolve("../electron/windowsV5.cjs"),"utf8");
  const id="b".repeat(64),calls=[];
  const replies={
    list:[{app:"editor.exe",pid:20,title:"Synthetic",hwnd:15,identity:"a".repeat(64)}],
    grant:{programKey:"e".repeat(64)},
    inspect:{controls:[{id,type:"Edit",name:"Edit @1,3",actions:["write"]}],page:0,more:false,truncated:false},
    prepare:{stamp:"c".repeat(64)},run:{done:true}
  };
  let startup=0;
  const spawn=()=>{
    now+=startup;
    const child=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();
    child.kill=()=>child.emit("close",1);
    child.stdin.on("data",chunk=>{
      const {op}=JSON.parse(chunk);
      calls.push(op);
      child.stdout.write(JSON.stringify({ok:true,value:replies[op]}));
      child.emit("close",0);
    });
    return child;
  };
  const mod={};
  let now=0;
  compileFunction(src+'\nhelper=()=>"synthetic";',["module","require","Date"])(mod,
    key=>key==="node:child_process"?{spawn}:require(key),{now:()=>now});
  const w=mod.exports.createWindows();
  try{
    const [row]=await w.list();
    await w.grant(row.id,["write"]);
    await w.inspect(row.id);
    const prepare=()=>w.prepare({window:row.id,control:id,action:"write",text:"sample"});
    const early=await prepare();
    now=105000;await early.run(); // 15 seconds left on the preview
    const stale=await prepare();
    now+=108000;
    await assert.rejects(stale.run(),/失效|到期/);
    const slow=await prepare();
    now+=105000;startup=3000;
    await assert.rejects(slow.run(),/失效|到期/);
    startup=0;
    now=870000;
    const late=await prepare();
    now=899000;
    await assert.rejects(late.run(),/失效|到期/);
    assert.equal(calls.filter(x=>x==="run").length,1);
  }finally{w.close()}
});
function host(kit={}){
  const grants=new Map(),catalog=new Map(),audit=[],ran=[],inspection=[];
  const signal=new AbortController().signal;
  const actions=["read","write","invoke","selectText","readGrid","setRange"];
  const check=s=>s.throwIfAborted();
  const requireWindow=(id,action)=>{
    const row=grants.get(id);
    if(!row?.actions.includes(action))throw Error("拒绝本次授权");
    return row;
  };
  function add(id,app,key,controls){
    grants.set(id,{id,app,programKey:key.repeat(64),pid:grants.size+100,title:"禁止保存窗口名称",actions:actions.slice()});
    catalog.set(id,controls);
  }
  const windows={async inspect(id,s,{action,type,page}){
    check(s);inspection.push([id,action,type,page]);
    const all=catalog.get(id).filter(r=>r.actions.includes(action)&&(!type||r.type===type));
    return {...grants.get(id),page,controls:all.slice(page*80,page*80+80),more:all.length>(page+1)*80,truncated:false};
  }};
  const stage=(kind,preview,apply)=>({kind,preview,confirm:()=>apply(signal)});
  const sequence=async (list,s,index,resolve)=>{
    const step=await resolve(index,s);
    return stage("windowAction",step,async signal=>{
      requireWindow(step.window,step.action);ran.push(step);
      if(index+1===list.length)return {completed:list.length};
      return sequence(list,signal,index+1,resolve);
    });
  };
  const config={kit,record:(...args)=>audit.push(args),windows,check,requireWindow,stage,sequence,
    allowed:actions,safeValue:s=>typeof s==="string"&&!s.includes("password"),
    fieldsByAction:{write:"text",selectText:"query",readGrid:"grid",setRange:"value"}};
  const endpoints=createRoutes(config);
  const run=(op,args={})=>endpoints.invoke({op,...args},signal);
  const restore=()=>{add("newA","editor.exe","a",[{id:"newEdit",type:"Edit",name:"Edit [1002] @316,850",actions:["write","read"]}]);
    add("newB","convert.exe","b",[{id:"newButton",type:"Button",name:"计算结果",actions:["invoke"]}])};
  add("oldA","editor.exe","a",[{id:"oldEdit",type:"Edit",name:"Edit [1002] @26,30",actions:["write","read"]}]);
  add("oldB","convert.exe","b",[{id:"oldButton",type:"Button",name:"计算结果",actions:["invoke"]}]);
  const recipe={name:"跨窗口计算",actions:[
    {window:"oldA",control:"oldEdit",action:"write"},
    {window:"oldB",control:"oldButton",action:"invoke"},
    {window:"oldA",control:"oldEdit",action:"read"}
  ]};
  const save=async()=>await (await run("saveWindowRoute",recipe)).confirm();
  const replay=(id,patch)=>run("runWindowRoute",{id,windows:["newA","newB"],values:["写入的新数据"],...patch});
  return {run,recipe,kit,grants,catalog,inspection,audit,ran,save,replay,restore,windows};
}
test("模板不含控件名称、位置、临时编号及权限，重绑定后逐步复验并确认",async()=>{
  const first=host();
  const p=await first.run("saveWindowRoute",first.recipe);
  assert.deepEqual(first.kit.routes,[]);assert.equal(first.ran.length,0);
  const route=await p.confirm();
  assert.deepEqual(route.apps,["editor.exe","convert.exe"]);
  assert.deepEqual(route.steps.map(s=>[s.target,s.slot]),[[0,"text"],[1,null],[0,null]]);
  const second=host(structuredClone(first.kit));second.restore();second.grants.delete("oldA");second.grants.delete("oldB");
  const listed=await second.run("windowRoutes");
  assert.equal(listed.length,1);assert(!JSON.stringify(listed).includes("fingerprint"));
  const a=await second.replay(route.id);
  assert.equal(a.preview.control,"newEdit");assert.equal(a.preview.text,"写入的新数据");
  assert.equal(second.ran.length,0);
  second.catalog.get("newB")[0].id="latestButton";
  const b=await a.confirm();assert.equal(second.ran.length,1);
  assert.equal(b.preview.control,"latestButton");
  const c=await b.confirm();assert.equal(c.preview.action,"read");
  assert.equal((await c.confirm()).completed,3);
  assert.equal(second.ran.length,3);
  assert.doesNotMatch(JSON.stringify([first.kit,second.kit,second.audit]),/\[1002\]|26,30|窗口名称|oldEdit|oldA|newB|计算结果|newEdit|新数据/);
  await (await second.run("removeWindowRoute",{id:route.id})).confirm();
  await assert.rejects(second.replay(route.id));
});
test("缺少参数、额外指令、应用替换、权限撤销与控件标识变化时停止",async()=>{
  const a=host(),{id}=await a.save();a.restore();
  for(const patch of [{values:[]},{values:[42]},{values:["password"]},{values:["x","y"]},{shell:"run"},
    {windows:["newA","newA"]},{windows:["newB","newA"]},{private:true}])await assert.rejects(a.replay(id,patch));
  const grant=a.grants.get("newA");grant.programKey="c".repeat(64);
  await assert.rejects(a.replay(id),/程序/);grant.programKey="a".repeat(64);
  a.catalog.get("newA")[0].name="Edit [1003] @8,9";
  await assert.rejects(a.replay(id),/唯一匹配/);
  a.restore();const pending=await a.replay(id);a.grants.delete("newB");
  await assert.rejects(pending.confirm(),/授权/);assert.equal(a.ran.length,1);
});
test("同名、危险和不可完整枚举的控件不能写入模板或重放",async()=>{
  const a=host(),{id}=await a.save();a.restore();
  a.catalog.get("newA").push({id:"copy",type:"Edit",name:"Edit [1002] @7,6",actions:["write"]});
  await assert.rejects(a.replay(id),/唯一匹配/);
  a.catalog.get("oldB")[0].name="发送";
  await assert.rejects(a.save(),/敏感/);
  const inspect=a.windows.inspect;
  a.windows.inspect=async(...args)=>({...await inspect(...args),truncated:true});
  await assert.rejects(a.replay(id),/完整核对/);
  assert.equal(a.ran.length,0);
});
test("多个分页全部扫描，再回到匹配页，后续页面的重复项同样阻止重放",async()=>{
  const a=host(),{id}=await a.save();a.restore();
  const rows=a.catalog.get("newA");
  for(let i=0;i<80;i++)rows.push({id:"extra"+i,type:"Edit",name:"Edit ["+(1200+i)+"] @2,4",actions:["write"]});
  a.inspection.length=0;
  await a.replay(id);
  assert.deepEqual(a.inspection.map(x=>x[3]),[0,1,0]);
  rows.at(-1).name="Edit [1002] @2,4";
  await assert.rejects(a.replay(id),/唯一匹配/);
});
test("无稳定编号的匿名字段只在唯一时匹配，参数录制和过期授权均被拒绝",async()=>{
  const a=host();
  a.catalog.get("oldA")[0].name="Edit @20,33";
  const {id}=await a.save();a.restore();
  a.catalog.get("newA")[0].name="Edit @40,40";
  await a.replay(id);
  a.catalog.get("newA").push({id:"two",name:"Edit @90,19",type:"Edit",actions:["write"]});
  await assert.rejects(a.replay(id),/唯一/);
  const p=await a.run("saveWindowRoute",a.recipe);
  a.recipe.actions[0].text="不保留";
  await assert.rejects(a.save(),/只接受/);
  a.grants.clear();
  await assert.rejects(p.confirm(),/拒绝/);
});
