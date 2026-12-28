"use strict";
const path=require("node:path"),os=require("node:os"),fs=require("node:fs"),assert=require("node:assert/strict");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const dir=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"dongbean-cycle-"));
const vault={directory:dir,password:require("node:crypto").randomUUID()};
let now=Date.now();
const folder=path.join(dir,"handoff");fs.mkdirSync(folder);
const opts={vault,adapterDir:dir,clock:()=>now,handoff:{directory:folder,inputs:["复算.xlsx"],write:true}};
const pairs=values=>values.map(([question,a])=>({question,answer:"今天可以试试："+a+"。"}));
const checks=pairs([["如何锻炼观察力","记下三种云的形状"],["推荐简单的放松方式","听一首短曲"]]);
const a=pairs([["给我一个下雨天可以做的活动","画一幅窗景"],["周末怎么放松","散步十分钟"],["我想学习外语","读一个简短故事"],["如何养成理财的习惯","记一笔支出"],["如何与朋友保持联系","分享最近的趣事"],["怎么培养观察能力","找三片不同形状的叶子"]]);
const b=pairs([["如何练习写作","写一篇短日记"],["怎么亲近自然","观察一只小鸟"],["午休活动有哪些","给植物浇水"],["想学绘画从哪里入手","画一只杯子"],["推荐一项家庭活动","一起做三明治"],["怎样培养音乐兴趣","哼一段旋律"]]);
async function test(){
  let engine=openEngine(opts);
  const run=(op,data={})=>engine.dispatch({op,...data});
  const approve=async(op,data)=>{
    const p=await run(op,data);
    assert(p.token);return run("confirm",{token:p.token});
  };
  try{
    await approve("settings",{learn:true,level:3});
    const question="请用一句话描述我们复核实验的约定。";
    const reply=await run("ask",{text:question});
    assert(reply.feedbackId);
    const answer="先锁定实验条件，然后对齐单位、复算和记录差异。";
    await approve("correction",{feedbackId:reply.feedbackId,answer});
    const learned=await run("ask",{text:question});
    assert.equal(learned.response,answer);assert.equal(learned.via,"correction");
    const hidden=await run("ask",{private:true,text:question});
    assert(!hidden.via&&!hidden.feedbackId);
    await approve("eraseExamples");
    await approve("correction",{samples:checks,holdout:true});
    await approve("correction",{samples:a});
    await approve("learningPolicy",{enabled:true,threshold:6,rounds:2,hours:1});
    engine.close();engine=openEngine(opts);
    const first=await run("tick");
    console.log("round 1",first.summary,JSON.stringify(first.metrics));
    assert.equal(first.selected,"");
    if(!first.approved){
      await assert.rejects(approve("selectModel",{id:first.id}));
      throw Error("First synthetic batch not eligible. Parent unchanged.");
    }
    assert.equal((await run("growth")).policy.awaiting,first.id);
    await approve("selectModel",{id:first.id});
    assert.equal((await run("growth")).policy.enabled,true);
    assert.equal((await run("versions")).selected,first.id);
    await approve("correction",{samples:b});
    assert.equal((await run("tick")).idle,true);
    now+=3600001;
    engine.close();engine=openEngine(opts);
    const second=await run("tick");
    assert.equal((await run("growth")).policy.remaining,0);
    console.log("round 2",second.summary,JSON.stringify(second.metrics));
    assert.equal(second.parent,first.id);assert.equal(second.selected,first.id);
    if(second.approved){
      await approve("selectModel",{id:second.id});
      console.log("reply",(await run("ask",{text:"推荐一种周末活动，用一句话。"})).response.slice(0,80));
      assert.match((await run("runtime")).model,/LoRA/);
      const runs=[["A毫秒","B毫秒"],["15","20"],["17","20"]];
      const data=await run("exchange",{format:"xlsx",title:"同机耗时",text:"",rows:runs});
      fs.writeFileSync(path.join(folder,"复算.xlsx"),Buffer.from(data.base64,"base64"),{flag:"wx"});
      for(let i=0;i<3;i++){
        const when=new Date(now);when.setDate(when.getDate()+7);when.setHours(9,0,0,0);
        now=when.getTime();await run("visit",{app:"study"});
      }
      now+=60000;
      const scheduled=await approve("mission",{files:["复算.xlsx"],formats:["json","docx"],text:"比较两组耗时。",
        compare:{source:"复算.xlsx",left:"A毫秒",right:"B毫秒"},weekly:"habit",adapted:true});
      assert.equal(scheduled.adapter,second.id);assert(scheduled.due>now);
      now=scheduled.due;engine.close();engine=openEngine(opts);
      const report=await run("tick");
      assert.equal(report.status,"done");assert.equal(report.last.changes[0].percent,-20);
      assert.match((await run("runtime")).model,/LoRA/);
      const word=path.join(folder,report.last.receipt.folder,"report.docx");
      const parsed=await run("document",{name:"report.docx",base64:fs.readFileSync(word).toString("base64")});
      assert.match(parsed.text,/-20\.00%/);
      console.log("PASS learned weekly time, selected LoRA, XLSX to Python/SQLite to Word, restart with pending task");
      await approve("selectModel",{id:first.id});
    }else await assert.rejects(approve("selectModel",{id:second.id}));
    assert.equal((await run("versions")).selected,first.id);
    await approve("selectModel",{id:""});
    assert.equal((await run("versions")).selected,"");
    console.log("PASS two lineage rounds; second approved",second.approved,"base restored");
  }finally{engine.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  if(path.dirname(dir)===fs.realpathSync.native(os.tmpdir())&&/^dongbean-cycle-[\w-]{6}$/.test(path.basename(dir))&&
    !fs.lstatSync(dir).isSymbolicLink())fs.rmSync(dir,{recursive:true,maxRetries:4,retryDelay:200});
});
