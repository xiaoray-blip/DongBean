"use strict";
const {randomUUID,createHash}=require("node:crypto");
const {softwareV4:software}=require("./core.cjs");

// Local-only records live in the profile, outside the replicated app projection.
// Code and approved regression examples become portable only after installation.
const operations={
  softwareWatch:["enabled"],softwareChanges:[],softwareFeedback:["text","tests","rounds"],
  repairReport:[],challengeChange:["text","tests"],forgetRepairs:[],
  trialChange:["text","state"],acceptChange:[],rejectChange:[],retryChange:[]
};
const ensure=(ok,why)=>{if(!ok)throw Error(why)};
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stateSteps=app=>app.steps.filter(s=>["append","store","accumulate"].includes(s.kind));
const sensitive=/密码|密钥|口令|验证码|助记词|私钥|身份证|password|api[ _-]?key|secret|token\s*[:=]|bearer\s+|sk-[a-z0-9_-]{10,}|<\||\|>|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/i;
const capacity=8;
const syncNotice=row=>row.localOnly?"本机专用软件的升级仍仅限本机。":"仅使用合成或可分享的测试。安装后，软件代码和验收用例会纳入已授权的软件同步范围。点评、故障统计和未安装的草稿仅保留在本机。";
class ModelFailure extends Error{}

