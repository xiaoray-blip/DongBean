const assert=require("node:assert/strict");
const {test}=require("node:test");
const path=require("node:path");
const {buildSync}=require("esbuild");
function load(name,window){
  const {outputFiles}=buildSync({
    entryPoints:[path.resolve(__dirname,"../src/lib/"+name+".ts")],
    bundle:true,platform:"node",format:"cjs",write:false
  });
  const module={exports:{}};
  new Function("module","window","crypto",outputFiles[0].text)(module,window,require("node:crypto"));
  return module.exports;
}
function mock(){
  const calls=[];
  let store=null;
  const win={dispatchEvent:()=>{},confirm:()=>true,dongBeanLab:{
    call:async(op,arg)=>{
      calls.push(op);
      if(op==="loadMemory")return store;
      if(op==="saveMemory"){store=structuredClone(arg);return true;}
      throw Error("unexpected "+op);
    }
  }};
  return {calls,win,get:()=>store};
}
const m=load("memory22");
test("记忆默认暂停，只处理主动命令，隐私会话不接触本机档案",async()=>{
  const env=mock();
  const mod=load("memory22",env.win);
  assert.equal(mod.validateMemory(null).enabled,false);
  for(const q of ["我今天学会了折纸","他说：记住我喜欢的语言","不要记住任何事","请你总结并记住网页"]){
    assert.equal(await mod.memoryCommand(q,false),null);
  }
  assert.match(await mod.memoryCommand("请记住我在做音频",true),/隐私/);
  assert.match(await mod.memoryCommand("你记得什么？",true),/隐私/);
  assert.equal(await mod.memoryContext("测试",true),"");
  assert.deepEqual(env.calls,[]);
  env.win.confirm=()=>false;
  await mod.memoryCommand("记住我在做音频",false);
  assert.equal(env.get(),null);
});
test("确认收录后可跨会话按关键词检索、暂停、查看、忘记",async()=>{
  const env=mock();
  const mod=load("memory22",env.win);
  await mod.memoryCommand("请帮我记住，我在整理 CSV 表格。",false);
  await mod.memoryCommand("请记住，我准备完成示例海报",false);
  const next=load("memory22",env.win);
  const answer=await next.memoryContext("csv 表格分析",false);
  assert.match(answer,/CSV/);assert.doesNotMatch(answer,/海报/);
  assert.match(await next.memoryCommand("你记得什么？",false),/共 2 条/);
  await next.mutateMemory(false,b=>({...b,enabled:false}));
  assert.equal(await next.memoryContext("表格",false),"");
  await next.mutateMemory(false,b=>({...b,enabled:true}));
  assert.match(await next.memoryCommand("请忘掉 CSV",false),/移除/);
  assert.equal(await next.memoryContext("表格",false),"");
  assert.equal(env.get().entries.length,1);
});
test("禁用敏感凭据，严格校验迁入的记忆，丢弃额外属性",()=>{
  const book=m.remember(m.emptyMemory(),"我正在做读书报告");
  assert.equal(book.entries[0].kind,"goal");
  for(const value of ["密码 1234","aPI_KEY=abc","Bearer hello","ｔｏｋｅｎ＝abc","A".repeat(361)]){
    assert.throws(()=>m.remember(book,value));
  }
  for(const change of [{version:2},{entries:[null]},{entries:[...book.entries,...book.entries]},
    {entries:[{...book.entries[0],kind:"__proto__"}]},{enabled:1}]){
    assert.throws(()=>m.validateMemory({...book,...change}));
  }
  assert.deepEqual(m.validateMemory({...book,command:"test",entries:[{...book.entries[0],href:"file:///"}]}),book);
});
test("多个主动收录按顺序合并，遇到多项匹配不能擅自删除",async()=>{
  const {win,get}=mock();
  const mod=load("memory22",win);
  await Promise.all(["论文进展 A","论文进展 B","论文进展 A"].map(s=>mod.memoryCommand("记住 "+s,false)));
  assert.equal(get().entries.length,2);
  assert.match(await mod.memoryCommand("忘记论文",false),/暂未删除/);
  assert.equal(get().entries.length,2);
});
test("置顶条目与偏好贯穿后续讨论，敏感记忆不注入私密会话",()=>{
  const book=m.remember(m.remember({...m.emptyMemory(),enabled:true},"我偏好先看图"),"注意口径","fact",undefined,true);
  assert.equal(m.recall(book,"你好")[0].text,"注意口径");
  assert.equal(m.recall(book,"你好").length,2);
  assert.deepEqual(m.recall({...book,enabled:false},"看图"),[]);
});
test("身份档案只接受已知枚举和显式开启的随行角色",()=>{
  const api=load("identity");
  const value=api.readIdentity({hair:"sky",interest:"unknown",rendering:"url",presence:"true",color:"constructor"});
  assert.equal(value.hair,"jade");assert.equal(value.interest,"discover");assert.equal(value.rendering,"live");
  assert.equal(value.presence,false);assert.equal(value.color,"mint");
  assert.match(api.identityPrompt(api.readIdentity({interest:"poet"})),/写生/);
});
