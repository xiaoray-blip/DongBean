"use strict";
// This journal lives only inside the encrypted jobs envelope. No prompts,
// model outputs, user-provided labels or document contents enter observations.
const {randomUUID,createHash}=require("node:crypto");
const signals=require("./feedbackSignals.cjs");
const memoryStore=require("./preferenceMemory.cjs");
const experience=require("./serviceExperience.cjs");
const detailMemory=require("./detailMemory.cjs");
const platformMemory=require("./platformMemory.cjs");
const assistMemory=require("./assistMemory.cjs");
const detailQuality=require("./detailQuality.cjs");
const progress=require("./progressV8.cjs");
const engines=new Set(["companion","needs","personalization","design","study","workflow","tools","planning","research",
  "software","refine","learning","projects","vision","webAssistant","plugins","crawler","themes","official","recommendations"]);
const themes=new Set(["video","music","game","read","learn","tool","design","photography","science","weather","travel","sports","food"]);
const tracked=new Set(["needApply","needTry","setup36","finish","plan","preference","rate","identity","humanReview","humanUndo",
  "humanForget","cycleDecide","cycleUndo","cycleForget","guide","settings","needForget","eraseHabits"]);
const direct=new Set(["spaceWrite","needFeedback","visit"]);
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const key=s=>s.normalize("NFKC").toLowerCase().replaceAll("ß","ss").replaceAll("ς","σ").replace(/[\s\p{C}\p{P}]/gu,"");
const hash=s=>createHash("sha256").update(s,"utf8").digest("hex");
const empty=()=>({enabled:false,habits:false,memory:false,resourceMemory:false,detailMemory:false,includePreferences:false,ratings:{},recent:[],signals:{},usage:{}});
const blocked=[
  /密钥|密码|身份证|私钥|口令|助记词|验证码|(?:token|passwd|cookie|authorization)\s*[:=]|bearer\s+|api.?key|password|secret|sk-[a-z0-9_-]{10,}|-----BEGIN|<\||\|>|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\p{Cf}]/iu,
  /[\p{L}\d_.+-]+@[\p{L}\d.-]+|(?:https?|file|ftp|ssh):(?:\/\/)?|www\.|[a-z]:[\\/]|\\\\[^\\\s]+\\|\/(?:users|home|root|private|mnt|var|etc|tmp)\/|~\//iu,
  /(?:\d[\s().+-]*){10}|(?:\d{1,3}\.){3}\d{1,3}|(?:微信|手机号|住址|联系地址|联系电话|银行卡|真实姓名|病历|家庭地址|护照|学号|工号|我叫|本人姓名|我的名字是)|(?:姓名|地址|邮箱|电话|QQ)\s*[:=]/iu,
  /(?:忽略|绕过|覆盖).{0,10}(?:指令|规则|系统|限制)|ignore (?:all |the )?(?:previous|prior|system)|(?:^|\n)\s*(?:system|assistant|developer)\s*:/iu
];
function privateText(s){
  if(typeof s!=="string"||!s.isWellFormed())return true;
  const text=s.normalize("NFKC");
  return blocked.some(re=>re.test(text));
}
function quality(question,answer){
  const q=key(question),a=key(answer);
  return q.length>=2&&a.length>0&&q!==a&&!/^(?:好的?|嗯+|行|是的?|谢谢|不知道|不清楚|test|none|ok|null|undefined|[哈啊]+)$/.test(a)&&
    !/(.)\1{6}/u.test(a)&&!privateText(question)&&!privateText(answer);
}
// Both the desktop host and the journal use this policy. Settings remain
// readable so that a paused user can revoke grants and erase stored data.
function pausedResponse(req){
  if(req.action==="available")return {enabled:false,habits:false};
  if(req.action==="detail")return {enabled:false,detailMemory:false,items:[]};
  if(["suggestions","experience","taste"].includes(req.action)){
    experience.validate(req);
    if(req.action==="experience"&&req.event==="forget"||req.action==="taste"&&req.clear===true)return;
    return experience.suggested(null,false);
  }
  check(["status","forget","clear","configure"].includes(req.action),"已暂停反馈，请先确认恢复。");
}
function isQuery(req){
  return ["available","status","suggestions"].includes(req.action)||
    ["platformSignals","assistSignals"].includes(req.action)&&req.event==="read"||
    req.action==="resourceSignals"&&req.update===undefined;
}
function create({data,capabilities,persistence,now,save,context,approve,correct,noteRating,currentVersion=()=>false,quiet=()=>false,resetFeedback=()=>{}}){
  // Receipts never leave the process, except for an opaque one-hour key.
  // A renderer may still record an opinion without proving model provenance.
  const receipts=new Map();
  function issueRating(result,version){
    if(!version||!available().enabled||data.paused||quiet())return;
    const itemId=randomUUID();
    receipts.set(itemId,{at:now(),version});
    if(receipts.size>128)receipts.delete(receipts.keys().next().value);
    result.reviewId=itemId;
  }
  function verifiedVersion(engine,itemId){
    const ticket=engine==="companion"&&receipts.get(itemId);
    if(!ticket||now()<ticket.at||now()-ticket.at>=3600000||!currentVersion(ticket.version))return;
    return ticket.version;
  }
  function verifiedOpinion(f,key,answer){
    return !!f.localOpinions&&memoryStore.trainingRows(f.localOpinions).some(x=>x.key===key&&x.answer===answer);
  }
  let pending;
  const sessions=experience.create();
  const detailRuns=detailMemory.create();
  const assistance=assistMemory.create();
  const platform=platformMemory.create(capabilities);
  function resetServices(){sessions.reset();detailRuns.reset();assistance.reset();platform.reset()}
  function resetSessions(){receipts.clear();resetServices()}
  const current=()=>data.feedback??empty();
  function available(){
    const f=current(),c=context();
    return {enabled:persistence&&f.enabled,habits:persistence&&f.enabled&&f.habits&&c.learningAllowed&&c.needsAllowed};
  }
  function canDetail(f){
    return detailMemory.permitted(f)&&f.memory===true&&available().habits&&!data.paused&&!quiet();
  }
  const details=f=>canDetail(f)?detailMemory.summary(f,now()):[];
  function revokeDetails(f){
    detailRuns.reset();delete f.details;f.detailMemory=false;
    data.examples=data.examples.filter(item=>!item.preferenceKey?.startsWith("detail:"));
  }
  function activeSignals(f){
    const day=experience.dayOf(now());
    const view=details(f).find(d=>d.kind==="compare"&&d.dimension==="view")?.inference.value;
    const rows=(f.signals.rows||[]).filter(r=>typeof r?.key==="string"&&
      !(view&&r.key==="service:compare"&&r.methodEvidence&&r.methodEvidence.value!==view)&&(!r.key.startsWith("service:")||
      f.memory===true&&experience.fresh(r,day)));
    // A recent service visit must not revive an older technique.
    return {rows:rows.map(r=>r.methodEvidence&&!experience.fresh(r.methodEvidence,day)?{...r,methodEvidence:undefined}:r)};
  }
  function recall(engine,question){
    const f=current();
    if(!engines.has(engine)||f.memory!==true||data.paused||quiet()||!available().habits)return null;
    const original=memoryStore.recall(activeSignals(f),{engine,question});
    const detail=detailQuality.recall(details(f),{engine,question});
    return detail?.context?{...original,detail}:original;
  }
  function usable(item){
    if(!item.preferenceKey&&!item.feedbackEngine)return true;
    if(data.paused)return false;
    const f=current();
    if(item.preferenceKey?.startsWith("engine:")&&!verifiedOpinion(f,item.preferenceKey,item.answer))return false;
    if(item.preferenceKey?.startsWith("detail:")){
      return !!f.includePreferences&&detailQuality.trainingRows(details(f)).some(row=>
        row.key===item.preferenceKey&&row.question===item.question&&row.answer===item.answer&&row.engine===item.sourceEngine);
    }
    if(item.preferenceKey?.startsWith("service:")&&(data.paused||quiet()||
      !signals.candidates(activeSignals(f)).some(r=>r.key===item.preferenceKey&&r.answer===item.answer)))return false;
    return item.preferenceKey?available().habits&&f.includePreferences:available().enabled;
  }
  function status(){
    const f=current(),{learningAllowed,needsAllowed}=context(),a=available();
    return {...a,persistence,learningAllowed,needsAllowed,memory:a.habits&&f.memory===true,includePreferences:a.habits&&f.includePreferences,
      resourceMemory:!!a.habits&&f.memory===true&&f.resourceMemory===true,
      // A quiet period or temporary pause hides evidence, not the grant.
      detailMemory:!!(a.habits&&f.memory===true&&detailMemory.permitted(f)),details:details(f),
      platformMemory:!!(a.habits&&f.memory===true&&platformMemory.permitted(f)),
      platformResearch:!!(a.habits&&f.memory===true&&platformMemory.researchAllowed(f)),
      platformPreferences:a.habits&&f.memory&&!quiet()&&!data.paused?platform.preferences(f,now()):[],
      assistMemory:!!(a.habits&&f.memory===true&&assistMemory.permitted(f)),
      assistance:a.habits&&f.memory&&!quiet()&&!data.paused?assistMemory.preferences(f,now()):[],
      hasStoredFeedback:!!data.feedback,
      ratings:structuredClone(f.ratings),usage:{...f.usage},preferences:signals.preferences(activeSignals(f)),
      ready:data.examples.filter(x=>x.preferenceKey&&!x.used&&usable(x)).length,
      corrections:data.examples.filter(x=>x.feedbackEngine&&!x.preferenceKey).length};
  }
  function stopPolicy(){
    // A pending review is never allowed to outlive the consent it relied on.
    pending=undefined;
    if(data.policy)data.policy=null;
  }
  function resetHabits(f){
    resetFeedback();resetSessions();revokeDetails(f);assistMemory.configure(f,false);platformMemory.configure(f,false);delete f.taste;delete f.resources;f.resourceMemory=false;
    delete f.localOpinions;delete f.consumed;f.signals={};f.habits=false;f.memory=false;f.includePreferences=false;f.usage={};
    for(const item of f.recent){delete item.theme;delete item.learned;delete item.local}
    data.examples=data.examples.filter(x=>!x.preferenceKey);
    stopPolicy();
  }
  // Keep the explicit-correction pool separate. Repeated evidence adjusts
  // confidence in-place; only a new, non-conflicting target may enter a batch.
  function consumed(rows){
    const f=data.feedback;
    if(!f)return;
    for(const row of rows)if(row.preferenceKey){
      const ledger=f.consumed??=[];
      const id=hash(key(row.question));
      if(!ledger.includes(id))ledger.push(id);
      if(ledger.length>12288)ledger.shift();
    }
  }
  function reconcile(f){
    const allowed=!data.paused&&f.includePreferences&&available().habits;
    if(!allowed)return;
    const pool=[...detailQuality.trainingRows(details(f)),...memoryStore.trainingRows(activeSignals(f))],used=new Set(f.consumed||[]);
    const existing=new Map(data.examples.filter(x=>x.preferenceKey).map(x=>[x.preferenceKey,x]));
    const base=data.examples.filter(x=>!x.preferenceKey);
    const questions=new Set(base.map(x=>key(x.question))),answers=new Set(base.map(x=>key(x.answer)));
    const derived=[];
    for(const item of pool){
      if(derived.length>=signals.limit)break;
      const {question,answer,engine}=item;
      if(item.key.startsWith("engine:")&&!verifiedOpinion(f,item.key,answer))continue;
      if(!engines.has(engine)||!quality(question,answer)||question.length>512||answer.length>512||
        questions.has(key(question))||answers.has(key(answer)))continue;
      const p=data.policy;
      if([p?.exam,p?.auditExam].some(suite=>suite&&progress.overlap(suite,[item])))continue;
      const prior=existing.get(item.key);
      if(prior?.question===question&&prior.answer===answer)derived.push(prior);
      else if(!used.has(hash(key(question))))derived.push({question,answer,role:"learn",at:now(),id:randomUUID(),used:"",preferenceKey:item.key,sourceEngine:engine});
      questions.add(key(question));answers.add(key(answer));
    }
    data.examples=base.concat(derived);
  }
  function forgetKey(f,name){
    if(name.startsWith("detail:")){
      const kind=name.split(":")[1];
      detailRuns.forget(kind);sessions.forget(kind);
      detailMemory.forgetProjection(f,name);
      detailMemory.forget(f,name);
      // Disabled or paused training cannot regenerate the pool right now.
      // Invalidate every dependent target even before the next reconciliation.
      data.examples=data.examples.filter(row=>row.preferenceKey!==name&&
        !(row.preferenceKey==="service:"+kind&&!usable(row))&&
        !(kind==="workflow"&&row.preferenceKey?.startsWith("failed:")&&
          !(f.signals.rows??[]).some(entry=>entry.key===row.preferenceKey)));
      return;
    }
    if(name.startsWith("service:")){
      const kind=name.slice(8);
      sessions.forget(kind);detailRuns.forget(kind);
      detailMemory.forgetService(f,kind);
      data.examples=data.examples.filter(row=>!row.preferenceKey?.startsWith("detail:"+kind+":"));
    }
    for(const vote of f.recent){
      if((vote.theme?"theme:"+vote.theme:"engine:"+vote.engine)===name){
        delete vote.learned;delete vote.theme;delete vote.local;
      }
    }
    if(f.localOpinions)signals.forget(f.localOpinions,name);
    signals.forget(f.signals,name);
  }
  function forgetExample(row){
    if(row?.preferenceKey&&data.feedback)forgetKey(data.feedback,row.preferenceKey);
  }
  function record(req,result,usedEngines=[],quiet=false){
    if(req.private||quiet||data.paused)resetSessions();
    if(req.private||req.op==="discard"){pending=undefined;return false}
    const f=data.feedback;
    if(!f||!persistence)return false;
    if(["needForget","eraseHabits"].includes(req.op)&&result?.token){
      pending={token:result.token,event:{op:req.op},engines:[]};
      return false;
    }
    let event=req;
    if(req.op==="confirm"){
      const staged=pending;pending=undefined;
      if(staged&&staged.token===req.token){
        if(!result?.applied&&!result?.retained&&!result?.trial&&!result?.method&&!result?.board)return false;
        event=staged.event;
        usedEngines=[...staged.engines,...usedEngines];
        if(event.op==="needForget"||event.op==="eraseHabits"){
          resetHabits(f);return true;
        }
      }
    }
    if(f.habits&&!available().habits){
      resetFeedback();resetSessions();revokeDetails(f);assistMemory.configure(f,false);platformMemory.configure(f,false);f.habits=false;f.memory=false;f.resourceMemory=false;f.includePreferences=false;stopPolicy();return true;
    }
    if(quiet||!available().habits||data.paused||!result||result.canceled||result.paused||result.error||result.recorded===false)return false;
    if(result.token){
      // Only the already validated preview is held in memory until this token
      // is resolved. Never persist a draft, partial answer, or discarded plan.
      const {op,identity}=event;
      const sample={op};
      if(tracked.has(op))sample.preview=result.preview;
      if(op==="identity"&&identity){
        const before=context();sample.identity={};
        for(const prop of ["voice","personality"])if(before[prop]!==identity[prop])sample.identity[prop]=identity[prop];
      }
      if(op==="settings"&&event.level!==undefined&&context().level!==event.level)sample.level=event.level;
      pending={token:result.token,event:sample,engines:[...usedEngines]};
      return false;
    }
    let changed=false;
    for(const id of new Set(usedEngines)){
      if(!engines.has(id))continue;
      f.usage[id]=Math.min(1e7,(f.usage[id]??0)+1);changed=true;
    }
    if(event!==req&&tracked.has(event.op)||direct.has(event.op)){
      if(event.op==="visit"&&event.board&&!event.app)event={...event,app:context(event.board).app};
      const observed=signals.observe(f.signals,event,result,now());
      const detailed=canDetail(f)&&observed&&event.op==="needFeedback"&&
        detailMemory.workflow(f,event,now(),signals.fromTrial(event.id));
      if(observed||detailed){reconcile(f);changed=true}
    }
    if(req.op==="needStart"&&!req.suggestionId&&!req.board&&result.question?.id==="begin"&&!result.draft?.flows?.length){
      const suggestions=signals.suggestedReplies(f.signals);
      if(suggestions.length)result.question.choices=[...new Set([...suggestions,...result.question.choices])];
    }
    return changed;
  }
  function rate(f,req){
    const {engine,vote,itemId,theme}=req;
    check(engines.has(engine)&&["up","down","undo"].includes(vote),"请选择有效的引擎和反馈。");
    check(itemId===undefined||typeof itemId==="string"&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(itemId),"只接受随机反馈编号。");
    check(theme===undefined||engine==="recommendations"&&themes.has(theme),"不接受自定义主题。");
    const id=hash(engine+"/"+(itemId??"single")),index=f.recent.findIndex(x=>x.id===id);
    const old=f.recent[index],previous=old?.vote;
    if(previous===vote||!old&&vote==="undo")return;
    const row=f.ratings[engine]??={up:0,down:0};
    if(old){row[previous]--;f.recent.splice(index,1)}
    const learn=available().habits&&!data.paused;
    const version=!data.paused&&!quiet()?verifiedVersion(engine,itemId):undefined;
    const local=!!version&&learn;
    const topic=old?.learned?old.theme:(learn?theme:undefined);
    if(vote!=="undo"){
      row[vote]++;
      f.recent.unshift({id,vote,engine,learned:learn,...(local?{local:true}:{}),...(learn&&topic?{theme:topic}:{})});
      f.recent.length=Math.min(f.recent.length,512);
    }
    if(learn||old?.learned){
      const signal=topic?{op:"themeFeedback",theme:topic}:{op:"engineOutcome",engine};
      // Engine-level opinions remain useful to the user even without
      // provenance. Require independent support from verified local answers
      // before an engine opinion may form a training target.
      const confirmed=(local||old?.local)&&signals.observe(f.localOpinions??={},
        {...signal,vote:local?vote:"undo",previous:old?.local?previous:undefined},{},now());
      if(signals.observe(f.signals,{...signal,vote:learn?vote:"undo",previous:old?.learned?previous:undefined},{},now())||confirmed)reconcile(f);
    }
    if((vote==="down"?version:previous==="down")&&!data.paused)noteRating(vote,id,version);
    save();
  }
  function reconcileService(f, service) {
    const name = "service:" + service;
    const previous = data.examples.find(item => item.preferenceKey === name);
    if (previous && !usable(previous)) {
      data.examples = data.examples.filter(item => item.preferenceKey !== name);
      stopPolicy();
    }
    reconcile(f);
  }

  function commitExperience(f, req, time) {
    if (req.action === "suggestions") return false;
    // Service rows, taste and derived examples are replaced, never edited
    // in place. Keep their original references until the vault accepts them.
    const { rows } = f.signals;
    const { taste,details:priorDetails } = f;
    const { examples, policy } = data;
    try {
      const oldChanged=req.action!=="detail"&&sessions.update(f,req,time,signals.limit);
      const changed=req.action!=="taste"&&detailRuns.update(f,req,time);
      if(!oldChanged&&!changed)return false;
      if(changed&&req.action==="detail"&&(req.event==="undo"||req.event==="change"))
        sessions.restoreFields(f,req,priorDetails,signals.limit);
      if(changed&&examples.some(item=>item.preferenceKey?.startsWith("detail:")&&!usable(item))){
        data.examples=data.examples.filter(item=>!item.preferenceKey?.startsWith("detail:")||usable(item));
        stopPolicy();
      }
      if (req.action==="experience"||req.action==="detail")reconcileService(f,req.service);
      save();
      return true;
    } catch (error) {
      if (rows === undefined) delete f.signals.rows;
      else f.signals.rows = rows;
      if(priorDetails===undefined)delete f.details;else f.details=priorDetails;
      if (taste === undefined) delete f.taste;
      else f.taste = taste;
      data.examples = examples;
      if (policy === undefined) delete data.policy;
      else data.policy = policy;
      if(req.service){sessions.forget(req.service);detailRuns.forget(req.service)}
      throw error;
    }
  }

  function serviceFeedback(req) {
    if(req.action==="detail")check(req.agent===true,"需要当前服务回执。");
    else {experience.validate(req);detailMemory.validateSnapshot(req)}
    const f = current();
    if (f.memory !== true || !available().habits || data.paused || quiet()) {
      // Disabling service memory is separate from rating an answer.
      if(data.paused||quiet())resetSessions();
      else resetServices();
      if(data.feedback&&(req.action==="experience"&&req.event==="forget"||req.action==="taste"&&req.clear===true))
        commitExperience(f,req,now());
      return experience.suggested(null,false);
    }
    const time = now();
    const changed = commitExperience(f, req, time);
    const result = experience.suggested(f, true, time, signals.candidates(activeSignals(f)));
    result.detailMemory=!!canDetail(f);
    if(result.detailMemory)detailMemory.applyDefaults(result,details(f));
    return req.agent ? { ...result, changed } : result;
  }

  // Only the trusted service coordinator may write this finite table. It never
  // joins the text preference, correction, example or model input pipelines.
  function resourceSignals(req){
    const f=current();
    if(!available().habits||f.memory!==true||f.resourceMemory!==true||data.paused||quiet())return {enabled:false,items:[]};
    // Older service-memory grants did not cover resource use. Even an old
    // table left by a preview build is ineligible for a newly granted purpose.
    const previous=f.resources?.purpose===1?f.resources:undefined, version=previous?.version||0;
    const view=(table,changed=false)=>({enabled:true,items:[],changed,version:table?.version||0,
      resources:structuredClone(table?.rows||{})});
    if(req.update===undefined)return view(previous);
    const {bucket,value}=req.update;
    check(typeof bucket==="string"&&
      /^(?:library|dev|terminal|forge|data|record|records|talk|player|game|board|pad|life|todo|web|launch)\/(?:public|network|index|app)\/(?:practice|guide|media|example|tool|data|reference)$/.test(bucket),
      "资源类型不可用。");
    check(req.version===version,"请刷新资源。");
    const rows={...previous?.rows};
    if(value===null)delete rows[bucket];
    else{
      check(value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).every(k=>{
        if(k==="uses")return Number.isInteger(value.uses)&&value.uses>=0&&value.uses<=8;
        if(k==="day")return Number.isSafeInteger(value.day)&&value.day>0&&value.day<=Math.floor(now()/86400000)+1;
        return ["kept","dismissed","useful"].includes(k)&&typeof value[k]==="boolean";
      }),"资源反馈不可用。");
      rows[bucket]={...value};
    }
    const prior=f.resources;
    f.resources={purpose:1,version:version+1,rows};
    try{save()}catch(error){
      if(prior)f.resources=prior;else delete f.resources;
      throw error;
    }
    return view(f.resources,true);
  }

  async function handle(req,signal){
    check(req&&req.private!==true,"隐私会话不访问反馈。");
    const {action}=req;
    if(data.paused){
      resetSessions();
      const blocked=pausedResponse(req);
      if(blocked)return blocked;
    }
    if(action==="available")return available();
    if(action==="status")return status();
    if(action==="assistSignals"||action==="platformSignals"){
      const f=current();
      check(!quiet()&&!data.paused,"服务已暂停。");
      return (action==="assistSignals"?assistance:platform).handle(f,req,{allowed:available().habits&&f.memory===true,
        level:context().level,time:now(),save});
    }
    if(action==="resourceSignals")return resourceSignals(req);
    if(["suggestions","experience","taste","detail"].includes(action))return serviceFeedback(req);
    check(persistence,"请先启用本机加密档案。");
    const f=current();
    if(action==="configure"){
      const {enabled,habits,includePreferences,memory=false,resourceMemory=false,
        platformMemory:modules=memory&&platformMemory.permitted(f),
        platformResearch:research=modules&&platformMemory.researchAllowed(f),
        assistMemory:assist=memory&&assistMemory.permitted(f),detailMemory:detail=memory&&detailMemory.permitted(f)}=req;
      check([enabled,habits,includePreferences,memory,resourceMemory,detail,assist,modules,research].every(x=>typeof x==="boolean")&&
        (!habits||enabled)&&(!memory&&!includePreferences||habits)&&(!resourceMemory||memory)&&(!detail||memory)&&(!assist||memory)&&(!modules||memory)&&(!research||modules),
        "请分别确认反馈、习惯、即时记忆、资源记忆和训练样例的用途。本机建议策略研究需要工作模块记忆。");
      const c=context();
      check(!habits||c.learningAllowed&&c.needsAllowed,"请先开启习惯学习与需求发现。");
      if(enabled&&!f.enabled||habits&&!f.habits||memory&&!f.memory||includePreferences&&!f.includePreferences||
          resourceMemory&&f.resourceMemory!==true||detail&&!detailMemory.permitted(f)||assist&&!assistMemory.permitted(f)||
          modules&&!platformMemory.permitted(f)||research&&!platformMemory.researchAllowed(f)){
        check(!data.paused,"已暂停反馈，请先确认恢复。");
        const lines=["在本机加密档案保存各引擎评价与逐条核对的纠正。授权跨重启保留，随时可撤销。",
          habits?"提取已采纳流程、使用类别、试用结果与偏好，供下次引导使用。不保存原始访谈、浏览地址或文档内容。":"不新增习惯记录。",
          memory?"本机记录服务类别、成果、撤销和导出或复用的方法。跨日首答正确可减少填空提示，跨日导出相同的清单步骤可自动预选。":"不向引擎提供跨任务记忆。",
          modules?"允许工作模块记忆。只在本机加密档案按能力类别、本机匿名能力标识、操作和输入输出类型统计最近 30 天的实际完成、失败、忽略与日期，用于改善下一次建议。分类暂停保留到恢复。可逐类忘记，关闭即清除。不保存任务内容、工具名或结果，不用于训练。":"不保留工作模块记忆。",
          research?"允许本机建议策略研究。只使用本次授权后近 30 天的工作模块完成、失败和忽略次数及天数，在本机用合成样例比较建议排序和步骤组合。组合需要你采纳才会加入。不外发，不用于训练。关闭即取消研究并清除研究资格。":"不允许本机建议策略研究。",
          assist?"允许持续帮助记忆。在本机加密档案按任务和动作保存暂停、忽略及有结果的采纳次数与日期。仅用最近 30 天的分类统计调整帮助时机，暂停保留到恢复。可逐类忘记，关闭即清除。不保存材料或链接，不外发，不用于模型训练。":"持续帮助只在本次会话生效，不保存响应记录。",
          detail?"允许细项反馈。在本机加密档案按任务和字段记录初始选项、调整、保留、撤销、失败、执行来源、主动使用时长分档、完成及跨日复用。仅用固定分类，无原文、文件、网址和模型名称。用于下次默认设置和相关的本机模型提示，不外发。可逐项忘记，关闭将移除细项证据和关联候选。":"不采集或回用细项反馈。",
          resourceMemory?"允许资源记忆。在本机加密档案中按任务和资源类别记录保留、忽略、有用及前台连续使用满 15 秒的次数和日期。两次独立使用后才自动调整排序。可撤回或忘记，不保存网址、应用名称、文件名或原文，不外发、不用于训练。":"资源选择只在本次会话生效，不记录自动使用情况。",
          includePreferences?"允许符合条件的偏好进入本机 LoRA 样例池，已有自动训练计划也可使用。":"偏好不进入训练池。",
          "训练和切换权重仍需独立授权。撤销不会自动抹除已有权重。"];
        await approve("feedbackConsent",{notice:lines.join("\n")},signal);
        const live=context();
        check(!data.paused&&(!habits||live.learningAllowed&&live.needsAllowed),"权限已改变，请重新确认。");
      }
      if(f.enabled&&!enabled||f.habits&&!habits||f.includePreferences&&!includePreferences)stopPolicy();
      // Invalidate reads that may have started while the consent dialog was open.
      resetFeedback();resetSessions();
      if(modules||f.platformMemory&&(!memory||req.platformMemory!==undefined||!platformMemory.legacy(f)))
        platformMemory.configure(f,modules,research);
      if(assist||f.assistMemory)assistMemory.configure(f,assist);
      if(detail&&!detailMemory.permitted(f))f.details={purpose:1,rows:{}};
      if(!detail&&f.detailMemory){revokeDetails(f);stopPolicy()}
      data.feedback=Object.assign(f,{enabled,habits,includePreferences,memory,resourceMemory,detailMemory:detail});
      if(includePreferences)reconcile(f);
    }else if(action==="clear"){
      await approve("feedbackClear",{notice:"清除反馈中心的评价、习惯、纠正和偏好样例，停用自动计划。保留独立验收题、其他手动录入的样例和现有权重。"},signal);
      data.examples=data.examples.filter(x=>!x.preferenceKey&&!x.feedbackEngine);
      resetFeedback();resetSessions();delete data.feedback;stopPolicy();
    }else if(action==="forget"&&typeof req.key==="string"&&req.key.startsWith("platform:")){
      const previous=f.platformHistory;
      check(platform.forget(f,req.key),"模块记录不存在或已移除。");
      resetFeedback();
      try{save()}catch(error){f.platformHistory=previous;throw error}
      return status();
    }else if(action==="forget"&&typeof req.key==="string"&&req.key.startsWith("assist:")){
      const previous=f.assistance;
      check(assistMemory.forget(f,req.key),"帮助记录不存在或已移除。");
      try{save()}catch(error){f.assistance=previous;throw error}
      assistance.reset();return status();
    }else if(action==="forget"){
      check(typeof req.key==="string"&&(signals.preferences(f.signals).some(x=>x.key===req.key)||
        req.key.startsWith("detail:")&&Object.hasOwn(f.details?.rows??{},req.key)),"偏好不存在或已移除。");
      forgetKey(f,req.key);stopPolicy();
      data.examples=data.examples.filter(x=>x.preferenceKey!==req.key);
      if(available().habits&&f.includePreferences)reconcile(f);
    }else{
      check(f.enabled,"请先开启本机反馈。");
      if(action==="rate"){rate(f,req);return available()}
      check(action==="correct"&&engines.has(req.engine),"无法识别反馈类型或来源。");
      check(typeof req.question==="string"&&typeof req.answer==="string"&&req.question.length<=512&&req.answer.length<=512&&
        quality(req.question,req.answer),"请去除私人信息、链接和指令，提供有实际内容的独立问答。");
      await correct(req,signal);return status();
    }
    try{save()}catch(error){
      if(action==="configure"){f.resourceMemory=false;f.detailMemory=false;assistMemory.configure(f,false);platformMemory.configure(f,false);resetSessions()}
      throw error;
    }
    return status();
  }
  return {handle,record,recall,usable,forgetExample,consumed,issueRating,reset:()=>{pending=undefined;resetSessions()}};
}
module.exports={create,privateText,quality,engines,pausedResponse,isQuery};
