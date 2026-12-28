const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const path=require("node:path");
const {outputFiles}=buildSync({entryPoints:[path.resolve(__dirname,"../src/lib/routine22.ts")],platform:"node",bundle:true,write:false});
const mod={exports:{}};
new Function("module",outputFiles[0].text)(mod);
const {history22,record22,suggest22}=mod.exports;
const now=new Date(2026,0,10,0,10).getTime(),day=86400000,min=60000;
const visit=(id,age,wide=true)=>({id,at:now-age,wide});
test("过滤已删空间、无效字段、过期和未来记录，仅保留编号、时间与窗口类别",()=>{
  const raw=[null,visit("gone",day),visit("a",31*day),visit("a",-1),visit("a",day,"true"),
    visit("__proto__",day),visit("file:///a",day),{...visit("a",day),caption:"ignored"}];
  assert.deepEqual(history22(raw,["a","__proto__","file:///a"],now),[visit("a",day)]);
  assert.deepEqual(history22({},["a"],now),[]);
  const visits=Array.from({length:100},(_,i)=>visit("a",(99-i)*30*min));
  assert.deepEqual(history22(visits,["a"],now),visits.slice(-80).reverse());
});
test("手动打开连续去重，不修改输入，单次不推荐",()=>{
  const before=[visit("a",5*min)];
  const after=record22(before,"a",1440,now);
  assert.deepEqual(after,[visit("a",0)]);
  assert.deepEqual(before,[visit("a",5*min)]);
  assert.equal(suggest22(after,1440,now),"");
  assert.equal(suggest22([visit("a",min),visit("a",3*min)],1440,now),"");
  assert.deepEqual(record22(before,"a",NaN,now),before);
});
test("跨午夜按本地时段和窗口分别推荐，远离时段不推荐",()=>{
  let history=[];
  for(const days of [2,1]){
    history=record22(history,"a",1440,now-days*day-30*min);
    history=record22(history,"b",500,now-days*day);
  }
  assert.equal(suggest22(history,1280,now),"a");
  assert.equal(suggest22(history,640,now),"b");
  assert.equal(suggest22(history,1280,now+8*60*min),"");
});
test("并列时不改变启动，时间衰减让近期习惯优先",()=>{
  const pair=(id,d)=>[visit(id,d*day),visit(id,(d+1)*day)];
  assert.equal(suggest22([...pair("a",1),...pair("b",1)],1440,now),"");
  assert.equal(suggest22([...pair("a",1),...pair("b",12)],1440,now),"a");
  assert.equal(suggest22(pair("a",28),1440,now),"");
});
