"use strict";
const {randomUUID,randomBytes}=require("node:crypto");
const {createTraining,trainingBinding,foreground}=require("./trainingLifecycle.cjs");
const {folderGrant,digest,accepted}=require("./handoffV3.cjs");
const {openVault}=require("./vaultV3.cjs");
const {exchange}=require("./exchangeV3.cjs");
const {ingest}=require("./ingestV2.cjs");
const {researchV3}=require("./core.cjs");
const {createExamples,sensitive}=require("./learningExamples.cjs");
const journal=require("./feedbackCenter.cjs");
const feedbackGuard=require("./feedbackGuard.cjs");
const ensure=(ok,msg)=>{if(!ok)throw Error(msg)};
const words=(s,max=512)=>{ensure(typeof s==="string"&&s.trim()&&s.length<=max&&!/[\x00\u202a-\u202e]/.test(s),"字段为空或过长。");return s.trim()};
const list=(v,n)=>{ensure(Array.isArray(v)&&v.length<=n&&v.every(x=>typeof x==="string"&&x.length<150)&&new Set(v).size===v.length,"列表格式或数量不正确。");return v.slice()};
const int=(v,min,max)=>{ensure(Number.isInteger(v)&&v>=min&&v<=max,"次数或间隔超过限制。");return v};
function schedule(raw){
  ensure(raw&&Array.isArray(raw.days)&&raw.days.length>0&&raw.days.length<=7,"请明确每周研究日期。");
  const days=Array.from(raw.days,d=>int(d,0,6));
  ensure(new Set(days).size===days.length,"每周日期重复。");
  return {days,hour:int(raw.hour,0,23),minute:int(raw.minute??0,0,59)};
}
function nextDue(m,at){
  if(!m.weekly)return at+m.minutes*60000;
  const {days,hour,minute}=m.weekly;
  for(let d=0;d<=14;d++){
    const date=new Date(at);
    date.setDate(date.getDate()+d);date.setHours(hour,minute,0,0);
    if(date.getTime()>at&&days.includes(date.getDay())&&date.getHours()===hour)return date.getTime();
  }
  throw Error("找不到有效的下一次时间。");
}
const summary=j=>({id:j.id,software:j.software,archive:!!j.archive,weekly:j.weekly,compare:j.compare,reviewNote:j.reviewNote,status:j.status,goal:j.goal,rounds:j.rounds,completed:j.history.length,due:j.due,
  stage:j.step,attempts:j.failures,last:j.history.at(-1),problem:j.problem,files:j.files,formats:j.formats,query:j.query,model:j.model,adapter:j.adapter||""});
