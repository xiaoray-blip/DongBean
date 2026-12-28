const assert=require("node:assert/strict");
const {test}=require("node:test");
const {buildSync}=require("esbuild");
const path=require("node:path");
const source=entry=>buildSync({
  entryPoints:[path.resolve(__dirname,"../src/"+entry)],bundle:true,
  write:false,platform:"node",format:"cjs",external:["*?worker&inline"]
}).outputFiles[0].text;

const guest={};
new Function("self","require","__dirname","__filename",source("components/labCodeWorker.ts"))(guest,require,__dirname,__filename);
const mod={exports:{}},forge={exports:{}},win={};
new Function("module","window","crypto",source("lib/growthV2.ts"))(mod,win,require("node:crypto"));
new Function("module",source("lib/forge22.ts"))(forge);
const g=mod.exports,{reviseTool22,parseTool22,describeTool22,compileJob22}=forge.exports;
const sample={
  name:"取整",description:"只演示回归测试",fields:[{label:"值",kind:"lines",value:"3"}],
  code:"return String(Math.floor(Number(input)));",tests:[{input:"2.12",expected:"2"}]
};
const value=reviseTool22("",sample);
const skill={id:"skill-a",at:1000,name:sample.name,value};
const world=()=>({skills:[skill],resources:[],boards:[]});
const signal=()=>new AbortController().signal;
const corrected={...g.addCase(sample,{input:"-2.2",expected:"-2"}),code:"return String(Math.trunc(Number(input)));"};
async function check(text,signal){
  const t=describeTool22(text),results=[];
  for(const row of t.tests){
    signal.throwIfAborted();
    let r;
    guest.postMessage=m=>r=m;
    await guest.onmessage({data:compileJob22(t,[row.input,...t.fields.slice(1).map(f=>f.value)])});
    results.push({expected:row.expected,actual:r.text,pass:r.ok&&r.text===row.expected});
  }
  return {pass:results.length>0&&results.every(r=>r.pass),results};
}

