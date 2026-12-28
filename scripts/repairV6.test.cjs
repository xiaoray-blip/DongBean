"use strict";
const {test,before,after}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{randomUUID}=require("node:crypto");
const {compile}=require("./compile-engine.cjs"),seconds=require("./fixtures/seconds-v2.json");
const temp=fs.realpathSync.native(os.tmpdir()),folder=fs.mkdtempSync(path.join(temp,"dongbean-fix-"));
let open;
before(async()=>{
  await compile(folder);
  open=require(path.join(folder,"engine.cjs")).openEngine;
  const bridge=require(path.join(folder,"continuityV3.cjs")),connect=bridge.connect;
  bridge.connect=opts=>connect({...opts,ask:opts.options.answer});
});
after(()=>{
  assert.equal(fs.realpathSync.native(folder),folder);assert.equal(path.dirname(folder),temp);
  assert.match(path.basename(folder),/^dongbean-fix-[\w-]{6}$/);
  fs.rmSync(folder,{recursive:true,maxRetries:5,retryDelay:150});
});
function host(t){
  const calls=[],queue=[],vault={directory:fs.mkdtempSync(path.join(folder,"vault-")),password:randomUUID()};
  let h;
  const restart=()=>{
    h?.close();h=open({vault,answer:async(system,question,local,signal)=>{
      signal.throwIfAborted();assert.equal(local,true);calls.push({system,question});
      assert(queue.length,"Unexpected model call");return queue.shift();
    }});
  };
  restart();t.after(()=>h.close());
  const run=(op,obj)=>h.dispatch({op,...obj});
  const approve=async(op,obj)=>run("confirm",{token:(await run(op,obj)).token});
  const add=async app=>(await approve("importSoftware",{app})).id;
  async function teach(samples,method="local",last){
    for(const [text,expected] of samples){
      const {ref}=await approve("desktopTransfer",{source:{text}});
      last=await approve("showWork",{name:"新工具",method,id:last?.id,ref,expected});
    }
    return last;
  }
  return {run,approve,restart,add,teach,calls,queue};
}
const plan=(...steps)=>JSON.stringify({steps});
test("按明确的字段数修复多项输入单个输出，验证数值范围、缺列、多列和新输入",async t=>{
  const a=host(t),id=await a.add({...seconds,version:1,name:"速率",steps:[{kind:"js",
    code:"const [n,d]=input.split(';').map(Number);return (n/d).toFixed(1);"}],
    tests:[{input:"15;2",expected:"7.5"},{input:"14;7",expected:"2.0"}]});
  const tests=["3;0","-1;2","5;","1","2;3;4","1;x","1e308;0.01"].map(input=>({input,expected:"无效"}));
  const {draft}=await a.approve("softwareFeedback",{id,tests,text:"分号分隔，恰好两个字段且必须是正数，结果必须有限，否则返回字符串“无效”。"});
  a.queue.push(plan("trim"));
  const result=await a.run("tick");
  assert.equal(result.status,"ready");assert(result.checks>=8);
  for(const [text,expected] of [["3;1;7","无效"],["2; -0.001","无效"],["3e307;0.02","无效"],[" 33.5;5","6.7"]])
    assert.equal((await a.run("trialChange",{id:draft,text})).text,expected);
});
const upper={...seconds,version:1,name:"整理",steps:[{kind:"upper"}],tests:[{input:"data1607",expected:"DATA1607"}]};
test("从未通过的第三版自动定位空列和运算后溢出，保留全部旧行为，安装可撤销",async t=>{
  const a=host(t),id=await a.add(seconds);
  const tests=["2,,3","xy_6789","-3","1e308","0.02,"].map(input=>({input,expected:"输入无效"}));
  tests.push({input:"0, 0.005",expected:"0,5"});
  const {draft}=await a.approve("softwareFeedback",{id,tests,text:"对非负数列表作原有转换，空列、负数、非数字或最终结果非有限时返回整个字符串“输入无效”。"});
  a.restart();
  a.queue.push(plan("js"),"function transform(input){const parts=input.split(',').map(x=>x.trim());for(const part of parts){if(!part)continue;if(!Number.isFinite(Number(part))||Number(part)<0)return '输入无效'}return parts.map(x=>Number(x)*1000).join(',')}");
  const {trace,status,passed,checks}=await a.run("tick");
  assert.equal(status,"ready");assert.equal(passed,11);assert(checks>=8);
  assert.deepEqual(trace.map(r=>r.strategy),["baseline","model","validation"]);
  assert(trace[1].faults.includes("empty")&&trace[1].faults.includes("overflow"));
  assert.equal(trace[2].passed,11+checks);assert.equal(trace[2].regressions,0);
  assert.doesNotMatch(JSON.stringify([trace,a.calls]),/xy_6789|2,,3|0\.005|1e308/);
  assert.equal((await a.run("softwareInfo",{id})).app.version,2);
  for(const [text,result] of [["0.002,0","2,0"],[".25, 3e306","输入无效"],["3, \t,4","输入无效"],["1e-1,4","100,4000"]])
    assert.equal((await a.run("trialChange",{id:draft,text})).text,result);
  a.restart();
  const final=await a.run("acceptChange",{id:draft});
  assert.equal(final.preview.extraProof.passed,checks);
  await a.run("confirm",{token:final.token});a.restart();
  assert.deepEqual((await a.run("softwareInfo",{id})).app.tests,[...seconds.tests,...tests]);
  assert.equal((await a.run("repairReport",{id})).installed[0].strategy,"validation");
  await assert.rejects(a.run("repairReport",{id,private:true}));
  await a.approve("forgetRepairs",{id});assert.equal((await a.run("repairReport")).installed.length,0);
  assert.equal((await a.approve("rollbackSoftware",{id})).version,2);
});
test("不绑定秒、逗号、倍率或错误文案。分号、三倍与有符号数",async t=>{
  const a=host(t),id=await a.add({...seconds,name:"电流增益",steps:[{kind:"js",code:"return input.split(';').map(x=>Number(x)*3).join(';');"}],
    tests:[{input:"-1;2",expected:"-3;6"},{input:"2.5",expected:"7.5"}]});
  const {draft}=await a.approve("softwareFeedback",{id,text:"空值、非数字、结果不是有限数字时输出「错误」，其余保留。",tests:[";2","no","1e308"].map(input=>({input,expected:"错误"}))});
  a.queue.push(plan("trim"));
  assert.equal((await a.run("tick")).status,"ready");
  for(const [text,value] of [["-1.5;0;3","-4.5;0;9"],["2;   ","错误"],["2;9e307","错误"]])
    assert.equal((await a.run("trialChange",{id:draft,text})).text,value);
});
test("部分通过会自动再排队，跨重启保留最好候选与故障，耗尽预算不再消耗模型",async t=>{
  const a=host(t),id=await a.add(upper);
  const req={id,text:"大小写统一后，分行升序排序",tests:[{input:"z55\nb12",expected:"B12\nZ55"}]};
  for(const rounds of [0,5,1.5,"2"])await assert.rejects(a.run("softwareFeedback",{...req,rounds}));
  const {draft}=await a.approve("softwareFeedback",{...req,rounds:2});
  a.queue.push(plan("trim","upper"),plan("trim","upper"),"return input.toUpperCase();");
  const partial=await a.run("tick");
  assert.equal(partial.status,"queued");assert(partial.trace.some(r=>r.repeated&&r.passed===1));
  assert((await a.run("softwareInfo",{id})).app.version===1);
  a.restart();a.queue.push(plan("upper","sort"));
  const success=await a.run("tick");
  assert.equal(success.status,"ready");assert.equal(success.runs,2);
  assert(success.trace.some(r=>r.strategy==="resume"&&r.cycle===2));
  assert.match(a.calls.at(-1).question,/最接近要求/);
  assert.doesNotMatch(JSON.stringify(a.calls),/z55|b12|1607/);
  await a.approve("rejectChange",{id:draft});
  await a.approve("softwareFeedback",{...req,rounds:1});
  a.queue.push(plan("upper"),plan("upper"),"return input.toUpperCase();");
  await assert.rejects(a.run("tick"));assert((await a.run("tick")).idle);
  assert.equal((await a.run("repairReport")).pending[0].status,"failed");
});
test("试用遇到反例后保留原验收和原版本，旧确认作废，拒绝伪造权限和冲突",async t=>{
  const a=host(t),id=await a.add(upper);
  const {draft}=await a.approve("softwareFeedback",{id,text:"统一大写并按行去重",tests:[{input:"c\nC",expected:"C"}]});
  a.queue.push(plan("upper","unique"));await a.run("tick");
  const stale=await a.run("acceptChange",{id:draft});
  const req={id:draft,text:"还要逐行去空白",tests:[{input:" yy62 \nYY62",expected:"YY62"}]};
  for(const patch of [{tests:[{input:"c\nC",expected:"not"}]},{enabled:true},{tests:[{input:"bad",expected:"BAD"}]},{tests:[{input:"密码",expected:"?"}]}])
    await assert.rejects(a.run("challengeChange",{...req,...patch}));
  await a.approve("challengeChange",req);
  await assert.rejects(a.run("confirm",{token:stale.token}));
  await assert.rejects(a.run("acceptChange",{id:draft}));
  a.restart();a.queue.push(plan("clean","upper","unique"));
  const result=await a.run("tick");assert.equal(result.passed,3);
  assert.doesNotMatch(JSON.stringify(a.calls),/yy62|YY62/);
  assert.equal((await a.approve("acceptChange",{id:draft})).version,2);
  assert.equal((await a.approve("useSoftware",{id,text:" hi\nHI "})).text,"HI");
});
test("静默诊断识别未抛异常的溢出，仅保存类别。撤销后清除自动候选",async t=>{
  const a=host(t),id=await a.add(seconds),text="1.9457e307";
  for(let i=0;i<2;i++)await a.approve("useSoftware",{id,text});
  assert((await a.run("tick")).idle);
  await a.approve("softwareWatch",{id,enabled:true});
  for(let i=0;i<2;i++)await a.approve("useSoftware",{id,text});
  a.queue.push(plan("trim"));
  const result=await a.run("tick");assert.equal(result.source,"diagnosis");
  assert.equal(result.status,"ready");assert(!JSON.stringify([result,a.calls]).includes(text));
  assert.equal((await a.run("trialChange",{id:result.draft,text})).text,"输入无效");
  await a.approve("softwareWatch",{id,enabled:false});
  assert.equal((await a.run("repairReport")).pending.length,0);
});
test("只用本机规则从示范创作中位数、相对变化率、线性换算、文本流水线，未进行模型调用",async t=>{
  const a=host(t);
  for(const [rule,samples,text,expected] of [
    ["median",[["1,9,3","3"],["5,4,9","5"],["6,8,1,9","7"]],"100,8,10,12,1","10"],
    ["relative",[["8,10","25.00%"],["4,2","-50.00%"],["12,15","25.00%"]],"16,18","12.50%"],
    ["affine",[["0","32"],["100","212"],["10","50"]],"20","68"],
    ["text",[[" d \n A \nd ","A\nD"],["m\n C \nm","C\nM"],[" j\nB ","B\nJ"]]," z\n b\nz ","B\nZ"]
  ]){
    const lesson=await a.teach(samples);a.restart();const r=await a.run("tick");
    assert.equal(r.rule,rule);assert.equal(r.origin,"synthesis");
    assert.equal((await a.run("tryPractice",{id:lesson.id,text})).text,expected);
    const app=await a.approve("adoptPractice",{id:lesson.id});
    assert((await a.run("softwareInfo",{id:app.id})).localOnly);
    assert.equal((await a.approve("desktopTransfer",{source:{text},software:[app.id]})).text,expected);
  }
  assert.equal(a.calls.length,0);
});
test("不利用留出例消歧，新增示范后才重试。拒绝切换示范的模型授权",async t=>{
  const a=host(t);
  const lesson=await a.teach([["1,2,3","2"],["2,4,6","4"],["8,2,17","8"]]);
  await assert.rejects(a.run("tick"),/多个计算规则/);
  await assert.rejects(a.run("adoptPractice",{id:lesson.id}));
  await assert.rejects(a.teach([["1,9,2","2"]],"auto",lesson));
  await a.teach([["1,9,2","2"]],"local",lesson);
  assert.equal((await a.run("tick")).rule,"median");assert.equal(a.calls.length,0);
  await a.teach([["1","2"],["2","4"],["3","80"]]);
  await assert.rejects(a.run("tick"),/复验/);
  assert((await a.run("tick")).idle);assert.equal(a.calls.length,0);
});
test("本机模型未生成合格程序后，独立规则可推导并再次验收，最后一次示范仍不进提示词",async t=>{
  const a=host(t);
  await a.teach([["1","3"],["2","6"],["7234","21702"]],"auto");
  a.queue.push(plan("upper"),plan("lower"),"return input;");
  const r=await a.run("tick");assert.equal(r.rule,"affine");
  assert.equal(a.calls.length,3);assert.doesNotMatch(JSON.stringify(a.calls),/7234|21702/);
});

