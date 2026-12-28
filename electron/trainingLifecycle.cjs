"use strict";
const journal=require("./feedbackCenter.cjs");
const progress=require("./progressV8.cjs");
const {pair}=require("./learningExamples.cjs");
const fs=require("node:fs"),path=require("node:path");
const {digest}=require("./handoffV3.cjs");
const {directory}=require("./vaultV3.cjs");
const feedbackGuard=require("./feedbackGuard.cjs");
const reviewSplit=require("./reviewSplit.cjs");
// Yielding to a foreground operation is neither a failed examination nor a
// request to suspend the user's policy. Never accept this marker over IPC.
const foreground=Symbol("foreground");
function interruptible(signal,work){
  if(!signal)return work;
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(signal.reason);
    signal.addEventListener("abort",stop,{once:true});
    if(signal.aborted)stop();
    Promise.resolve(work).then(resolve,reject).finally(()=>signal.removeEventListener("abort",stop));
  });
}
const ensure=(ok,msg)=>{if(!ok)throw Error(msg)};
const int=(v,min,max)=>{ensure(Number.isInteger(v)&&v>=min&&v<=max,"次数或间隔超过限制。");return v};
const idHash=item=>digest(JSON.stringify(item));
// Fixed controls are never handed to the optimizer. Only a user-approved
// domain suite may qualify a new version as a demonstrated improvement.
const controls=progress.validateSuite([
  ["把单词 engine 转成大写。只输出英文结果。","ENGINE"],
  ["只回答数字。27 乘 4 的结果是多少？","108"],
  ["从句子“河面起风了”中抽取前两个字，只回答这两个字。","河面"],
  ["只输出下列数字最小的一个。42、19、31","19"],
  ["只返回 JSON 数组。数组有两个数字，依次为 17 和 23。","[17,23]"],
  ["只输出“明天见”三个汉字的中间一个。","天"]
].map(([question,answer])=>({question,answer,group:"通用对照"})));

// Recheck the granted model and adapter locations at approval, execution
// and every irreversible transition. A persisted policy alone is insufficient.
function trainingBinding({trainer,options,model,check,isOpen,paused}) {
  function target(){
    const identity=dir=>{
      const p=directory(dir),info=fs.statSync(p);
      return [p,info.dev,info.ino,info.birthtimeMs];
    };
    const base=model?identity(model):null;
    if(base)for(const name of fs.readdirSync(model).filter(n=>/^(config\.json|generation_config\.json|tokenizer(?:_config)?\.json|vocab\.json|merges\.txt|chat_template\.jinja|model\.safetensors\.index\.json|.+\.safetensors)$/.test(n)).sort()){
      const file=path.join(model,name);
      if(fs.existsSync(file)){
        const s=fs.statSync(file);base.push(name,s.ino,s.size,s.mtimeMs);
      }
    }
    return idHash([identity(options.adapterDir),base]);
  }
  function authorized(p){
    if(!trainer||!p?.target||options.autoTrain===false||(p.activate||p.autoSplit)&&options.autoTrain!==true)return false;
    try{return target()===p.target}catch{return false}
  }
  function assertBinding(p){
    ensure(isOpen()&&!paused()&&authorized(p),"训练授权已停止或模型目录已改变。");
    check();
    if(p.activate){
      const b=trainer.binding();
      ensure(b.id===p.parent&&b.digest===p.parentDigest,"当前模型或父版本已变化，请重新确认。");
    }
  }
  return {target,authorized,assertBinding};
}

