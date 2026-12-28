"use strict";
const journal=require("./feedbackCenter.cjs");
const progress=require("./progressV8.cjs");
const reviewSplit=require("./reviewSplit.cjs");
const {randomUUID,randomBytes,createHmac}=require("node:crypto");
const ensure=(ok,msg)=>{if(!ok)throw Error(msg)};
const words=(s,max=512)=>{ensure(typeof s==="string"&&s.trim()&&s.length<=max&&!/[\x00\u202a-\u202e]/.test(s),"字段为空或过长。");return s.trim()};
const sensitive=/密钥|密码|身份证|私钥|口令|助记词|验证码|token\s*[:=]|bearer\s+|api.?key|password|secret|sk-[a-z0-9_-]{10,}|<\||\|>|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\p{Cf}]/iu;
function pair(raw){
  const question=words(raw?.question),answer=words(raw?.answer);
  ensure(!sensitive.test(question+"\n"+answer)&&!journal.privateText(question)&&!journal.privateText(answer),"不接收个人联系方式、路径、链接、凭证或模型控制标记。");
  return {question,answer};
}
// An instruction to request external help cannot be an automatic target or
// blind reference. A person can still review legitimate API-related material.
function delegates(answer){
  const normalized=answer.normalize("NFKC").replace(/\s+/gu," ").trim();
  return /(?:^|[，,。.!！?？:：])\s*(?:请|优先|直接|需要|先|再|建议|应当|必须|总是|自动|可以|以后|我会|改为|每次|都|去|让|交给)*(?:调用|使用|询问|请求|转交给|交给|求助|转到|转向|启用|切换到|让)(?:外援|云端|云模型|外部(?:模型|服务|接口)|远程(?:模型|服务|接口)|api\b)|(?:^|[.?!:])\s*(?:please |always |first |automatically )*(?:ask|use|call|query|send (?:it )?to|delegate to) (?:an? |the )?(?:cloud|external|remote|api\b)/iu.test(normalized);
}
// Per-profile state. Only an unexpired preview can turn an earlier answer into
// a correction. Holdouts are excluded from recall and from the optimizer.
function createExamples({data,center,now,save,log,proposal,check,approveDesktop,authorized,assertBinding}) {
  let feedback = null;
  // Do not retain provider text. During this session, recognize copies of
  // recent answers by a salted digest, independent of renderer-supplied tags.
  const external=new Map(),salt=randomBytes(32);
  const fingerprint=text=>createHmac("sha256",salt).update(text.normalize("NFKC").trim().replace(/\s+/gu," ")).digest("hex");
  function noteExternal(text){
    const id=fingerprint(text);
    external.set(id,now()+3600000);
    if(external.size>128)external.delete(external.keys().next().value);
  }
  function automaticAnswer(answer,verifiedTool=false){
    return !delegates(answer)&&(verifiedTool||!(external.get(fingerprint(answer))>now()));
  }
  function clearOffer() { feedback=null }
  function clear() { clearOffer();external.clear() }
  function offer(req, result) {
    feedback=null;
    const q=req.text?.trim();
    if(req.private!==true&&q&&q.length<=512&&!req.excerpt&&!req.history?.length&&!sensitive.test(q)&&!journal.privateText(q)&&result?.response&&result.via!=="correction"&&!result.memoryUsed){
      feedback={question:q,id:randomUUID(),until:Date.now()+600000};
      result.feedbackId=feedback.id;
    }
  }
  function relevant(question) {
    return data.examples.find(item => item.role === "learn" && !item.preferenceKey && !reviewSplit.reserved(item) &&
      (!item.feedbackEngine || item.feedbackEngine === "companion") &&
      item.question === question && center.usable(item));
  }
  function assertSeparate(rows){
    ensure(!rows.some(reviewSplit.exclusions(data.examples)),"自动留出的回归题和盲测题不能再用于学习。");
  }
  function corrections(req,context,feedbackEngine){
    if(req.feedbackId!==undefined){
      ensure(feedback&&feedback.id===req.feedbackId&&feedback.until>Date.now()&&!req.samples&&!req.question,"当前回答已失效，请重新核对问答。");
      req={...req,question:feedback.question};
    }
    const samples=req.samples??[req];
    ensure(Array.isArray(samples)&&samples.length>=1&&samples.length<=24,"请提交 1 至 24 条本人核对的纠正。");
    ensure(req.holdout===undefined||typeof req.holdout==="boolean","请明确样例用途。");
    const role=req.holdout===true?"anchor":"learn";
    if(role==="anchor")ensure(data.examples.filter(x=>x.role==="anchor").length+samples.length<=24,"独立验收题最多 24 条。");
    // Only the trusted software bridge can mark generated examples. If and
    // only if new submissions would overfill the pool, propose retiring the
    // oldest consumed software examples. Never trim manual corrections,
    // untouched examples, anchors or weights, including on a failed preview.
    const retireCount=Math.max(0,data.examples.filter(x=>!x.preferenceKey).length+samples.length-120);
    const policy=data.policy;
    const retiring=retireCount&&context&&role==="learn"&&policy?.enabled&&policy.continuous&&authorized(policy)?
      data.examples.filter(x=>x.role==="learn"&&x.generated===true&&x.used).slice(0,retireCount):[];
    ensure(retiring.length===retireCount,"样例池最多 120 条，请先核对并清理旧样例。");
    const normalize=text=>text.normalize("NFKC").toLowerCase().replace(/[\s\p{C}\p{P}]/gu,"");
    const seen=new Set(data.examples.map(x=>normalize(x.question)));
    const distinct=new Set(data.examples.filter(x=>x.role!==role).map(x=>normalize(x.answer)));
    const items=Array.from(samples,s=>{
      const p=pair(s),key=normalize(p.question);
      ensure(key&&!seen.has(key),"问题已存在或没有有效文本。");seen.add(key);
      ensure(!distinct.has(normalize(p.answer)),"训练和验收不能共用答案。");
      if(feedbackEngine)ensure(!data.examples.some(x=>normalize(x.answer)===normalize(p.answer)),"这条答案已经保留，请提供不同的案例。");
      const manualOnly=!automaticAnswer(p.answer,!!context);
      return {id:randomUUID(),...p,role,at:now(),used:"",...(manualOnly?{manualOnly:true}:{}),...(context?{generated:true,sourceEngine:"software"}:{}),
        ...(feedbackEngine?{feedbackEngine,sourceEngine:feedbackEngine}:req.feedbackId?{sourceEngine:"companion"}:{})};
    });
    assertSeparate(items);
    if((data.policy?.enabled||data.policy?.guard?.active)&&data.policy.exam)
      ensure(!progress.overlap(data.policy.exam,items),"请勿将独立实答题或参考答案当作训练样例。");
    if((data.policy?.enabled||data.policy?.guard?.active)&&data.policy.auditExam)
      ensure(!progress.overlap(data.policy.auditExam,items),"请勿将复核题或参考答案当作训练样例。");
    const source=context?{software:context.software,version:context.version}:{};
    const notice=(feedbackEngine?"来源引擎 "+feedbackEngine+"。仅保存下列问答，不附带历史消息、页面或摘录。\n":"")+(context?.notice?words(context.notice,600)+"\n":"")+(role==="anchor"?
      "以下问答只参与验收，不用于更新参数或直接回复。":feedbackEngine&&feedbackEngine!=="companion"?"以下问答将保存为本人确认的纠正，可用于授权后的本机训练。":"以下问答将保存为本人确认的纠正，可用于直接回复及经授权的本机训练。")+
      (items.some(x=>x.manualOnly)?"\n含近期外部答复或要求调用外部服务的内容。相关条目不用于自动训练或自动验收。":"")+
      (data.policy?.enabled&&data.policy.activate?"当前策略允许通过复验后自动切换模型。":"")+
      (retireCount?"\n样例池容量不足。确认将同时移除最早已用于训练的 "+retireCount+" 条软件示例，停止用这些示例直接回答。人工纠正、验收题和现有模型不会删除。取消将保留全部现有样例。":"");
    const preview={items,role,...source,notice,...(retireCount?{retireCount,retireIds:retiring.map(v=>v.id)}:{})};
    return proposal("correction",preview,async signal=>{
      if(approveDesktop)ensure(await approveDesktop("correction",structuredClone({...preview,retiring}))===true,"已取消保存样例。");
      signal.throwIfAborted();check();
      if(retireCount){
        assertBinding(policy);
        ensure(data.policy===policy&&policy.enabled&&retiring.every(x=>data.examples.includes(x)),"样例或授权已改变，请重新核对。");
        data.examples=data.examples.filter(x=>!retiring.includes(x));log("software-examples-retired",String(retireCount));
      }
      feedback=null;data.examples.push(...items);log("examples",String(items.length),role);save();return {accepted:items.length};
    });
  }
  function batch(automatic=false,partition=false){
    const excluded=partition?null:reviewSplit.exclusions(data.examples);
    const allowed=x=>!automatic||!x.manualOnly&&!delegates(x.answer);
    const seen=new Set();
    const free=data.examples.filter(x=>{
      if(x.used||x.role!=="learn"||excluded?.(x)||!allowed(x)||!center.usable(x)||journal.privateText(x.question)||journal.privateText(x.answer))return false;
      const label=x.answer.normalize("NFKC").toLowerCase().replace(/[\s\p{C}\p{P}]/gu,"");
      if(seen.has(label))return false;
      seen.add(label);return true;
    });
    const anchors=data.examples.filter(x=>x.role==="anchor"&&allowed(x)).slice(0,24);
    return {free,anchors};
  }
  return {corrections, relevant, batch, assertSeparate, offer, clearOffer, clear, noteExternal, automaticAnswer};
}
module.exports={createExamples, pair, sensitive};