// The scalar repair must preserve the installed formula and formatting. The
// proposer below can satisfy the supplied examples by dropping the formula.
test("单值计算保留旧公式和精度，拒绝只对已知样例有效的修复",async t=>{
  const a=host(t),id=await a.add({v:1,version:1,stateful:false,name:"刻度",
    steps:[{kind:"js",code:"return (Number(input)*5+1).toFixed(2);"}],
    tests:[{input:"7.75",expected:"39.75"}]});
  const {draft}=await a.approve("softwareFeedback",{id,text:"保留原有数值计算和格式。异常、非有限结果和数值溢出返回字符串“不可用”。",
    tests:[{input:"unseen_782",expected:"不可用"},{input:"9e307",expected:"不可用"}]});
  a.queue.push(plan("js"),"function transform(input){return Number(input)===7.75?'39.75':'不可用'}");
  const result=await a.run("tick");
  assert.equal(result.status,"ready");assert(result.checks>=6);
  assert.equal(result.trace.at(-1).strategy,"validation");
  for(const [text,expected] of [["-1.25","-5.25"],["0","1.00"],["12.375","62.88"],["-7e307","不可用"],["pear","不可用"]])
    assert.equal((await a.run("trialChange",{id:draft,text})).text,expected);
  assert.doesNotMatch(JSON.stringify(a.calls.map(x=>x.question)),/unseen_782|9e307|39\.75|1\.76e308/);
});
test("异常和非有限数同时防护，模型缺少合法函数也要通过相同隔离测试",async t=>{
  const a=host(t),id=await a.add({v:1,version:1,stateful:false,name:"平方",
    steps:[{kind:"js",code:"const n=Number(input); if(!Number.isFinite(n))throw Error(); return n*n;"}],
    tests:[{input:"3",expected:"9"}]});
  const {draft}=await a.approve("softwareFeedback",{id,text:"保留原程序的数值运算。异常或溢出一律返回字符串“无效”。",
    tests:[{input:"bad",expected:"无效"},{input:"1e250",expected:"无效"}]});
  a.queue.push(plan("js"),"no function");
  const r=await a.run("tick");assert.equal(r.status,"ready");assert(r.checks>=6);
  for(const [text,expected] of [["-3.5","12.25"],["0","0"],["1.6e200","无效"],["2e999","无效"],["x","无效"]])
    assert.equal((await a.run("trialChange",{id:draft,text})).text,expected);
});