const idHash=item=>digest(JSON.stringify(item));
function verify(values,signal){
  signal.throwIfAborted();
  const {DatabaseSync}=require("node:sqlite");
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("PRAGMA temp_store=MEMORY;CREATE TABLE samples(x REAL NOT NULL) STRICT");
    const insert=db.prepare("INSERT INTO samples VALUES(?)");
    for(const x of values)insert.run(x);
    return {...db.prepare("SELECT avg(x) AS mean,count(*) AS n FROM samples").get(),engine:"SQLite"};
  }finally{db.close()}
}
function connect({core,options,model,ask,clock,trainer,kill,dispatch,root,py,math,challenge}){
  const folder=folderGrant(options.handoff),vault=options.vault?openVault(options.vault):null;
  const scheduler=options.scheduler===true,allowPapers=options.allowPapers===true;
  let data={missions:[],audit:[],examples:[],training:[],paused:false,policy:null};
  let timer,open=true,controller,review,revision=core.revision(),fatal=false,background=false,automatic=false;
  const now=()=>Math.floor(clock());
  const isOpen=()=>open&&!fatal;
  const binding=trainingBinding({trainer,options,model,check,isOpen,paused:()=>data.paused});
  const {authorized,target}=binding;
  function check(){ensure(!fatal,"档案写入失败。请重新打开引擎。");vault?.check()}
  function log(type,id,note=""){
    data.audit.unshift({at:now(),type,id,note:String(note).slice(0,120)});
    data.audit.length=Math.min(160,data.audit.length);
  }
  function save(){
    if(!open)return;
    try{
      if(vault)vault.save({version:3,state:core.snapshot(),jobs:data});
      revision=core.revision();
    }catch(e){fatal=true;clearInterval(timer);throw e}
  }
  try{
    if(vault?.initial){
      data=vault.initial.jobs;
      core.resume(vault.initial.state);
      vault.initial=null;
      revision=core.revision();
      for(const m of data.missions)if(m.status==="running")m.status="scheduled";
      if(data.policy?.running){
        data.policy.running=false;data.policy.enabled=false;feedbackGuard.pause(data.policy);
        log("training-interrupted","");
      }
      // Electron opens the vault before the user chooses this session's
      // adapter directory. Keep the grant dormant until the host binds it.
      if(data.policy&&trainer&&!authorized(data.policy)){
        data.policy=null;log("target-changed","");save();
      }
    }else if(vault){
      if(options.initial)core.resume(options.initial);
      save();
    }
    // A reload or a newly bound profile must not release a host emergency.
    if(options.startPaused===true&&!data.paused){data.paused=true;save()}
  }catch(e){vault?.close();throw e}
  const pack=value=>({value:structuredClone(value)});
  const alive=()=>review&&review.until>Date.now();
  function proposal(kind,preview,run){
    review={kind,token:randomUUID(),until:Date.now()+600000,run};
    return pack({kind,preview,token:review.token,until:review.until});
  }
  let platform;
  try{
    platform=require("./platformV4.cjs").platform({options,core,data,ask,now,root,py,log,save,guard:check,folder,
      stageExamples:(samples,holdout=false,context)=>examples.corrections({samples,holdout},context).value,
      stage:(...args)=>proposal(...args).value});
  }catch(e){vault?.close();throw e}
  const center=journal.create({data,capabilities:require("./core.cjs").capabilities39,persistence:!!vault,now,save,
    resetFeedback:options.resetFeedback,
    currentVersion(version){
      if(!version)return false;
      try{
        if(version.base&&require("./runtime23.cjs").modelVersion(require("node:path").dirname(root),model)!==version.base)
          return false;
        const selected=trainer?trainer.binding():{id:"",digest:""};
        return selected.id===version.id&&selected.digest===version.digest;
      }catch{return false}
    },noteRating:(...args)=>training.noteRating(...args),context:core.feedbackContext,quiet:core.quiet,
    async approve(kind,preview,signal){
      ensure(options.approveDesktop&&await options.approveDesktop(kind,preview)===true,"已取消本机反馈授权。");
      signal.throwIfAborted();check();ensure(open,"会话已关闭。");
    },
    async correct(req,signal){
      ensure(options.approveDesktop,"请在本机窗口核对问答。");
      examples.corrections({question:req.question,answer:req.answer},undefined,req.engine);
      const plan=review;review=null;
      await plan.run(signal);
    }
  });
  const examples=createExamples({data,center,now,save,log,proposal,check,approveDesktop:options.approveDesktop,
    authorized,assertBinding:binding.assertBinding});
  const gateway=require("./platformGateway.cjs").create({core,data,persistence:!!vault,check,save,approve:options.approveDesktop,
    allowed:()=>isOpen()&&!data.paused&&!core.quiet()&&!core.waiting()&&!alive()&&(!controller||automatic)});
  const training=createTraining({data,options,trainer,center,batch:examples.batch,automaticAnswer:examples.automaticAnswer,binding,log,save,now,check,proposal,kill,isOpen,challenge});
  async function feedbackCenter(req){
    check();
    if(["configure","forget","clear"].includes(req.action)||req.action==="platformSignals"&&req.event==="pause")
      training.forgetReview();
    if(journal.isQuery(req))return center.handle(req);
    ensure(open&&!alive()&&!controller&&!core.waiting(),"请先完成当前操作或确认。");
    controller=new AbortController();
    try{
      const result=await center.handle(req,controller.signal);
      if(req.action==="clear"||req.action==="configure"&&!req.enabled)examples.clear();
      return result;
    }
    finally{controller=null}
  }
  function record(req,result,tags){
    if(!open||fatal||background)return;
    if(center.record(req,result,tags,core.quiet()))save();
  }
  function after(req,result,tags){
    if(req.op==="confirm"&&result?.applied&&restoring&&restoring===req.token){
      examples.clear();
      platform.reset();delete data.platformModules;delete data.feedback;center.reset();data.missions=[];data.examples=[];data.training=[];data.assessments=[];data.policy=null;data.paused=true;data.audit=[];restoring=null;
    }
    if(req.op==="confirm"&&typeof result?.selected==="string"&&!result.candidate&&data.policy){
      training.selected(result.selected);
    }
    if(req.op==="ask"){
      if(canRecall())examples.offer(req,result);else examples.clearOffer();
    }
    if(req.private!==true&&!data.paused&&!core.waiting()&&!background){
      const map={experiment:"code",calculate:"physics",bench:"physics",play:"play",compose:"studio",study:"study",use:"code",ask:"room"};
      if(Object.hasOwn(map,req.op)&&!result?.token)core.learned(map[req.op]);
      if(req.op==="confirm"&&result?.applied&&activity)core.learned(activity);
    }
    if(req.op==="confirm"&&!result?.token||req.op==="discard"){activity="";restoring=null}
    record(req,result,tags);
    if(core.revision()!==revision)save();
  }
  let activity="",restoring,erasing;
  // The two recall channels share the same live guard. Never replay an
  // approved correction in a paused, background or provisional session.
  function canRecall(){
    return isOpen()&&!data.paused&&!background&&!core.quiet()&&!core.waiting()&&!alive();
  }
  function recall(engine,question){
    return canRecall()?center.recall(engine,question):null;
  }
  function relevant(question){
    return canRecall()?examples.relevant(question):undefined;
  }
  function note(req,result,tags){
    if(result?.kind==="eraseHabits")erasing=result.token;
    if(req.op==="confirm"&&result?.applied&&erasing&&erasing===req.token){platform.erase();erasing=null}
    if(result?.kind==="restore")restoring=result.token;
    if(result?.token&&req.op!=="confirm"){
      const map={experiment:"code",calculate:"physics",study:"study",needStudy:"study",use:"code",tool:"code",resource:"study",table:"home",agenda:"home"};
      activity=req.private!==true&&Object.hasOwn(map,req.op)?map[req.op]:"";
    }
    after(req,result,tags);
  }
  let visibleTraining;
  const growthView=()=>training.status();
  const continuityView=()=>({...configured(),missions:data.missions.map(summary),audit:data.audit.slice(0,40)});
  const configured=()=>({persistence:!!vault,revision:vault?.version(),scheduler,paused:data.paused,training:!!trainer,
    online:allowPapers,handoff:folder?{inputs:folder.names,write:folder.write}:undefined});
  function guard(m){
    check();platform.verify(m);
    if(m.key)ensure(folder?.key===m.key&&m.files.every(n=>folder.names.includes(n))&&(!m.formats.length||folder.write),"授权目录、输入或报告权限已改变。");
    if(m.adapter)ensure(authorized(m)&&trainer.status().selected===m.adapter,"本机模型授权已改变，请重新确认课题。");
    if(m.query)ensure(allowPapers,"本次没有联网检索授权。");
    const world=core.snapshot().world;
    if(m.board)ensure(world.boards.some(b=>b.id===m.board),"课题空间已移除。");
    const skill=m.skill?world.skills.find(x=>x.id===m.skill):null;
    if(m.skill)ensure(skill&&digest(skill.value)===m.skillHash,"工具版本已改变，请重新创建授权。");
    const refs=m.ids.map((id,i)=>{
      const r=world.resources.find(x=>x.id===id);
      ensure(r&&idHash(r)===m.hashes[i],"原始资料已改变。");return r;
    });
    return {refs,skill};
  }
  function mission(req){
    const world=core.snapshot().world;
    const ids=list(req.ids??[],8),files=list(req.files??[],6),formats=list(req.formats??[],5);
    const query=req.query===undefined?"":words(req.query,96);
    if(query)require("./papersV3.cjs").checkQuery(query);
    const rounds=int(req.rounds??1,1,12),minutes=int(req.minutes??60,1,43200),start=int(req.delayMinutes??0,0,43200);
    const goal=words(req.text||"结合材料，自主选择值得核实的研究问题。",300);
    ensure(ids.length+files.length+Number(!!query)>0&&ids.length+files.length+(query?4:0)<=8,"一项课题需一至八份材料，在线检索预留四份。");
    ensure(formats.every(f=>accepted.includes(f))&&(!formats.length||folder?.write),"请先授权输出目录并选择支持的格式。");
    ensure(files.every(n=>folder?.names.includes(n)),"请先由本机宿主授权指定输入文件。");
    ensure(!query||allowPapers,"公共论文查询默认关闭。");
    const refs=ids.map(id=>{const r=world.resources.find(x=>x.id===id);ensure(r,"未找到资料。");return r});
    const skill=req.skill&&world.skills.find(x=>x.id===req.skill);
    ensure(!req.skill||skill,"未找到保存的工具。");
    ensure(data.missions.length<24,"最多保留 24 项研究，请先清理。");
    const m={id:randomUUID(),ids,hashes:refs.map(idHash),files,formats,goal,query,board:req.board||"",rounds,minutes,model:req.model!==false,
      due:now()+start*60000,key:files.length||formats.length?folder.key:"",skill:skill?.id||"",skillHash:skill?digest(skill.value):"",
      step:"collect",history:[],failures:0,status:"scheduled",problem:"",onChange:req.onChange===true};
    if(req.compare!==undefined){
      const source=words(req.compare?.source,120),left=words(req.compare?.left,48),right=words(req.compare?.right,48);
      ensure(left!==right&&[...files,...refs.map(r=>r.name)].filter(n=>n===source).length===1,"请指定唯一来源和两个不同的指标名。");
      m.compare={source,left,right};
    }
    if(req.weekly!==undefined){
      ensure(req.minutes===undefined&&req.delayMinutes===undefined,"每周时段和分钟间隔请选一种。");
      const automatic=req.weekly==="habit",window=automatic?core.researchWindow():req.weekly;
      ensure(window,"暂时没有稳定、获准使用的研究时段。");
      m.weekly=schedule(window);
      m.due=nextDue(m,now()-1);
    }
    if(req.adapted===true){
      ensure(m.model&&trainer?.status().selected,"请先核准和选用本机模型版本。");
      m.adapter=trainer.status().selected;m.target=target();
    }
    const extras=platform.bind(m,req);
    guard(m);
    return proposal("mission",{...summary(m),extras,materials:refs.map(x=>x.name),board:m.board,intervalMinutes:m.weekly?null:minutes,whenChanged:m.onChange,
      publicSearch:query?{provider:"Crossref",query}:null,skill:skill?JSON.parse(skill.value).tool:null,
      authority:"只读所列材料。每轮最多三次模型推理、八列复算、一次已批准工具调用。使用远程模型会发送已授权材料的摘录。仅在指定目录新建报告。"+(m.archive?"会调用列出的 7-Zip 归档报告。":"不启动其他应用。")},
      async()=>{guard(m);data.missions.push(m);log("authorized",m.id);save();return summary(m)});
  }
  async function sources(m,signal){
    const {refs}=guard(m),rows=refs.slice(),hashes=m.hashes.slice();
    for(const name of m.files){
      signal.throwIfAborted();
      const src=folder.read(name);
      const value=await ingest({root,py},{name,base64:src.base64},signal);
      ensure(!value.truncated,"资料过长，拒绝根据截断内容自动形成结论。");
      rows.push({id:"file-"+src.hash.slice(0,24),name,text:value.text,type:"文档",from:"已授权输入",at:now()});
      hashes.push(src.hash);
    }
    if(m.query){
      for(const paper of await require("./papersV3.cjs").literature(m.query,signal)){
        rows.push({...paper,id:"paper-"+digest(paper.text).slice(0,20),type:"网页摘录",from:"Crossref",at:now()});
        hashes.push(idHash(paper));
      }
    }
    ensure(rows.length,"未检索到可用资料。");
    return {rows,hashes};
  }
  async function advance(m,signal){
    const {skill}=guard(m);
    const last=m.history.at(-1),draft=m.draft??(m.draft={ticket:randomUUID(),secret:randomBytes(32).toString("hex")});
    const api={calc:math,verify};
    const previous=[last?.next,m.reviewNote&&"用户复核意见 "+m.reviewNote].filter(Boolean).join("\n");
    // A mission explicitly approved for a particular adapter stays bound to it.
    const infer=(system,question,_base,signal)=>ask(system,question,!m.adapter,signal,m.adapter?undefined:"research");
    switch(m.step){
      case "collect":{
        const source=await sources(m,signal);
        if(!m.reviewNote&&m.onChange&&last?.fingerprint===idHash(source.hashes)){
          m.status="scheduled";m.due=nextDue(m,now());m.unchanged=(m.unchanged||0)+1;
          delete m.draft;
          if(m.unchanged>=24)m.status="paused";
          log("unchanged",m.id);break;
        }
        m.unchanged=0;draft.rows=source.rows;draft.hashes=source.hashes;
        m.step="choose";break;
      }
      case "choose":{
        draft.question=await researchV3.choose(draft.rows,m.goal,previous,m.model,infer,signal);
        m.step="compute";break;
      }
      case "compute":{
        draft.pack=await researchV3.collect(draft.rows,draft.question,previous,api,skill,signal,last?.measures,m.compare);
        await platform.analyze(m,draft.pack,signal);
        delete draft.rows;
        m.step="analyze";break;
      }
      case "analyze":{
        draft.analysis=await researchV3.analyze(draft.pack,m.model,infer,signal);
        m.step="review";break;
      }
      case "review":{
        draft.review=await researchV3.audit(draft.pack,draft.analysis,m.model,infer,signal);
        draft.report=researchV3.report("研究 "+(m.history.length+1)+" · "+draft.question.replace(/[\t\r\n]/g," ").slice(0,54),
          draft.pack,draft.analysis,draft.review,draft.hashes);
        m.step="publish";break;
      }
      case "publish":{
        const items=[];
        for(const format of m.formats){
          signal.throwIfAborted();
          const result=await exchange({root,py},{format,...draft.report},signal);
          items.push({format,base64:result.base64});
        }
        if(m.archive)await platform.archive(items,m.archive,signal);
        signal.throwIfAborted();guard(m);
        for(const [i,n] of m.files.entries())ensure(folder.read(n).hash===draft.hashes[m.ids.length+i],"输入已更新，请从采集重新开始。");
        const snapshot=core.snapshot();
        ensure(snapshot.world.resources.length<320&&Buffer.byteLength(JSON.stringify(snapshot.world))+Buffer.byteLength(JSON.stringify(draft.report))<18*1024**2-8192,"资料库已满，请先整理。");
        const result={id:draft.ticket,name:draft.report.title,text:draft.report.text,type:"笔记",from:"授权研究",at:now()};
        const publish=core.preparePublication(result,m.board,"取材、选题、复算、复查、发布");
        const receipt=items.length?folder.publish(draft.ticket,items,draft.secret):null;
        publish();
        const entry={at:now(),resource:result.id,reviewNote:m.reviewNote,question:draft.question,receipt,needsReview:draft.review.unverified,
          measures:draft.pack.measures,changes:draft.pack.changes,tool:draft.pack.tool,fingerprint:idHash(draft.hashes),next:draft.review.verdict.slice(-420)};
        delete m.reviewNote;m.history.push(entry);m.failures=0;m.problem="";m.due=nextDue(m,now());
        delete m.draft;m.step="collect";m.status=m.history.length>=m.rounds?"done":"scheduled";
        log("published",m.id,result.id);
        break;
      }
      default:throw Error("未知阶段。");
    }
    signal.throwIfAborted();
    save();
  }
  async function cycle(m,one=false){
    const signal=controller.signal;
    ensure(!data.paused&&m.status==="scheduled"&&m.due<=now(),"尚未到期、已暂停或已完成。");
    m.status="running";m.problem="";
    try{
      do{
        signal.throwIfAborted();
        log(m.step,m.id);await advance(m,signal);
      }while(!one&&m.status==="running");
      if(m.status==="running"){m.status="scheduled";save()}
      return summary(m);
    }catch(e){
      if(!open||fatal)throw e;
      if(signal.aborted){m.status="paused";m.problem="已停止，可在检查后恢复。"}
      else{
        m.failures++;
        m.problem=String(e.message||e).slice(0,220);
        const retry=m.failures<3&&m.step!=="publish"&&!/授权|原始资料|工具版本|输入已更新|个人软件|归档软件|数值独立|比较指标|未找到|档案|截断|空间已/.test(m.problem);
        m.status=retry?"scheduled":"paused";m.due=now()+60000*2**m.failures;
      }
      log("interrupted",m.id,m.step);save();throw e;
    }
  }
  async function invoke(req,{direct=false}={}){
    check();
    const code=req.op;
    if(req.private===true||["eraseExamples","eraseHabits","needForget","settings","stop"].includes(code))
      training.forgetReview();
    if(!alive())review=null;
    const cycleRequest=typeof code==="string"&&(code.startsWith("cycle")||code.startsWith("human"));
    const interview=["needStart","needAnswer","needDraft","needBack","needEnd","needApply","needHint","needStudy"].includes(code);
    if(req.private===true){
      core.clearInterview();
      ensure(!cycleRequest&&!interview&&code!=="needContext","隐私模式下无法访问个人需求。");
      examples.clear();
      ensure(!["continuity","missionStatus","growth","confirm","import","restore","export","versions"].includes(code),"隐私模式下无法访问档案或确认个人任务。");
    }
    if(interview||cycleRequest&&!["cycleStatus","humanStatus"].includes(code))ensure(!review,"请先完成当前操作的确认。");
    if(code==="removeSpace"){
      ensure(!data.missions.some(m=>m.board===req.board&&!["done","failed"].includes(m.status)),"这个空间关联了未完成的课题，请先处理课题。");
    }
    if(code==="spaceWrite")ensure(!review,"请先完成当前操作的确认。");
    if(code==="continuity")return pack(continuityView());
    if(code==="missionStatus"){
      const m=data.missions.find(x=>x.id===req.id);ensure(m,"课题不存在。");return pack({...summary(m),history:m.history});
    }
    if(code==="growth")return pack(growthView());
    // A standalone desktop turn may carry a single UI hint. Never extend
    // exact answers to an excerpt, a web assistant or conversation history.
    if(code==="ask"&&direct&&req.private!==true&&typeof req.text==="string"&&req.text.length<=4000&&
      canRecall()&&(data.kit?.answers?.length||req.excerpt&&data.examples.length)&&core.snapshot().shelf.workspace.learn===true){
      const text=req.text.trim(),known=relevant(text);
      if(known&&req.excerpt){
        examples.clearOffer();
        return pack({response:known.answer,used:[known.id],via:"correction"});
      }
      if(text&&!known&&data.kit?.answers?.length){
        controller=new AbortController();
        try{
          const result=await platform.answer(text,controller.signal);
          if(result){examples.clearOffer();return pack(result)}
        }finally{controller=null}
      }
    }
    if(code==="pauseWork"){
      training.forgetReview();data.paused=true;examples.clear();center.reset();review=null;log("paused","");save();return pack(configured());
    }
    if(code==="discard")review=null;
    if(code==="confirm"&&review){
      ensure(review.token===req.token,"确认与当前提议不匹配。");
      const plan=review;review=null;
      controller=new AbortController();
      try{
        const value=await plan.run(controller.signal);
        // Approving a future research job is not a study session.
        const apps={installSoftware:"code",nativePublish:"code",desktopTransfer:"home"};
        if(!controller.signal.aborted&&!data.paused&&!value?.token&&!value?.canceled&&!core.waiting()&&Object.hasOwn(apps,plan.kind)){
          core.learned(apps[plan.kind]);if(core.revision()!==revision)save();
        }
        return pack(value);
      }finally{controller=null}
    }
    if(platform.handles(code)){
      ensure(!req.private,"隐私模式下不运行个人协作。");
      ensure(!core.waiting(),"请先处理上一次提议。");
      if(!["programs","software","softwareInfo","syncStatus","softwareChanges","practice","practiceInfo","deskRecipes","repairReport","nativeStatus","answerPatterns","windowRoutes"].includes(code))review=null;
      controller=new AbortController();
      try{return pack(await platform.invoke(req,controller.signal))}finally{controller=null}
    }
    const ops=["mission","tick","resumeWork","pauseMission","resumeMission","removeMission","reviewMission","correction","eraseExamples","learningPolicy","trainNext","activateTraining","challengeTraining","recoverBase","rollbackTraining","exchange","relay","progressCheck"];
    if(!ops.includes(code)){
      if(!["spaceRead","needs","needContext","cycleStatus","humanStatus","status","versions","runtime","board","read","search","recall","export","ask","play","bench","compose"].includes(code))review=null;
      return null;
    }
    ensure(!req.private,"隐私模式下不运行个人任务。");
    ensure(!core.waiting(),"请先处理上一次提议。");
    if(code==="tick"){
      if(review||data.paused||core.quiet())return pack({idle:true});
      const due=data.missions.filter(m=>m.status==="scheduled"&&m.due<=now()&&(!req.id||req.id===m.id)).sort((a,b)=>a.due-b.due)[0];
      const verifyActive=!req.id&&training.reviewDue();
      const trainDue=!req.id&&!due&&!verifyActive&&training.ready();
      if(!due&&(req.id||!verifyActive&&!trainDue&&!platform.due()))return pack({idle:true});
      // Desktop admission is advisory for capacity, never for permission.
      // A blocked tick changes no policy counters or approved work items.
      if(options.serviceIdle!==undefined){
        try{if(options.serviceIdle()!==true)return pack({idle:true})}
        catch{return pack({idle:true})}
      }
      controller=new AbortController();background=true;
      automatic=verifyActive||trainDue;
      try{
        // Return the last committed view during an automatic run. A reader
        // must not see provisional counters or cancel work by polling.
        if(automatic)visibleTraining=structuredClone({
          growth:{...growthView(),background:verifyActive?"review":"training"},
          versions:trainer?.status?.()??{disabled:true},continuity:continuityView()
        });
        if(verifyActive)return pack(await training.reviewActive(controller.signal));
        return pack(due?await cycle(due,req.singleStage===true):automatic?await training.scheduled(controller.signal):await platform.tick(controller.signal));
      }
      finally{visibleTraining=undefined;controller=null;background=false;automatic=false}
    }
    review=null;
    if(code==="exchange"){
      controller=new AbortController();
      try{
        const row=req.resource?core.snapshot().world.resources.find(r=>r.id===req.resource):null;
        if(req.resource)ensure(row,"找不到该资源。");
        return pack(await exchange({root,py},{format:req.format,title:row?.name??req.title,text:row?.text??req.text??"",rows:req.rows??[]},controller.signal));
      }finally{controller=null}
    }
    if(code==="relay"){
      ensure(folder,"未绑定本机目录。");
      const source=folder.read(req.name);
      controller=new AbortController();
      try{
        const value=await ingest({root,py},{name:req.name,base64:source.base64},controller.signal);
        ensure(!value.truncated,"文件过长。");
        const staged=await core.execute({op:"resource",name:req.name,text:value.text});
        activity="study";return pack(staged);
      }finally{controller=null}
    }
    if(code==="mission")return mission(req);
    if(code==="resumeWork")return proposal("resumeWork",configured(),async()=>{data.paused=false;save();return configured()});
    if(code==="correction")return examples.corrections(req);
    if(code==="progressCheck")return training.progressCheck(req);
    if(code==="eraseExamples"){
      const remainingExamples=req.id?data.examples.filter(x=>x.id!==req.id):[];
      return proposal(code,{count:data.examples.length-remainingExamples.length},async()=>{
        for(const x of data.examples)if(!remainingExamples.includes(x))center.forgetExample(x);
        // One deletion may also retract other projections of that same fact.
        examples.clearOffer();data.examples=data.examples.filter(x=>remainingExamples.includes(x));data.policy=null;log("erased-examples","");save();return training.status();
      });
    }
    if(code==="learningPolicy")return training.configure(req);
    if(code==="activateTraining")return training.activate(req);
    if(code==="challengeTraining")return training.challenge(req);
    if(code==="recoverBase")return training.recover(req);
    if(code==="rollbackTraining")return training.rollback(req);
    if(code==="trainNext")return training.manual(req);
    const m=data.missions.find(x=>x.id===req.id);ensure(m,"课题不存在。");
    if(code==="reviewMission"){
      ensure(m.history.length&&m.step==="collect"&&m.status!=="done","请在两次研究之间补充意见。");
      const note=words(req.text,300);
      ensure(!sensitive.test(note),"复核意见不能包含凭据。");
      return proposal(code,{id:m.id,note,due:m.due,publicSearch:m.query||null},async()=>{
        guard(m);m.reviewNote=note;log("human-review",m.id);save();return summary(m);
      });
    }
    if(code==="pauseMission"){
      if(m.status!=="done")m.status="paused";
      log("pause",m.id);save();return pack(summary(m));
    }
    if(code==="removeMission")return proposal(code,summary(m),async()=>{
      data.missions=data.missions.filter(x=>x!==m);log("removed",m.id);save();return {removed:true};
    });
    ensure(m.status==="paused","请先暂停或检查状态。");
    return proposal("resumeMission",summary(m),async()=>{
      guard(m);if(req.restart){delete m.draft;m.step="collect"}
      m.due=now();m.status="scheduled";m.failures=0;m.problem="";log("resume",m.id);save();return summary(m);
    });
  }
  if(scheduler){
    timer=setInterval(()=>{
      if(!open||fatal||data.paused||core.quiet()||controller||alive()||core.waiting())return;
      if(!training.reviewDue()&&!training.ready()&&!platform.due()&&!data.missions.some(j=>j.status==="scheduled"&&j.due<=now()))return;
      void dispatch({op:"tick"}).catch(()=>{});
    },Math.max(1000,Math.min(60000,Number(options.pollMs)||15000)));
    timer.unref();
  }
  // These status projections do not open proposals, write feedback or call
  // models. Keep them separate from the scheduler's controller and journal.
  function readDuringTraining(req){
    if(!automatic||!controller||controller.signal.aborted||req.private===true||
      !["status","needContext","spaceRead","humanStatus","cycleStatus","growth","versions","continuity"].includes(req.op))return;
    check();
    ensure(Object.keys(req).every(key=>["op","request","private"].includes(key))&&
      (req.private===undefined||req.private===false),"只读刷新不接受操作参数。");
    if(visibleTraining&&Object.hasOwn(visibleTraining,req.op))return structuredClone(visibleTraining[req.op]);
    return core.dispatch(req);
  }
  function yieldTraining(){
    if(!automatic||!controller)return false;
    if(controller.signal.aborted)return controller.signal.reason===foreground;
    controller.abort(foreground);
    trainer?.stop();
    return true;
  }
  function stop(){
    training.forgetReview();
    center.reset();review=null;activity="";restoring=null;examples.clear();controller?.abort();platform.stop();
    // Foreground feedback and active receipts exist without scheduled work.
    if(isOpen()&&!data.paused){
      data.paused=true;log("stop","");save();
    }
  }
  function close(){open=false;examples.clear();center.reset();clearInterval(timer);review=null;controller?.abort();platform.close();vault?.close()}
  return {gateway,invoke,yieldTraining,readDuringTraining,isQuery:journal.isQuery,
    trainingReview:live=>training.trainingReview(()=>live()&&canRecall()&&!controller),
    noteExternal(answer){if(canRecall())examples.noteExternal(answer)},
    issueRating:center.issueRating,relevant,recall,after:note,record,feedbackCenter,stop,close,waiting:()=>!!alive(),
    assertSeparate:examples.assertSeparate,paused:()=>data.paused,
    clearReview(){training.forgetReview();center.reset();review=null;activity="";restoring=null;examples.clear();erasing=null}
  };
}
module.exports={connect};