function createTraining({data,options,trainer,center,batch,automaticAnswer,binding,log,save,now,check,proposal,kill,isOpen,challenge:probe}) {
  const {target,authorized,assertBinding}=binding;
  const {pickBatch}=require("./preferenceBatch.cjs");
  // Never reconstruct an invitation from a saved assessment. Only a fresh
  // strict comparison reached through this session's authorized training can
  // be offered. The result stays inside the trainer until a separate prompt.
  let pendingReview;
  // Directory bindings and blind-suite eligibility are internal checks only.
  const visibleReport=report=>{
    if(!report)return report;
    const {independent,...visible}=report;
    return visible;
  };
  const visibleRound=({reviewKey,...round})=>{
    if(round.progress)round.progress=visibleReport(round.progress);
    if(round.audit)round.audit=visibleReport(round.audit);
    return round;
  };
  const forgetReview=()=>{pendingReview=undefined};
  const researchAllowed=f=>f?.enabled===true&&f.habits===true&&f.memory===true&&
    require("./platformMemory.cjs").researchAllowed(f);
  function offerReview(policy,round){
    const f=data.feedback;
    if(!researchAllowed(f)||!policy.activate||policy!==data.policy||!round.strict||
       !round.automatic||!round.qualified||!(policy.exam||round.partition)||round!==data.training[0])return;
    const m=round.audit??round.progress;
    if(m?.trend?.consistent!==true||m.candidate.id!==round.id||m.parent.id!==round.parent)return;
    const gain=round.activated&&round.approved&&round.probes===3&&m.pass&&round.progress.pass;
    const regression=!round.activated&&(m.vsParent.lost>0||m.vsBase.lost>0);
    if(!gain&&!regression||policy.parent!==(gain?round.id:round.parent))return;
    pendingReview={owners:new WeakSet([f.platformHistory,policy,round]),at:now(),presented:false,
      parent:policy.parent,digest:policy.parentDigest,activated:!!gain};
  }
  function trainingReview(live){
    const entry=pendingReview;
    if(!entry||entry.presented)return;
    const current=()=>{
      const f=data.feedback,p=data.policy,time=now();
      return pendingReview===entry&&live()&&isOpen()&&!data.paused&&researchAllowed(f)&&
        entry.owners.has(f.platformHistory)&&entry.owners.has(p)&&entry.owners.has(data.training[0])&&
        p.activate===true&&!p.running&&p.parent===entry.parent&&p.parentDigest===entry.digest&&
        data.training[0].activated===entry.activated&&
        time>=entry.at&&time-entry.at<3600000&&new Date(time).toDateString()===new Date(entry.at).toDateString();
    };
    if(!current()){forgetReview();return}
    // At most one prompt. Declining or dismissing it cannot prompt again
    // and is never counted as evidence against the model.
    return ()=>{
      if(entry.presented||!current())return;
      entry.presented=true;
      return ()=>{
        if(!current())return;
        try{
          assertBinding(data.policy);
          if(current())return entry.activated?"gain":"regression";
        }catch{/* A changed base, adapter, path or grant voids the invitation. */}
        finally{if(pendingReview===entry)forgetReview()}
      };
    };
  }
  const defaultLimit=12;
  const partition=(cap=defaultLimit,available=batch(true,true).free)=>{
    const prior=available.length&&trainer?.priorReviewFilter?.();
    return reviewSplit.plan(data.examples,prior?available.filter(row=>!prior(row)):available,cap);
  };
  function learnState(){
    const {free,anchors}=batch();
    const policy=data.policy&&{...data.policy};
    if(policy?.exam){policy.examSize=policy.exam.length;delete policy.exam}
    if(policy?.auditExam){policy.auditSize=policy.auditExam.length;delete policy.auditExam}
    if(policy?.guard)policy.guard=feedbackGuard.visible(policy.guard);
    const available=batch(true,true).free;
    const preview=partition(defaultLimit,available).status;
    const custom=policy?.enabled&&policy.autoSplit&&policy.threshold!==defaultLimit;
    return {enabled:!!trainer,scheduledTraining:!!trainer&&options.autoTrain===true,available:free.length,checks:anchors.length,policy,
      partition:preview,...(custom?{planPartition:partition(policy.threshold,available).status}:{}),
      batchReady:pickBatch(free).length,awaitingGroups:!!(!policy?.autoSplit&&policy?.enabled&&free.length>=policy.threshold&&!pickBatch(free,policy.threshold).length),
      dormant:!!(data.policy?.enabled||data.policy?.guard?.active)&&!authorized(data.policy),
      examples:data.examples.map(({id,at,role,autoFold,used,sourceEngine,preferenceKey,manualOnly})=>({id,at,used,
        role:autoFold==="blind"?"autoBlind":autoFold==="anchors"?"autoAnchor":role,
        ...(manualOnly?{manualOnly:true}:{}),...(sourceEngine?{sourceEngine,preference:!!preferenceKey}:{})})),
      runs:data.training.map(visibleRound),assessments:(data.assessments??[]).map(visibleReport)};
  }
  function idle(p){
    return !trainer?.busy?.()&&(!p?.retryAt||p.retryAt<=now());
  }
  function remaining(p){
    return Math.max(1,(p.minutes??10)*60000-(p.interruptedMs||0));
  }
  function defer(p,started){
    // Repeated short foreground requests may not buy unlimited training.
    const spent=(p.interruptedMs||0)+Math.max(1,Date.now()-started);
    const exhausted=spent>=(p.minutes??10)*60000||p.deferrals>=2;
    p.retryAt=now()+(exhausted?p.hours*3600000:60000*(1+(p.deferrals||0)));
    p.interruptedMs=exhausted?0:spent;
    p.deferrals=exhausted?0:(p.deferrals||0)+1;
    log("training-deferred","");
    return {idle:true,deferred:true};
  }
  function completed(p){
    delete p.retryAt;delete p.interruptedMs;delete p.deferrals;
  }
  function dueBatch(){
    const p=data.policy;
    if(!trainer||!isOpen()||data.paused||!p?.enabled||p.running||!idle(p)||
      !(p.remaining>0||p.continuous)||p.due>now()||!authorized(p))return false;
    if(p.autoSplit)return partition(p.threshold).split;
    const {free,anchors}=batch(true);
    if(free.length>=p.threshold&&anchors.length>=2&&pickBatch(free,p.threshold).length)return {free,anchors};
  }
  const ready=()=>!!dueBatch();
  function noteRating(vote,id,version){
    const p=data.policy;
    if(data.paused||!p?.guard?.active||!authorized(p))return;
    // Withdrawal can remove its existing opaque vote after a receipt expires.
    if(vote==="down"&&(!version?.id||version.id!==p.guard.id||
      version.id!==p.parent||version.digest!==p.parentDigest))return;
    feedbackGuard.note(p,vote,id,now());
  }
  function reviewDue(){
    return idle(data.policy)&&feedbackGuard.due(data.policy,now())&&authorized(data.policy);
  }
  async function reviewActive(signal){
    forgetReview();
    const policy=data.policy,started=Date.now();
    const assertCurrent=()=>{
      signal.throwIfAborted();
      ensure(data.policy===policy,"复测授权已改变。");
      assertBinding(policy);
    };
    try{
      policy.running=true;save();
      const current=policy.autoSplit?data.training.find(r=>r.id===policy.guard.id):undefined;
      const reserved=policy.autoSplit?reviewSplit.review(data,current,center.usable):undefined;
      const result=await interruptible(signal,feedbackGuard.review({policy,trainer,assertCurrent,compare,now,
        reserved:reserved?.cases,timeout:remaining(policy)}));
      completed(policy);
      log(result.reverted?"training-auto-rollback":"training-verified",policy.parent,result.selected||"base");
      return result;
    }catch(e){
      if(signal.reason===foreground&&data.policy===policy)return defer(policy,started);
      policy.enabled=false;feedbackGuard.pause(policy);
      policy.reason="复测中止、对照变化或结果不稳定，已暂停自动训练和回退，请核对当前版本。";
      log("training-review-paused",policy.parent);throw e;
    }finally{policy.running=false;save()}
  }
  async function compare(id,cases,guard,timeout,expected,withheld=false){
    guard();
    kill();
    const reserved=withheld&&reviewSplit.review(data,data.training.find(r=>r.id===id),center.usable);
    if(withheld)ensure(idHash(reserved.cases)===idHash(cases),"独立实答题已变更。");
    const questions=withheld?cases.map(({question})=>({question})):cases;
    const {outputs,lineage}=await trainer.measure(id,questions,{guard,timeout,expected});
    guard();
    const item=trainer.status().versions.find(v=>v.id===id);
    ensure(item?.qualified??item?.approved,"实答版本已失效。");
    const history=[...data.training.flatMap(r=>[r.progress,r.audit]),...(data.assessments??[])].filter(Boolean);
    const result=progress.score({cases,examples:withheld?reserved.others:data.examples,lineage,base:"",parent:item.parent||"",candidate:id,outputs,history});
    // Save only public suite revisions which share no normalized question or
    // label with this blind test. Never persist or replay the test material.
    if(probe?.suites)result.independent=probe.suites().filter(s=>!progress.overlap(s.cases,cases)).map(s=>idHash(s.cases));
    return result;
  }
  function examCases(items,automatic=false){
    const cases=progress.validateSuite(items,data.examples);
    ensure(!cases.some(x=>journal.privateText(x.question)||journal.privateText(x.answer)||journal.privateText(x.group)),
      "请先从验收题中移除凭据、联系信息和私人链接。");
    // Automatic selection and rollback rely on these answers. A separate
    // holdout must pass exactly the same source check as the selection set.
    if(automatic)ensure(cases.every(row=>automaticAnswer?.(row.answer)===true),
      "自动验收不能使用近期外援答复或要求调用外部服务的答案，请独立核对后另选参考题。");
    return cases;
  }
  function progressCheck(req){
    ensure(trainer&&Object.keys(req).every(k=>["op","request","private","id","exam"].includes(k)),"请选择本机版本和独立实答题。");
    const cases=examCases(req.exam);
    const previous=trainer.binding(),id=req.id??previous.id,location=target();
    const item=trainer.status().versions.find(v=>v.id===id);
    ensure(id&&item?.approved,"请选择已验收的本机参数版本。");
    const expected=trainer.reviewedDigest(id);
    const preview={id,parent:item.parent,expected,exam:cases,notice:"同题对比基座、父版本和候选。仅本机生成，不切换模型，不使用工具回答。"};
    return proposal("progressCheck",preview,async signal=>{
      if(options.approveDesktop)ensure(await options.approveDesktop("progressCheck",structuredClone(preview))===true,"实答已取消。");
      const guard=()=>{
        signal.throwIfAborted();check();
        ensure(isOpen()&&!data.paused&&target()===location&&idHash(trainer.binding())===idHash(previous),"授权或模型已改变。");
      };
      const report=await compare(id,cases,guard,360000,expected);
      data.assessments=[report,...(data.assessments??[])].slice(0,24);
      log("progress-check",id,report.verdict);save();return visibleReport(report);
    });
  }
  // The model lifecycle alone owns the approved strings. The shared DATA
  // filter receives batch-local equality classes and role/permission bits.
  // Its output indexes this exact batch and cannot admit a different one.
  function screen(free,anchors,automatic,split){
    const {qualifyTrainingBatch,trainingLabels}=require("./serviceAgent.cjs");
    const rows=free.concat(anchors),policy=data.policy;
    const allowed=isOpen()&&!data.paused&&(!automatic||policy?.enabled===true&&authorized(policy));
    const plan=qualifyTrainingBatch(automatic?"learningPolicy":"trainNext",allowed,
      automatic&&!split?policy.threshold:free.length,()=>{
        const label=trainingLabels();
        return rows.map((item,i)=>{
          const role=i<free.length?"learn":"anchor";
          const allowed=item.role===(split?"learn":role)&&data.examples.includes(item)&&
            !item.used&&(!automatic||!item.manualOnly)&&center.usable(item);
          ensure(allowed,"训练样例或授权已改变，请重新确认。");
          const {question,answer}=pair(item);
          return {role,question:label(question),answer:label(answer),manualOnly:!!item.manualOnly,allowed:true};
        });
      });
    ensure(plan,"训练授权、样本去重或独立验收检查未通过。");
    const select=i=>rows[i];
    return {free:plan.learn.map(select),anchors:plan.review.map(select)};
  }
  async function train({free,anchors,blind},automatic,signal){
    forgetReview();
    ensure(trainer&&free.length>=6&&anchors.length>=2,"需启用训练目录并收集至少 6 条新纠正和 2 条独立验收题。");
    signal.throwIfAborted();
    ensure(isOpen()&&!data.paused,"训练样例或授权已改变，请重新确认。");
    const policy=data.policy,autoSwitch=automatic&&policy.activate===true;
    const started=Date.now(),deadline=started+(automatic?remaining(policy):600000);
    const split=blind?{free,anchors,blind}:undefined;
    const before=automatic?{policy:{...policy},runs:data.training.slice(),
      consumed:data.feedback?.consumed?.slice(),used:(split?[...free,...anchors,...blind]:free).map(item=>[item,item.used,item.role])}:null;
    const watch=job=>interruptible(automatic?signal:null,job);
    let attempted;
    if(automatic){
      if(!split)free=pickBatch(free,policy.threshold);
      ensure(split?policy.autoSplit&&free.length<=policy.threshold:free.length===policy.threshold,"还需要不同任务的独立样例。");
      try{assertBinding(policy)}catch(e){policy.enabled=false;feedbackGuard.pause(policy);log("training-authorization-changed","");save();throw e}
    }
    try{
      ({free,anchors}=screen(free,anchors,automatic,split));
      if(split)progress.validateSuite(blind.map(pair),data.examples.filter(r=>!blind.includes(r)));
    }catch(error){
      if(automatic&&data.policy===policy){
        policy.enabled=false;feedbackGuard.pause(policy);
        policy.reason="样例或独立验收检查未通过，已暂停训练。";
        log("training-data-declined","");save();
      }
      throw error;
    }
    const samples=free.map(x=>x.preferenceKey?{...pair(x),preferenceKey:x.preferenceKey}:pair(x));
    const reviewers=anchors.map(pair);
    if(split)reviewSplit.reserve(split);
    if(automatic){
      policy.running=true;
      if(!policy.continuous)policy.remaining--;
      policy.due=now()+policy.hours*3600000;
    }
    log("training-start",String(free.length),automatic?"scheduled":"approved");save();
    kill();
    try{
      // At most one explicitly authorised retry. Both attempts share the same
      // deadline, parent, reviewers and sample split. No evaluation content is
      // returned to the optimizer, even after a regression.
      let retryOf;
      for(let attempt=0;attempt<2;attempt++){
        signal.throwIfAborted();
        if(retryOf){
          assertBinding(policy);
          ensure(data.policy===policy&&policy.retryGentle===true&&Date.now()<deadline&&
            free.every(x=>x.used===retryOf.id&&data.examples.includes(x)&&center.usable(x))&&
            anchors.every(x=>x.role==="anchor"&&data.examples.includes(x)),"重试授权或样本已失效。");
        }
        const report=await watch(trainer.train(structuredClone(samples),structuredClone(reviewers),
          Math.max(1,deadline-Date.now()),!!retryOf,autoSwitch||!!split));
        signal.throwIfAborted();
        if(automatic){
          ensure(data.policy===policy,"训练授权已改变。");
          assertBinding(policy);
        }
        const current=report.versions.find(v=>v.id===report.candidate);
        ensure(current,report.message||"训练没有产生候选版本。");
        for(const item of free)item.used=current.id;
        const partition=split?reviewSplit.seal(split,current.id):undefined;
        center.consumed(split?[...free,...anchors,...blind]:free);
        const qualified=current.qualified??current.approved;
        const round=attempted={id:current.id,at:now(),qualified,approved:!autoSwitch&&current.approved,parent:current.parent,samples:free.length,checks:anchors.length,
          automatic,activated:false,metrics:current.metrics,summary:current.summary,...(partition?{partition}:{})};
        if(split&&qualified&&!autoSwitch){
          ensure(!current.approved&&report.digest,"尚未通过盲测的候选不能直接启用。");
          round.pendingReview=true;
          round.summary="回归检查通过。须使用本轮留出的独立盲测题复验，尚未启用。";
        }
        if(qualified&&report.digest)round.reviewKey=idHash([target(),current.id,report.digest]);
        if(retryOf){
          round.retryOf=retryOf;
          ensure(data.training[0]===retryOf&&current.parent===retryOf.parent,"重试的父版本或任务已改变。");
          data.training[0]=round;
        }else{data.training.unshift(round);data.training.length=Math.min(24,data.training.length)}
        let selected=report.selected;
        if(automatic){
          policy.enabled=false;policy.awaiting=!autoSwitch&&(current.approved||round.pendingReview)?current.id:"";
          delete policy.reason;
          if(!qualified)policy.reason="候选未通过独立验收。已停止调度，原模型保持不变。";
          if(autoSwitch&&qualified){
            const guard=()=>{
              signal.throwIfAborted();assertBinding(policy);
              ensure(data.policy===policy&&current.parent===policy.parent&&Date.now()<deadline,"授权或训练时间已失效。");
            };
            guard();
            save();
            const suite=split?reviewSplit.review(data,round,center.usable).cases:
              policy.exam||controls.filter(row=>!progress.overlap([row],data.examples));
            ensure(suite.length>=4||policy.exam||split,"可用的独立实答题不足，请提供一组新验收题。");
            round.progress=await watch(compare(current.id,suite,guard,Math.max(1,deadline-Date.now()),report.digest,!!split));
            guard();
            const measured=round.progress;
            round.strict=!!split||!!policy.exam&&policy.criterion!=="preserve";
            // A stable control set alone is not evidence of learning. With a
            // declared domain exam require a genuine gain and zero regressions.
            if(round.strict?!measured.pass:measured.vsBase.lost||measured.vsParent.lost||!measured.trend.consistent){
              if(!retryOf&&policy.retryGentle===true&&measured.trend.consistent&&
                 (measured.vsBase.lost||measured.vsParent.lost)&&Date.now()+30000<deadline){
                retryOf=round;
                round.issue="实答丢题，未启用。按原预算从父版本重新训练两遍。";
                log("training-gentle",current.id);save();guard();continue;
              }
              // Only an explicit continuous, auto-partitioned grant survives
              // a tie. The entire old batch stays consumed. No retry on it.
              const tied=split&&policy.continuous&&measured.trend.consistent&&
                !measured.vsParent.gained&&!measured.vsParent.lost&&!measured.vsBase.lost;
              if(tied){policy.enabled=true;completed(policy)}
              policy.reason=tied?"与父版本持平，保留原模型。冷却后仅使用另一批合格记录。":
                "独立实答未达到预先约定的进步或保留条件，已暂停自动训练，保留父版本。";
              round.issue=policy.reason;round.summary=policy.reason;
              log("progress-declined",current.id,measured.verdict);
              offerReview(policy,round);
              return {...visibleRound(round),selected};
            }
            if(policy.auditExam){
              // Only the winner sees this suite. A failure ends this policy:
              // do not feed it back, tune against it or authorize activation.
              const audit=round.audit=await watch(compare(current.id,policy.auditExam,guard,Math.max(1,deadline-Date.now()),report.digest));
              guard();
              if(!audit.trend.consistent||audit.vsBase.lost||audit.vsParent.lost||round.strict&&!audit.pass){
                round.issue=round.summary=policy.reason="最终复核未通过，已停止自动训练，保留父版本。本次复核不参与重试。";
                log("audit-declined",current.id,audit.verdict);
                offerReview(policy,round);
                return {...visibleRound(round),selected};
              }
            }
            const result=await watch(trainer.select(current.id,{guard,live:true,expected:report.digest,review:measured,
              ...(split?{blindKeys:progress.blindKeys(current.id,suite)}:{}),timeout:Math.max(1,deadline-Date.now())}));
            ensure(result.selected===current.id&&result.probes===3,"本轮自动切换未生效。");
            feedbackGuard.arm(policy,round,now());
            selected=result.selected;policy.parent=selected;policy.parentDigest=report.digest;
            policy.enabled=!!(policy.continuous||policy.remaining>0);policy.awaiting="";
            round.approved=true;round.activated=true;round.probes=result.probes;
            round.summary=current.summary.replace("尚未启用。","已完成独立生成复验并启用。");
          }
        }
        if(automatic)completed(policy);
        log("training-finished",current.id,round.activated?"activated":current.approved||round.pendingReview?"pending-human":"rejected");
        if(round.activated)offerReview(policy,round);
        return {...visibleRound(round),selected};
      }
    }catch(e){
      if(before&&signal.reason===foreground&&data.policy===policy){
        // The trainer always rechecks the abort signal before selection.
        // Restore the exact pre-batch state, including the preference ledger.
        for(const [item,used,role] of before.used){item.used=used;item.role=role}
        data.training=before.runs;
        if(data.feedback){
          if(before.consumed)data.feedback.consumed=before.consumed;
          else delete data.feedback.consumed;
        }
        for(const key of Object.keys(policy))if(!Object.hasOwn(before.policy,key))delete policy[key];
        Object.assign(policy,before.policy);
        return defer(policy,started);
      }
      if(automatic){
        policy.enabled=false;policy.awaiting="";feedbackGuard.pause(policy);
        policy.reason=signal.aborted?"训练已停止。":attempted?
          "模型重载、授权或独立生成复验失败，未批准自动切换。":"请检查训练目标、设备资源和独立样例。";
        if(attempted)attempted.issue=policy.reason;
      }
      log("training-interrupted","");throw e;
    }finally{if(policy)policy.running=false;save()}
  }
  function configure(req) {
    const code = "learningPolicy";
    ensure(trainer||req.enabled===false,"宿主没有独立训练目录。");
    ensure(Object.keys(req).every(k=>["op","private","request","enabled","activate","continuous","hours","threshold","rounds","minutes","exam","auditExam","criterion","retryGentle","autoRollback","autoSplit"].includes(k))&&
      typeof req.enabled==="boolean"&&[req.activate,req.continuous,req.autoRollback,req.autoSplit].every(v=>v===undefined||typeof v==="boolean"),"请明确指定本人授权的训练范围。");
    const autoSplit=req.autoSplit===true;
    ensure(!autoSplit||req.enabled&&options.autoTrain===true&&req.exam===undefined&&req.auditExam===undefined&&
      req.criterion===undefined&&req.retryGentle===undefined,"自动分组需要本次授权，不能混用指定题组或放宽验收条件。");
    const activate=req.activate===true,continuous=req.continuous===true;
    ensure(!activate||req.enabled&&options.autoTrain===true,"宿主未授予自动切换权重许可。");
    ensure(!req.enabled||options.autoTrain!==false,"请先在协作中允许自动训练。");
    ensure(!continuous||activate&&req.rounds===undefined,"持续模式需要自动启用授权，请勿同时指定轮数。");
    const binding=activate?trainer.binding():null;
    ensure(activate||req.exam===undefined,"实答门槛仅用于自动启用候选时的复验。");
    const exam=req.exam===undefined?undefined:examCases(req.exam,true);
    const auditExam=req.auditExam===undefined?undefined:examCases(req.auditExam,true);
    ensure(!auditExam||exam&&!progress.overlap(auditExam,exam)&&!progress.overlap(exam,auditExam),"最终复核题必须与选版题独立。");
    ensure(req.criterion===undefined||exam&&["preserve","gain"].includes(req.criterion),"实答标准需要指定独立题组。");
    ensure(req.retryGentle===undefined||exam&&typeof req.retryGentle==="boolean","减量重试需要独立实答题和明确授权。");
    ensure(!req.autoRollback||activate&&(exam||autoSplit),"自动回退需要授权自动启用并设置独立实答题。");
    const policy={target:req.enabled?target():data.policy?.target||"",awaiting:"",enabled:req.enabled,threshold:int(req.threshold??(autoSplit?defaultLimit:8),6,24),hours:int(req.hours??24,1,720),
      ...(autoSplit?{autoSplit:true,criterion:"gain"}:{}),
      remaining:continuous?null:int(req.rounds??1,1,8),running:false,due:now(),minutes:int(req.minutes??10,1,10),
      activate,continuous,autoRollback:req.autoRollback===true,...(auditExam?{auditExam}:{}),...(exam?{exam,criterion:req.criterion??"gain",retryGentle:req.retryGentle===true}:{}),...(binding?{parent:binding.id,parentDigest:binding.digest}:{})};
    const notice=req.enabled?
      (autoSplit?"从已核对的纠正和已授权的稳定偏好中分组。每批选 6 至 "+policy.threshold+" 条，另外至少各留 2 条作回归验收和实答盲测。留题记录不参与权重更新或直接回复。样例不足时继续等待。":
        "每批 "+policy.threshold+" 条已确认的纠正或已单独授权的偏好样例，至少 2 条独立验收题。")+
      "两批间隔至少 "+policy.hours+" 小时，每批最多 "+policy.minutes+" 分钟。"+
        (continuous?"持续执行，直至关闭、失败或撤权。":"最多 "+policy.remaining+" 轮。")+
        (activate?"每轮允许自动启用通过留出、旧任务、基座、权重与实际推理复验的 LoRA 参数，基座不改写。":"仅生成候选，每次启用均需确认。"):
      "停止自动训练、自动启用和自动回退，保留现有模型。";
    const preview={...policy,onlyConfirmed:true,notice:notice+(activate?(exam||autoSplit?
      policy.criterion==="preserve"?" 指定实答题允许持平，丢题即停止。持平不代表有进步。":" 另需在独立实答题中相对基座、父版本都新增正确答案且没有退步。":" 另测独立通用题，若丢题则停止。持平不代表有进步。"):"")};
    if(autoSplit&&continuous)preview.notice+=" 与父版持平且未丢题时不切换，冷却后等待全新一批。退步或验证异常即暂停。";
    if(autoSplit&&activate)preview.notice+=" 启用后，随权重保留按版本计算的盲题和答案摘要，用于防止后续训练重用。清空样例不会删除权重及其摘要。";
    if(policy.retryGentle)preview.notice+=" 丢题时允许在原预算内从父版本减量重训一次。";
    if(auditExam)preview.notice+=" 选版通过后用另一组题按同一标准复核，复核失败不切换、不再重试。";
    if(policy.autoRollback)preview.notice+=" 启用后每 "+Math.min(24,policy.hours)+" 小时复测，最后一轮后仍继续，直至关闭策略。累计三次负反馈可提前复测，最短间隔 15 分钟。两次复测均稳定低于父版本才自动回退并暂停训练。每轮复测最多 "+policy.minutes+" 分钟。";
    return proposal(code,preview,async signal=>{
      if(options.approveDesktop)ensure(await options.approveDesktop(code,structuredClone(preview))===true,"已取消训练策略变更。");
      signal.throwIfAborted();check();
      if(activate)assertBinding(policy);
      else if(policy.enabled)ensure(authorized(policy),"训练目录或模型已改变。");
      forgetReview();
      data.policy=policy;log("policy","",policy.enabled?"enabled":"disabled");save();return learnState();
    });
  }
  function activate(req){
    const code="activateTraining";
    ensure(trainer&&isOpen()&&!data.paused&&typeof req.id==="string"&&req.id&&
      Object.keys(req).every(k=>["op","private","request","id","exam"].includes(k)),"请指定一个本机候选和独立实答题。");
    const id=req.id,policy=data.policy;
    const location=target(),previous=trainer.binding();
    const candidate=trainer.status().versions.find(v=>v.id===id);
    const round=data.training.find(r=>r.id===id);
    const pending=!!(round?.partition&&round.pendingReview&&round.qualified&&round.reviewKey);
    const digestForReview=()=>pending?trainer.pendingDigest(id):trainer.reviewedDigest(id);
    const expected=digestForReview();
    ensure((pending?candidate?.qualified:candidate?.approved&&round?.approved)&&candidate.checks?.anchors===true&&
      id!==previous.id&&candidate.parent===previous.id&&!round.activated&&!round.issue&&round.parent===previous.id&&round.checks>=2,
      "只能启用本档案已验收、尚未启用且直接继承当前版本的候选。");
    ensure(!round.partition||req.exam===undefined,"此候选只能使用原先留出的独立实答题。");
    const cases=round.partition?reviewSplit.review(data,round,center.usable).cases:examCases(req.exam,true);
    // Older approved rounds did not store a binding. Match the original
    // recorded metrics and require the same fresh comparison and live load.
    ensure(round.reviewKey?round.reviewKey===idHash([location,id,expected]):
      round.metrics&&candidate.metrics&&idHash(round.metrics)===idHash(candidate.metrics),
      "候选与原始训练记录不一致。");
    const resume=!!(policy&&!policy.activate&&policy.awaiting===id&&policy.remaining>0&&authorized(policy));
    const preview={id,parent:previous.id,...(round.partition?{blind:cases.length}:{exam:cases}),
      notice:(round.partition?"使用训练前封存的 "+cases.length+" 道盲测题。启用后随权重保留题目和答案的版本化摘要，清空样例不删除权重及其摘要。":"")+"仅本机复验并启用 "+id+"，当前版本 "+(previous.id||"基座")+
      "。独立实答须同时超过基座和父版且不丢题，并通过三项加载实答检查。权重历史保留。"+
      (resume?"继续已授权的剩余候选训练，不自动启用。":"启用后不沿用自动训练或回退授权。")};
    return proposal(code,preview,async signal=>{
      const deadline=Date.now()+600000;
      function guard(){
        signal.throwIfAborted();check();
        ensure(Date.now()<deadline&&isOpen()&&!data.paused&&data.policy===policy&&data.training.includes(round)&&
          !round.activated&&target()===location&&idHash(trainer.binding())===idHash(previous)&&
          digestForReview()===expected&&(!resume||authorized(policy)),"训练授权、候选或当前版本已变化。");
      }
      guard();
      if(options.approveDesktop)ensure(await options.approveDesktop(code,structuredClone(preview))===true,"已取消启用。");
      guard();forgetReview();
      const left=()=>Math.max(1,deadline-Date.now());
      const report=await compare(id,cases,guard,left(),expected,!!round.partition);
      guard();
      data.assessments=[report,...(data.assessments??[])].slice(0,24);
      if(!report.pass||!report.trend.consistent||report.vsBase.lost||report.vsParent.lost){
        if(pending){
          round.pendingReview=false;
          round.issue=round.summary="原盲测未证明进步，保留原模型，本轮不再换题或重试。";
          if(policy?.awaiting===id){policy.awaiting="";policy.reason=round.issue}
        }
        log("manual-declined",id,report.verdict);save();
        return {activated:false,selected:previous.id,report:visibleReport(report)};
      }
      save();guard();
      const result=await trainer.select(id,{guard,live:true,expected,review:report,
        ...(pending?{blindKeys:progress.blindKeys(id,cases)}:{}),timeout:left()});
      ensure(result.selected===id&&!result.invalidSelection&&result.probes===3,"候选未通过实际加载复验。");
      round.activated=true;round.probes=result.probes;round.progress=report;
      if(pending){round.approved=true;round.pendingReview=false;round.strict=true;round.summary="原盲测和重载检查均通过，已启用。";}
      round.summary=String(round.summary??"").replace("尚未启用。","已通过手动复验并启用。");
      log("manual-activated",id);
      if(policy)selected(id);else save();
      return {activated:true,selected:id,report:visibleReport(report)};
    });
  }
  function challenge(req){
    const code="challengeTraining";
    ensure(probe?.suites&&options.approveDesktop&&trainer&&isOpen()&&!data.paused&&!req.private&&
      Object.keys(req).every(k=>["op","request","private","id","kind"].includes(k)),
      "请单独授权本机个人权重的公开挑战。");
    const suite=probe.suites().find(s=>s.kind===req.kind);
    const previous=trainer.binding(),id=previous.id;
    ensure(suite&&id&&id===req.id,"请选择当前已启用的个人模型及公开挑战。");
    const location=target(),version=probe.version(),policy=data.policy;
    const lineage=trainer.reviewedLineage(id,previous.digest);
    const proof=idHash(suite.cases);
    ensure(version&&lineage.length&&lineage.every(item=>{
      const r=data.training.find(x=>x.id===item.id);
      return r?.approved&&r.activated&&!r.issue&&r.probes===3&&
        r.progress?.independent?.includes(proof)&&(!r.audit||r.audit.independent?.includes(proof))&&
        (item.id!==id||r.reviewKey===idHash([location,id,previous.digest]));
    }),"缺少此版本独立于挑战的训练及复验记录。");
    ensure(!progress.overlap(suite.cases,data.examples,lineage)&&
      !progress.overlap(suite.cases,[...(policy?.exam??[]),...(policy?.auditExam??[])])&&
      (data.assessments??[]).every(r=>!lineage.some(item=>item.id===r.candidate?.id)||r.independent?.includes(proof)),
      "公开挑战与训练或实答题重合，不能比较。");
    const preview={id,notice:"仅本机比较基座和当前个人模型 "+id+" 的"+suite.label+
      "能力。只使用内置公开题与固定方案规范，每版至多两次模型调用，确认后最多三分钟。将重新加载模型。"+
      "不使用个人任务，不联网，不改训练计划、问答版本或默认方案。"};
    return proposal(code,preview,async signal=>{
      function guard(){
        signal.throwIfAborted();check();
        ensure(isOpen()&&!data.paused&&policy===data.policy&&version===probe.version()&&location===target()&&
          idHash(trainer.binding())===idHash(previous),"授权、权重或基础模型已变化。");
      }
      guard();
      ensure(await options.approveDesktop(code,structuredClone(preview))===true,"已取消本次公开挑战。");
      guard();
      const budget=AbortSignal.any([signal,AbortSignal.timeout(180000)]);
      async function assess(base){
        budget.throwIfAborted();guard();
        // A fresh worker per side prevents reusing someone else's warm model.
        kill();
        let completed=0;
        const result=await suite.run(async(system,user,token)=>{
          guard();
          const text=await probe.ask(system,user,base,token,version);
          token.throwIfAborted();guard();completed++;
          return text;
        },budget,guard);
        budget.throwIfAborted();guard();
        ensure(completed===result.calls&&completed>0,"公开挑战没有完整结果。");
        return result;
      }
      try{
        const base=await assess(true),personal=await assess(false);
        guard();budget.throwIfAborted();
        return {kind:suite.kind,label:suite.label,id,base,personal,changed:false};
      }finally{kill()}
    });
  }
  function recover(req){
    const code="recoverBase";
    ensure(trainer&&isOpen()&&!data.paused&&Object.keys(req).every(k=>["op","private","request"].includes(k)),
      "只允许隔离本机失效的选择文件。");
    const location=target(),stamp=trainer.recoveryStamp();
    const preview={notice:"当前个人模型选择已失效。将停止自动训练与回退，隔离失效的选择文件并恢复基础模型。个人权重和历史记录保留。"};
    return proposal(code,preview,async signal=>{
      if(options.approveDesktop)ensure(await options.approveDesktop(code,structuredClone(preview))===true,"已取消恢复。");
      const guard=()=>{
        signal.throwIfAborted();check();
        ensure(isOpen()&&!data.paused&&target()===location&&trainer.recoveryStamp()===stamp,"选择文件或授权已变化。");
      };
      guard();forgetReview();data.policy=null;save();kill();
      const result=trainer.recoverBase(stamp,guard);
      ensure(!result.invalidSelection&&result.selected==="","未恢复基础模型，请核对当前选择。");
      log("training-recovered","");save();
      return {selected:"",recovered:true};
    });
  }
  function rollback(req) {
    const code = "rollbackTraining";
    ensure(trainer&&Object.keys(req).every(k=>["op","private","request"].includes(k)),"回退只接受本机已选版本。");
    const previous=trainer.binding(),current=trainer.status().versions.find(v=>v.id===previous.id);
    ensure(previous.id&&current?.approved,"已是基座，或当前版本无效。");
    const parent=current.parent,location=target();
    const preview={id:previous.id,parent,notice:"从 "+previous.id+" 回退到 "+(parent||"基座")+"，同时关闭自动训练，保留历史权重文件。"};
    return proposal(code,preview,async signal=>{
      if(options.approveDesktop)ensure(await options.approveDesktop(code,structuredClone(preview))===true,"已取消回退。");
      const guard=()=>{
        signal.throwIfAborted();check();
        const selected=trainer.binding();
        ensure(isOpen()&&target()===location&&selected.id===previous.id&&selected.digest===previous.digest,"模型选择或父版本已变化。");
      };
      guard();forgetReview();data.policy=null;save();kill();
      const result=await trainer.select(parent,{guard});
      log("training-rollback",previous.id,parent||"base");save();
      return {selected:result.selected,previous:previous.id};
    });
  }
  function manual(req={}) {
    const code = "trainNext";
    ensure(Object.keys(req).every(k=>["op","private","request","autoSplit"].includes(k))&&
      (req.autoSplit===undefined||typeof req.autoSplit==="boolean"),"请明确选择本轮取样方式。");
    const split=req.autoSplit?partition().split:undefined;
    ensure(!req.autoSplit||split,"自动分组至少需要 10 条可独立分组的合格记录。");
    const {free:pool,anchors,blind}=split??batch(),free=split?pool:pickBatch(pool);
    ensure(trainer&&pool.length>=6&&anchors.length>=2,"至少需要 6 条新样例和 2 条独立验收题及训练目录。");
    ensure(free.length,"同一任务的偏好不能拆分。请补充其他任务或独立纠正。");
    const preview=split?{activate:false,role:"review",autoSplit:true,items:free,
      notice:"只生成候选。下列 "+free.length+" 条中再按任务留出一部分。另留 "+anchors.length+
        " 道回归题、"+blind.length+" 道盲测题，不参与训练。启用时须用原盲测题复验。"}:
      {samples:free.map(pair),anchors:anchors.map(pair),activate:false,role:"review",items:[...free,...anchors],
      notice:"本轮只生成候选。下列 "+free.length+" 条样例分出独立留出题，另有 "+anchors.length+" 条只用于验收。"};
    const location=target(),parent=trainer.binding();
    const reviewed=idHash(split??[...free,...anchors]);
    return proposal(code,preview,async signal=>{
      if(options.approveDesktop)ensure(await options.approveDesktop(code,structuredClone(preview))===true,"已取消本轮训练。");
      signal.throwIfAborted();check();
      const selected=trainer.binding();
      ensure(isOpen()&&target()===location&&selected.id===parent.id&&selected.digest===parent.digest&&
        reviewed===idHash(split?partition().split??null:[...free,...anchors]),"训练目标或确认的样例已变化。");
      return train({free,anchors,blind},false,signal);
    });
  }
  function selected(id) {
    forgetReview();
    const p=data.policy;delete p.guard;
    if(!p.activate&&p.awaiting&&p.awaiting===id&&authorized(p)&&p.remaining>0){
      p.enabled=true;p.awaiting="";
    }else{p.enabled=false;p.awaiting=""}
    log("selected",id||"base");save();
  }
  return {status:learnState, ready, noteRating, reviewDue, reviewActive, progressCheck, configure, activate, challenge, recover, rollback, manual, selected,
    trainingReview,forgetReview,
    scheduled:signal=>{
      signal.throwIfAborted();
      const rows=dueBatch();
      ensure(rows,"本轮训练未到期或授权已变化。");
      return train(rows,true,signal);
    }};
}
module.exports={trainingBinding,createTraining,foreground};