// Only the category goes into the profile. Synthetic probes never use a
// substring, hash, length or character-by-character mask of the actual input.
const probes={
  empty:["","  ","\t"],lines:["a\nb","1\n2","\r\n"],
  table:["x,2","7,0",",","1,2,3","1,1e308"],number:["0","-1","0.5","1e308"],
  structured:["{}","[1,2]","{","[]"],text:["x","hello","甲乙"]
};
function category(value){
  if(!value.trim())return "empty";
  if(/[\r\n]/.test(value))return "lines";
  if(/^\s*[\[{]/.test(value))return "structured";
  if(/[,;\t，；]/.test(value))return "table";
  return Number.isFinite(Number(value))?"number":"text";
}
function createRefiner({kit,ask,stage,guard,record,now,install}){
  const reset=()=>{kit.refinement={changes:[],watches:[],receipts:[]}};
  if(!kit.refinement)reset();
  const db=()=>kit.refinement;
  db().receipts??=[];
  async function infer(system,input,local,signal){
    try{return await ask(system,input,local,signal)}
    catch(error){
      signal.throwIfAborted();
      // The model worker may report file paths. Never store its raw exception.
      if(error?.message==="本机模型超时。"||error?.message==="模型请求超时。")throw new ModelFailure("模型推理超时，请检查负载后重试。");
      throw new ModelFailure("模型推理未完成，请检查模型配置、运行环境与服务可用性。");
    }
  }
  for(const c of db().changes)if(c.status==="running")c.status="interrupted";
  const find=id=>kit.apps.find(a=>a.id===id);
  function active(id){
    const row=find(id);
    ensure(row?.enabled,"请先在本机启用需要改进的软件。");
    return row;
  }
  const current=c=>{
    const row=find(c.software);
    return !!row?.enabled&&digest(row.app)===c.base;
  };
  function changed(id){
    // Includes disable, rollback, local activation of a remote replacement
    // and manual upgrades. No watcher is implicitly inherited by a new build.
    db().watches=db().watches.filter(c=>c.software!==id);
    db().changes=db().changes.filter(c=>c.software!==id);
  }
  function assertCurrent(c,signal){
    signal.throwIfAborted();guard();
    ensure(current(c),"软件版本或本机授权已变化，请重新核对。");
  }
  function pending(id){
    const c=db().changes.find(x=>x.id===id);
    ensure(c,"未找到改进记录。");return c;
  }
  function available(id){
    return db().changes.length<capacity&&!db().changes.some(c=>c.software===id);
  }
  function summary(c){
    return {id:c.id,software:c.software,version:c.version,status:current(c)?c.status:"stale",
      source:c.source,at:c.at,runs:c.runs,attempts:c.made?.attempts,added:c.tests.length,
      passed:c.made?.passed,regressions:c.made?.regressions,issue:c.issue,
      rounds:c.rounds??1,trace:c.trace??[],checks:c.made?.verification?.probes??0};
  }
  function receipt(c){
    return {software:c.software,version:c.version,at:now(),rounds:c.runs,trace:c.trace??[],
      strategy:c.made.verification?.strategy,passed:c.made.passed,probes:c.made.verification?.probes??0};
  }
  function report(id){
    return {pending:db().changes.filter(c=>!id||c.software===id).map(summary),
      installed:db().receipts.filter(r=>!id||r.software===id)};
  }
  function trace(c,item){
    c.trace??=[];
    c.trace.push({...item,cycle:c.runs,advice:software.explain(item.faults)});
    if(c.trace.length>48)c.trace.shift();
  }
  function status(id){
    const matches=c=>id===undefined||c.software===id;
    return {changes:db().changes.filter(matches).map(summary),
      watches:db().watches.filter(matches).map(({base,...w})=>({...w,active:current({...w,base})}))};
  }
  function watch({id,enabled}){
    ensure(typeof enabled==="boolean","请明确是否授权本机故障诊断。");
    const row=enabled?active(id):find(id);
    ensure(row||db().watches.some(w=>w.software===id),"找不到软件或本机授权。");
    if(enabled)ensure(!row.app.stateful&&row.app.tests.length<software.maxCases,
      "自动复现场景仅支持保留有测试名额的无状态软件。有状态软件可手动提交合成样例。");
    const version=row?.app.version,base=row&&digest(row.app);
    return stage("softwareWatch",{id,name:row?.app.name,version,enabled,threshold:2,
      notice:enabled?"记录当前版本的成功次数和故障类别，含计算预览。两次同类异常或输出 NaN、Infinity 后用合成数据复现。允许所选优化模型检查旧代码并在两轮内改进，异常时返回“输入无效”。不记录原文、不自动安装。":"清除计数和未安装的自动修复，关闭后续诊断。"},
      async signal=>{
        signal.throwIfAborted();guard();
        if(enabled)ensure(current({software:id,base}),"软件已变动，请重新授权。");
        db().watches=db().watches.filter(w=>w.software!==id);
        if(enabled)db().watches.push({software:id,version,base,success:0,failures:{},remaining:1});
        else db().changes=db().changes.filter(c=>c.software!==id||c.source!=="diagnosis");
        record(enabled?"diagnosis-enabled":"diagnosis-off",id);
        return {id,enabled};
      });
  }
  function entry(row,source,text,tests){
    const app=row.app;
    return {id:randomUUID(),software:row.id,version:app.version+1,base:digest(app),source,
      status:"queued",runs:0,rounds:2,trace:[],at:now(),text,tests};
  }
  function observe(row,failedType){
    const w=db().watches.find(w=>w.software===row.id);
    if(!w||!current(w)||digest(row.app)!==w.base)return;
    guard();
    if(!failedType)w.success++;
    else{
      const n=w.failures[failedType]=(w.failures[failedType]||0)+1;
      if(n>=2&&w.remaining&&available(row.id)){
        w.remaining--;
        const c=entry(row,"diagnosis",
          "保留原程序的正常功能和格式。编写一个自定义 js 函数，用 try/catch 捕获异常。对原程序的数值运算先求出最终结果，再用 Number.isFinite 检查运算结果，不能只检查输入。异常、NaN、无穷大和数值溢出一律返回字符串“输入无效”。",[]);
        c.category=failedType;
        db().changes.push(c);
      }
    }
    record(failedType?"diagnosis-failure":"diagnosis-success",row.id);
  }
  const nonfinite=value=>/(?:^|[,，;\t\n])\s*(?:NaN|[+-]?Infinity)\s*(?:$|[,，;\t\n])/.test(value);
  async function run(row,input,state,signal){
    let result;
    try{result=await software.run(row.app,input,state,signal)}
    catch(error){
      signal.throwIfAborted();
      if(typeof input==="string"&&input.length<=4000&&!state&&row.enabled&&!row.app.stateful)
        observe(row,category(input));
      throw error;
    }
    signal.throwIfAborted();
    observe(row,nonfinite(result.text)?category(input):null);
    return result;
  }
  function validateCases(app,tests){
    ensure(Array.isArray(tests)&&tests.length&&tests.length+app.tests.length<=software.maxCases,
      "请提供至少一个新的合成验收样例，新旧合计最多 48 条。");
    const checked=software.validate({...app,tests:[...app.tests,...tests]}).tests.slice(app.tests.length);
    ensure(checked.every(t=>Object.values(t).every(v=>v.length<=512&&!sensitive.test(v))),
      "每个新增测试字段最多 512 字，不能包含凭据或控制标记。");
    return checked;
  }
  async function feedback(req,signal){
    const row=active(req.id),app=row.app;
    const rounds=req.rounds??2;
    ensure(Number.isInteger(rounds)&&rounds>=1&&rounds<=4,"修复轮数须为 1 到 4。");
    ensure(available(row.id),"请先处理待审改进，该软件已有改进或队列已满。");
    ensure(typeof req.text==="string"&&req.text.trim()&&req.text.length<=1000&&!sensitive.test(req.text),
      "请用不含凭据的简短文字说明改进需求。");
    const text=req.text.trim();
    if(req.tests===undefined){
      ensure(!app.stateful&&app.tests.length<software.maxCases,"请为有状态软件提供独立的状态测试，或检查测试名额。");
      const base=digest(app);
      return stage("suggestCases",{id:row.id,name:app.name,text,
        notice:"允许所选优化模型根据点评和原有实现拟定新的合成测试。请独立检查后再次确认。"},
        async approved=>{
          assertCurrent({software:row.id,base},approved);
          const reply=await infer('请拟定一个体现新需求、旧程序无法通过的合成测试。仅输出 JSON 对象 {"input":"输入","expected":"预期结果"}，均为字符串，不输出代码。',
            text+"\n原有实现："+JSON.stringify(app.steps).slice(0,3400),true,approved);
          assertCurrent({software:row.id,base},approved);
          let test;
          try{test=JSON.parse(reply.trim().replace(/^\x60{3}(?:json)?|\x60{3}$/gi,"").trim())}
          catch{throw Error("无法解析模型拟定的验收例，请提供合成样例。")}
          return reviewTests(row,text,[test],true,approved,rounds);
        });
    }
    return reviewTests(row,text,req.tests,false,signal,rounds);
  }
  async function reviewTests(row,text,samples,suggested,signal,rounds){
    const tests=validateCases(row.app,samples);
    const c=entry(row,"feedback",text,tests);
    c.rounds=rounds;
    const baseline=await software.diagnose({...row.app,tests},signal);
    assertCurrent(c,signal);
    ensure(!baseline.pass,"现有版本已通过新增用例，请提供能反映差异的样例。");
    return stage("softwareFeedback",{id:row.id,name:row.app.name,version:row.app.version,
      text,tests,baseline,suggested,rounds,notice:"确认后保存本机改进任务。每轮至多三次生成，遇到可修复问题可继续。模型仅看需求、程序和概括的故障类型。验收数据与实际调用内容不交给模型。"+syncNotice(row)},
      async approved=>{
        assertCurrent(c,approved);
        ensure(available(row.id),"已有改进或队列已满。");
        db().changes.push(c);record("change-requested",c.id);
        return {...summary(c),draft:c.id};
      });
  }
  async function reproduce(c,row,signal){
    const tests=[];
    // A numeric result can overflow even for finite input. Include an
    // extreme value only if it also reproduces the original exception.
    async function probe(input){
      if(row.app.tests.some(t=>t.input===input)||tests.some(t=>t.input===input))return;
      // Two isolated executions must both fail. Never infer a wrong answer
      // from a mere difference in formatting or a single worker timeout.
      let failures=0;
      for(let i=0;i<2;i++){
        try{
          const result=await software.run(row.app,input,"",signal);
          if(!nonfinite(result.text))break;
          failures++;
        }
        catch{signal.throwIfAborted();failures++}
      }
      if(failures===2)tests.push({input,expected:"输入无效"});
    }
    const room=software.maxCases-row.app.tests.length;
    for(const input of probes[c.category]){
      await probe(input);
      if(tests.length>=Math.min(2,room))break;
    }
    if(tests.length&&tests.length<room)await probe("1e308");
    return tests;
  }
  function verify(c,row){
    const app=software.upgrade(c.made.app,row.app);
    ensure(app.version===c.version&&app.name===row.app.name&&
      digest(stateSteps(app))===digest(stateSteps(row.app))&&
      digest(app.tests)===digest([...row.app.tests,...c.tests]),"改进不能改变原有授权、测试或状态操作。");
    return app;
  }
  const next=()=>db().changes.find(c=>c.status==="queued"&&current(c));
  async function tick(signal){
    const c=next();
    ensure(c,"暂无等待改进的软件。");
    assertCurrent(c,signal);
    const row=active(c.software);
    c.status="running";c.runs++;delete c.issue;
    record("change-start",c.id);
    try{
      if(c.source==="diagnosis"&&!c.tests.length){
        c.tests=await reproduce(c,row,signal);
        assertCurrent(c,signal);
        if(!c.tests.length){
          c.status="failed";c.issue="合成样例未能稳定复现，请提供经过核对的合成测试。";
          record("change-unreproduced",c.id);
          return {...summary(c),draft:c.id};
        }
      }
      const spec={name:row.app.name,text:c.text,tests:c.tests};
      const prior=(c.trace??[]).filter(r=>r.strategy!=="baseline").slice(-2);
      c.made=await software.create(spec,row.app,infer,signal,{
        prior,seed:c.seed,remember:steps=>{assertCurrent(c,signal);c.seed=steps},
        validation:cases=>{assertCurrent(c,signal);c.probes=cases},
        monitor:item=>{assertCurrent(c,signal);trace(c,item);record("repair-check",c.id)}
      });
      assertCurrent(c,signal);
      verify(c,row);
      delete c.seed;c.status="ready";record("change-ready",c.id);
      return {...summary(c),draft:c.id};
    }catch(e){
      delete c.made;
      const currentRun=(c.trace??[]).filter(r=>r.cycle===c.runs&&r.strategy!=="baseline");
      const progress=currentRun.some(r=>r.strategy!=="resume"&&r.regressions===0&&r.passed>0&&r.passed<r.total&&!r.repeated);
      if(!signal.aborted&&current(c)&&c.runs<(c.rounds??1)&&progress&&!(e instanceof ModelFailure)&&
        !currentRun.some(r=>r.strategy==="rejected")&&String(e.message).includes("轮生成未通过")){
        c.status="queued";c.issue="部分通过，已记录失败类别，下一次调度继续修复。";
        record("repair-requeued",c.id);return {...summary(c),draft:c.id};
      }
      c.status=signal.aborted?"interrupted":"failed";
      c.issue=signal.aborted?"已停止，需重新确认。":e instanceof ModelFailure?e.message:
        "生成或隔离验收未通过，原版本未改动。";
      record("change-"+c.status,c.id);
      signal.throwIfAborted();
      throw Error(c.issue);
    }
  }
  async function invoke(req,signal){
    ensure(Object.hasOwn(operations,req.op)&&!req.private&&
      Object.keys(req).every(k=>["op","id","request","private",...operations[req.op]].includes(k)),
      "改进操作不接受附加权限或参数。");
    guard();signal.throwIfAborted();
    if(req.op==="softwareChanges")return status(req.id);
    if(req.op==="repairReport")return report(req.id);
    if(req.op==="forgetRepairs"){
      return stage(req.op,{id:req.id,count:report(req.id).installed.length},async()=>{
        db().receipts=db().receipts.filter(r=>req.id&&r.software!==req.id);
        record("repair-forgotten","");return {removed:true};
      });
    }
    if(req.op==="softwareWatch")return watch(req);
    if(req.op==="softwareFeedback")return feedback(req,signal);
    const c=pending(req.id);
    if(req.op==="rejectChange"){
      return stage("rejectChange",summary(c),async approved=>{
        approved.throwIfAborted();guard();
        db().changes=db().changes.filter(x=>x!==c);record("change-rejected",c.id);
        return {id:c.id,rejected:true};
      });
    }
    assertCurrent(c,signal);
    if(req.op==="challengeChange"){
      const row=active(c.software);
      ensure(["ready","failed"].includes(c.status)&&c.runs<4,"请先等待本轮结束或重新提交改进任务。");
      ensure(typeof req.text==="string"&&req.text.trim()&&req.text.length<=480&&!sensitive.test(req.text),"请描述新发现的行为，勿含凭据。");
      const extra=validateCases({...row.app,tests:[...row.app.tests,...c.tests]},req.tests);
      const candidate=c.status==="ready"?verify(c,row):row.app;
      const proof=await software.diagnose({...candidate,tests:extra},signal);
      assertCurrent(c,signal);
      ensure(!proof.pass,"这个版本已通过新增用例。");
      const task=c.text+"\n新增要求 "+req.text.trim();
      ensure(task.length<=1200,"合并后的改进要求过长。");
      return stage(req.op,{id:c.id,version:c.version,tests:extra,proof,text:task,
        notice:"新增反例并保留全部原有验收。放弃当前候选，最多再运行一轮。"+syncNotice(row)},async approved=>{
        assertCurrent(c,approved);
        if(c.made)c.seed=candidate.steps;
        c.tests.push(...extra);c.text=task;c.status="queued";c.rounds=c.runs+1;delete c.made;delete c.issue;
        record("change-challenged",c.id);return {...summary(c),draft:c.id};
      });
    }
    if(req.op==="retryChange"){
      ensure(["interrupted","failed"].includes(c.status)&&!c.retried&&c.runs<4,"只可对失败或中断的改进再授权一次。");
      return stage("retryChange",summary(c),async approved=>{
        assertCurrent(c,approved);
        c.status="queued";c.retried=true;c.rounds=c.runs+1;delete c.issue;record("change-retry",c.id);return summary(c);
      });
    }
    ensure(c.status==="ready","尚未得到通过验收的候选版本。");
    const row=active(c.software),app=verify(c,row);
    if(req.op==="trialChange"){
      // Deliberately independent from row.state and all file/desktop grants.
      const result=await software.run(app,req.text,req.state??"",signal);
      assertCurrent(c,signal);return {...result,version:app.version};
    }
    const count=c.made.verification?.probes??0;
    ensure((c.probes?.length??0)===count,"附加验证缺失，请重新改进。");
    const extraProof=count?await software.check({...app,tests:c.probes},signal):undefined;
    assertCurrent(c,signal);
    ensure(!count||extraProof.pass&&extraProof.passed===count,"附加验证未通过，未安装。");
    return install(app,row,{source:"本机改进",change:summary(c),feedback:c.text,additionalTests:c.tests,extraProof,
      before:row.app.steps,synchronization:syncNotice(row)},signal,{localOnly:!!row.localOnly,beforeInstall:()=>{
        guard();
        ensure(current(c)&&pending(c.id)===c&&find(c.software)===row&&digest(verify(c,row))===digest(app),
          "待审版本已变动，请重新核对。");
        db().receipts.unshift(receipt(c));db().receipts.length=Math.min(24,db().receipts.length);
      }});
  }
  return {handles:code=>Object.hasOwn(operations,code),invoke,run,due:()=>!!next(),tick,changed,reset};
}
module.exports={createRefiner};
