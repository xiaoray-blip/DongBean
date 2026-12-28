"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const os=require("node:os"),fs=require("node:fs"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const {randomUUID}=require("node:crypto");
const {compile}=require("./compile-engine.cjs");
const temp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(temp,"dongbean-feedback-"));
const engine=path.join(root,"engine.cjs");
let openEngine;
before(async()=>{await compile(root);({openEngine}=require(engine))});
after(()=>{
  const real=fs.realpathSync.native(root);
  assert.equal(root,real);assert.equal(path.dirname(real),temp);
  assert.match(path.basename(real),/^dongbean-feedback-\w{6}$/);
  fs.rmSync(real,{recursive:true,maxRetries:4,retryDelay:200});
});
function dir(){return fs.mkdtempSync(path.join(root,"test-"))}
function setup(t,extra={}){
  const vault={directory:dir(),password:randomUUID()};
  let host;
  function start(opts={}){host?.close();host=openEngine({vault,...extra,...opts})}
  start();t.after(()=>host.close());
  const run=(op,data)=>host.dispatch({op,...data});
  const approve=async(op,data)=>run("confirm",{token:(await run(op,data)).token});
  return {start,run,approve,vault};
}
test("纠正需本人确认，只对原问题即时生效，验收题不参与回答，擦除后不残留",async t=>{
  const {run,approve,start,vault}=setup(t);
  await approve("settings",{learn:true,level:3});
  const question="实验先做什么？",answer="用样例丙检查输出单位。";
  await assert.rejects(run("correction",{question,answer,private:true}));
  await assert.rejects(run("correction",{feedbackId:randomUUID(),answer}));
  await assert.rejects(run("correction",{question,answer:"包含口令"}));
  const plan=await run("correction",{question,answer});
  assert.equal((await run("growth")).available,0);
  await run("confirm",{token:plan.token});
  await approve("correction",{question:"核对旧题",answer:"检查条件",holdout:true});
  await assert.rejects(run("correction",{question:"核对旧题",answer}));
  await assert.rejects(run("growth",{private:true}));
  start();
  const result=await run("ask",{text:question});
  assert.equal(result.response,answer);assert.equal(result.via,"correction");
  assert.equal((await run("runtime")).running,false);
  assert.equal((await run("growth")).checks,1);
  assert(!JSON.stringify(await run("growth")).includes(answer));
  assert(!fs.readFileSync(path.join(vault.directory,"profile-v3.sqlite")).includes(Buffer.from(answer)));
  await approve("eraseExamples");
  start();
  assert.equal((await run("growth")).examples.length,0);
});
test("训练策略与本机授权位置绑定，切换目录后需重新确认",async t=>{
  const adapterDir=dir(),modelDir=dir(),{start,run,approve}=setup(t,{adapterDir,modelDir});
  await approve("learningPolicy",{enabled:true,rounds:3,threshold:8});
  start();assert.equal((await run("growth")).policy.remaining,3);
  start({adapterDir:dir()});assert.equal((await run("growth")).policy,null);
  await approve("learningPolicy",{enabled:true});
  start({modelDir:dir()});assert.equal((await run("growth")).policy,null);
});
test("识别周一上午的工作习惯，预览批准后按本地时间运行，接续用户复核意见",async t=>{
  const at=(n,h=9)=>new Date(2025,0,6+n,h,0,0,0).getTime();
  let time=at(0);
  const {run,approve,start}=setup(t,{clock:()=>time});
  await approve("settings",{learn:true,level:3});
  await approve("resource",{name:"备忘",text:"测量记录里还缺温度信息。"});
  const ids=(await run("status")).resources.map(x=>x.id);
  await assert.rejects(run("mission",{ids,weekly:"habit"}));
  for(const n of [0,7,14]){
    time=at(n);await run("visit",{app:"study"});
  }
  time=at(15,12);
  const window=(await run("status")).researchWindow;
  assert.deepEqual(window,{days:[1],hour:9,minute:0,support:3});
  await assert.rejects(run("mission",{ids,weekly:{days:[0,7],hour:10}}));
  await assert.rejects(run("mission",{ids,adapted:true}));
  const job=await approve("mission",{ids,weekly:"habit",rounds:2,onChange:true,model:false});
  assert.equal(job.due,at(21));
  await approve("rate",{app:"study",positive:false});
  assert.equal((await run("status")).researchWindow,undefined);
  assert.equal((await run("tick")).idle,true);
  time=at(21);start();
  assert.equal((await run("tick")).due,at(28));
  await approve("reviewMission",{id:job.id,text:"请核查环境变量。"});
  time=at(28);start();
  const finished=await run("tick");
  assert.equal(finished.completed,2);
  assert.match((await run("read",{resource:finished.last.resource})).text,/请核查环境变量/);
  assert.equal((await run("status")).prediction.days,3);
});
test("私有管道解锁，启动参数控制调度和访问范围，口令不进入命令行和响应",()=>{
  const vault=dir(),password=randomUUID();
  const command=[engine,"--vault",vault,"--schedule"];
  const input=[{op:"continuity"},{op:"unlock",password},{op:"continuity",allowPapers:true}].map(r=>JSON.stringify(r)).join("\n")+"\n";
  const r=spawnSync(process.execPath,command,{input,encoding:"utf8",windowsHide:true,timeout:15000});
  assert.equal(r.status,0,r.stderr);
  const rows=r.stdout.trim().split("\n").map(JSON.parse);
  assert.equal(rows[0].ok,false);assert.equal(rows[1].value.unlocked,true);
  assert.equal(rows[2].value.scheduler,true);assert.equal(rows[2].value.online,false);
  assert(!r.stdout.includes(password));
});
test("过期的核心提议不挡住到期研究，也不会意外提交",async t=>{
  let time=Date.now();t.mock.method(Date,"now",()=>time);
  const {run,approve}=setup(t);
  await approve("resource",{name:"来源",text:"核实环境条件。"});
  const ids=(await run("status")).resources.map(x=>x.id);
  await approve("mission",{ids,model:false});
  const p=await run("resource",{name:"不能入库",text:"过期"});
  time=p.until;
  assert.equal((await run("tick")).status,"done");
  await assert.rejects(run("confirm",{token:p.token}));
  assert.equal((await run("status")).resources.length,2);
});

test("同轮和跨轮比较独立指定基准，拒绝重名和分母为零时的比例",async()=>{
  const {researchV3:r}=require(path.join(root,"core.cjs"));
  const one=mean=>({source:"实验",title:"A",mean,count:3,min:10,max:20});
  const b={...one(20),title:"B"};
  const compare={source:"实验",left:"A",right:"B"};
  const changes=r.differences([one(16),b],[one(15),b],compare);
  assert.deepEqual(changes.map(c=>c.percent.toFixed(2)),["-20.00","6.67","0.00"]);
  assert.throws(()=>r.differences([one(15),one(16),b],[],compare));
  assert.equal(r.differences([one(16)],[one(0)])[0].percent,null);
  const pack={measures:[one(16),b],clips:[],changes};
  const audit=await r.audit(pack,"耗时下降 20%",true,async()=>"消耗也下降 16%",new AbortController().signal);
  assert(audit.unverified.some(x=>x.includes("16%")));
  assert(!audit.unverified.some(x=>x.includes("20%")));
});