test("工具包只含当前代码、字段与测试，拒绝权限、越界、控制字符和隐藏版本",()=>{
  const shared=g.shareText(reviseTool22(value,{...sample,name:"新工具",code:'throw Error("不能自动运行")'}));
  assert(!shared.includes("Math.floor"));
  assert.equal(g.readShared(shared).name,"新工具");
  for(const patch of [x=>x.url="https://example.test",x=>x.tool.versions=[],
      x=>x.tool.fields[0].invoke="open",x=>x.tool.fields[0].kind="file",
      x=>x.tool.tests[0].run="yes",x=>x.tool.code="a\u202eb",x=>x.format="other"]){
    const raw=JSON.parse(shared);patch(raw);
    assert.throws(()=>g.readShared(JSON.stringify(raw)));
  }
  for(const text of ["abc","x".repeat(100001),"null",'{"__proto__": {}}'])assert.throws(()=>g.readShared(text));
});
test("工具文件须先后两次通过本机路径检查",async()=>{
  let reads=0;
  const file={name:"tool.txt",size:3,arrayBuffer:async()=>{reads++;return new TextEncoder().encode("abc").buffer}};
  await assert.rejects(g.localText(file));assert.equal(reads,0);
  win.dongBeanLab={regularDrop:async()=>false};
  await assert.rejects(g.localText(file));assert.equal(reads,0);
  win.dongBeanLab={regularDrop:async()=>reads===0};
  await assert.rejects(g.localText(file));assert.equal(reads,1);
  win.dongBeanLab={regularDrop:async()=>true};
  assert.equal(await g.localText(file),"abc");
  await assert.rejects(g.localText({...file,name:"abc.exe"}));
});
test("用同一组样例实跑两版 QuickJS。新测试找出旧错误，回退后仍能重新加载改进版",async()=>{
  const w=world();
  const report=await g.compareTools(value,corrected,false,signal(),check);
  assert.equal(report.before.pass,false);assert.equal(report.after.pass,true);
  assert.deepEqual(report.before.results.map(r=>r.actual),["2","-3"]);
  assert.deepEqual(report.after.results.map(r=>r.actual),["2","-2"]);
  const after=g.acceptTool(w,skill,corrected,report);
  const next=after.skills[0];
  assert.equal(next.id,skill.id);assert.equal(w.skills[0].value,value);
  const back=parseTool22(next.value).versions[0].tool;
  assert.deepEqual(back,sample);
  const restored=g.acceptTool(after,next,back,await g.compareTools(next.value,back,true,signal(),check));
  const result=parseTool22(restored.skills[0].value);
  assert.deepEqual(result.tool,sample);assert.deepEqual(result.versions[0].tool,corrected);
  assert.throws(()=>g.acceptTool(after,skill,corrected,report));
  assert.throws(()=>g.acceptTool(w,skill,{...corrected,code:"return 3"},report));
  assert.throws(()=>g.acceptTool({skills:[]},skill,corrected,report));
});
test("失败样例可保存、按技能取回和用于本机修复，失败版不可采用",async()=>{
  const failed={...corrected,code:sample.code};
  const report=await g.compareTools(value,failed,false,signal(),check);
  assert.equal(report.after.pass,false);
  assert.throws(()=>g.acceptTool(world(),skill,failed,report));
  assert.match(g.repairWish("向零取整",failed,report),/"actual":"-3"/);
  const notes=g.checkNotes(skill,report);
  assert.deepEqual(g.failedCases([notes],skill),[{input:"-2.2",expected:"-2"}]);
  assert.deepEqual(g.failedCases([notes],{...skill,id:"another"}),[]);
  assert.deepEqual(g.failedCases([{...notes,text:"broken"}],skill),[]);
  assert(!notes.text.includes("Math.floor"));
});
test("拒绝删除历史测试、空测例集、更改字段、重复样例和已取消的验证",async()=>{
  let count=0;
  const probe=async()=>{count++;throw Error("不得进入沙箱")};
  for(const t of [{...sample,tests:[]},{...sample,tests:[{input:"1",expected:"1"}]},
     {...sample,fields:[{label:"值",kind:"number",value:"11"}]}]){
    await assert.rejects(g.compareTools(value,t,false,signal(),probe));
  }
  const job=new AbortController();job.abort();
  await assert.rejects(g.compareTools(value,sample,false,job.signal,probe));
  assert.equal(count,0);
  assert.throws(()=>g.addCase(sample,sample.tests[0]));
  const first=await g.compareTools("",sample,false,signal(),check);
  assert.equal(g.acceptTool({skills:[]},undefined,sample,first).skills.length,1);
  assert.throws(()=>g.acceptTool(world(),undefined,sample,first));
});
test("重复流程区分步骤，忽略主动取消和只有一次的运行",()=>{
  const fail={source:"第 1 步 · 运行已保存工具 · x",steps:"A → B",output:"bad"};
  const done={source:"完成 · 输入",steps:"B → C",output:"done"};
  const hints=g.repeatedSteps([{id:"b",design:{title:"小工具"},logs:[fail,{...fail,output:"已取消"},fail,
    {...fail,steps:"其他步骤"},done,done,done]}]);
  assert.equal(hints.length,2);assert.equal(hints[0].count,2);assert.equal(hints[1].count,3);
  assert(!JSON.stringify(hints).includes("bad"));
});
test("本机摘录按关键词选段且保留原文位置。文档改变、引用错号或无来源时可见",()=>{
  const rows=[{id:"a",name:"测量",text:"平".repeat(3500)+"🚋 测量 800 周期"},{id:"b",name:"基线",text:"原记录 810 周期"}];
  const clips=g.excerpts(rows,"测量减少了几个周期？");
  assert(clips.length<=6&&clips.some(c=>c.text.includes("800")));
  for(const c of clips){
    const r=rows.find(r=>r.id===c.id);
    assert.equal(r.text.slice(c.start,c.start+c.text.length),c.text);
  }
  const notes={clips,question:"测试",draft:"参看 [S1] 和 [S90]",review:"片段不足"};
  assert.deepEqual(g.citations(notes.draft,clips),{valid:["S1"],unknown:["S90"]});
  const saved=g.studyNotes({resources:rows},notes,"手工核对");
  assert.match(saved.text,/未匹配的编号 S90/);assert.match(saved.text,/原记录 810/);
  assert.throws(()=>g.studyNotes({resources:rows.slice(1)},notes,""));
  assert.throws(()=>g.excerpts([],""));assert.throws(()=>g.excerpts([...rows,...rows],""));
});
test("研究仅向本机两次提交选中摘录，复查包括初稿，用户停止后不继续调用",async()=>{
  const clips=g.excerpts([{id:"s",name:"不可泄露的路径",text:"样本原文"}],"");
  const calls=[],stages=[];
  const ask=async(system,query,privateMode)=>{calls.push({system,query,privateMode});return calls.length===1?"研究初稿":"核查"};
  const result=await g.investigate(clips,"",true,signal(),v=>stages.push(v),ask);
  assert.equal(calls.length,2);
  assert(calls.every(x=>x.privateMode&&x.query.includes("样本原文")&&!x.query.includes("路径")));
  assert(calls[1].query.includes("研究初稿"));assert.equal(result.review,"核查");
  assert.match(calls[0].query,/自主选择/);assert.equal(stages.length,2);
  const job=new AbortController();let ran=0;
  await assert.rejects(g.investigate(clips,"",true,job.signal,()=>{},async()=>{ran++;job.abort();return ""}));
  assert.equal(ran,1);
});
