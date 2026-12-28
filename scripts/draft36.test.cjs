const test=require("node:test"), assert=require("node:assert/strict");
const {outputFiles}=require('esbuild').buildSync({entryPoints:['src/lib/draft36.ts'],platform:'node',bundle:true,format:'cjs',write:false});
const mod={exports:{}};new Function('module','require',outputFiles[0].text)(mod,require);
const {asDraft36,timeReply36}=mod.exports;
test("time can be a separate utterance and never launches another tool",()=>{
 assert.deepEqual(timeReply36("改到工作日早上八点半吧"),{day:1,at:"08:30"});
 assert.deepEqual(timeReply36("不固定"),{at:""});
 assert.equal(timeReply36("周六打游戏"),undefined);
 const value=asDraft36("工作日早上八点，先写代码，然后做实验记录");
 assert.deepEqual(value.flows.map(f=>[f.day,f.at,f.steps.map(s=>s.kind)]),[[1,"08:00",["dev","record"]]]);
});
test("a user's own sequence determines the tools and schedule",()=>{
 const a=asDraft36("工作日上午十一点看书，下午四点写代码，周末下棋。");
 assert.deepEqual(a.flows.map(x=>[x.at,x.day,x.steps.map(s=>s.kind)]),[["11:00",1,["library"]],["16:00",1,["dev"]],["",2,["game"]]]);
 const b=asDraft36("晚上八点先看文献，然后写代码，最后整理实验记录");
 assert.equal(b.flows.length,1);
 assert.deepEqual(b.flows[0].steps.map(s=>s.kind),["library","dev","record"]);
 assert.equal(asDraft36("我的密码是something").flows.length,0);
 assert.equal(asDraft36("不太确定").flows.length,0);
 assert.equal(asDraft36("修复我的小提琴").flows[0].steps[0].kind,"");
});
test("keeps personal time without guessing an app or turning a refusal into a routine",()=>{
 const a=asDraft36("周末下午三点半修复我的小提琴，我不想打游戏。");
 assert.equal(a.flows.length,1);
 assert.deepEqual([a.flows[0].at,a.flows[0].day,a.flows[0].steps[0].kind],["15:30",2,""]);
 assert.equal(asDraft36("请保持安静").level,0);
 assert.equal(asDraft36("请保持安静").flows.length,0);
 assert.equal(asDraft36("我不想打游戏").flows.length,0);
});