test("新建数值工具在转换字段后验证有限性，保留模型公式和结果格式",async t=>{
  const a=host(t);
  const text="按英文分号分割，必须恰有两项，分别为有限正数。格式错误或结果溢出时返回字符串「格式错误」。输出乘积保留一位小数。";
  const generated="function transform(input){const cells = input.split(';');"+
    "if (cells.length !== 2 || !Number.isFinite(cells[0]) || !Number.isFinite(cells[1])) return '格式错误';"+
    "return (parseFloat(cells[0])*parseFloat(cells[1])).toFixed(1);}";
  a.queue.push(plan("js"),generated);
  const tests=[["2;4","8.0"],["1;2.5","2.5"],["2.0;5;2","格式错误"],["x;2","格式错误"],["0;1","格式错误"]]
    .map(([input,expected])=>({input,expected}));
  const candidate=await a.run("invent",{name:"面积计算",text,tests});
  assert.equal(candidate.preview.proof.passed,tests.length);
  assert.equal(candidate.preview.verification.strategy,"validation");
  assert.ok(candidate.preview.verification.probes>=5);
  assert.equal(a.calls.length,2);
  assert.equal((await a.run("software")).apps.length,0);
  const {id}=await a.run("confirm",{token:candidate.token});
  for(const [text,expected] of [[" 1.2 ; 3.5 ","4.2"],["2e2;0.001","0.2"],["1;0x2","格式错误"],
    ["1.;4x","格式错误"],["-1.1;2","格式错误"],["0;2","格式错误"],["1;  ","格式错误"],
    ["1;5;7","格式错误"],["1;1e999","格式错误"],["1e308;10","格式错误"]])
    assert.equal((await a.approve("useSoftware",{id,text})).text,expected);
});
test("误用有限性检查时仍须拒绝错误公式或未声明的数字格式",async t=>{
  const a=host(t);
  const body="const row=input.split(',');if(!Number.isFinite(row[0])||!Number.isFinite(row[1]))return '无效';"+
    "return String(Number(row[0])+Number(row[1]));";
  const tests=[["6,2","3"],["18,3","6"],["?,2","无效"],["2,0","无效"]].map(([input,expected])=>({input,expected}));
  for(const text of ["按英文逗号分割，必须恰有两项，分别是有限正数。无效时返回字符串「无效」。输出商。",
    "按英文逗号分割，必须恰有两项。输出商。"]){
    a.queue.push(plan("js"),body,plan("js"),body,body);
    await assert.rejects(a.run("invent",{name:"计算商",text,tests}),/三轮生成未通过/);
    assert.equal((await a.run("software")).apps.length,0);
  }
});
