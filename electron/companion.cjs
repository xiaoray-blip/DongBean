"use strict";
const fs=require("node:fs"),path=require("node:path"),{randomUUID,randomBytes}=require("node:crypto");

// Only static host messages and known safe engine notices can cross IPC as
// errors. System exceptions may contain filenames, prompts and credentials.
class HostNotice extends Error {}
function rejectionMessage(error) {
  if (error instanceof HostNotice) return error.message;
  const msg = typeof error?.message === "string" ? error.message : "";
  if (/授权/.test(msg)) return "本次操作未获授权，请重新确认。";
  if (/权限/.test(msg)) return "当前会话没有所需权限。";
  if (/过期|失效/.test(msg)) return "当前确认已失效，请重新发起操作。";
  if (/取消/.test(msg)) return "本次操作已取消。";
  if (/已停止|中止/.test(msg)) return "本次操作已停止。";
  if (/隐私/.test(msg)) return "当前隐私设置不允许本次操作。";
  if (/解锁/.test(msg)) return "本机档案无法解锁。";
  if (/不可用/.test(msg)) return "本机服务暂不可用。";
  // Domain validation errors are authored in Chinese. Drop OS diagnostics,
  // multi-line stacks, paths, URLs, raw IDs and external provider responses.
  if (/^[\p{Script=Han}，。！？、：「」“”（）《》… ]{2,160}$/u.test(msg) && /[。！？]$/.test(msg)) return msg;
  return "本机操作未完成，请检查输入和授权。";
}

// A capability belongs only to the local host. The protected key's filename is
// the switch, so revoking startup even works while the OS keyring is locked.
function continuityStore(app,safeStorage){
  const user=app.getPath("userData");
  const stat=file=>{try{return fs.lstatSync(file)}catch(e){if(e.code==="ENOENT")return null;throw e}};
  const invalid=()=>{throw new HostNotice("持续工作档案路径或文件异常，未更改原档。")};
  function check(file,max=16384){
    const s=stat(file);if(!s)return false;
    if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||!s.size||s.size>max)invalid();
    return true;
  }
  function state(){
    if(!path.isAbsolute(user)||/^[/\\]{2}/.test(user))invalid();
    for(let d=path.resolve(user);path.dirname(d)!==d;d=path.dirname(d)){
      const s=stat(d);
      if(!s||s.isSymbolicLink()||!s.isDirectory())invalid();
    }
    const dir=path.join(fs.realpathSync.native(user),"continuity-v3");
    const s=stat(dir);
    if(s&&(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync.native(dir)!==dir))invalid();
    const on=path.join(dir,"enabled.bin"),off=path.join(dir,"disabled.bin");
    const enabled=check(on),disabled=check(off);
    if(enabled&&disabled)invalid();
    const saved=check(path.join(dir,"profile-v3.sqlite"),200*1024**2);
    if(saved&&!enabled&&!disabled||enabled&&!saved)invalid();
    return {dir,on,off,enabled,disabled,saved};
  }
  function protection(){
    if(!safeStorage.isEncryptionAvailable()||process.platform==="linux"&&safeStorage.getSelectedStorageBackend?.()==="basic_text")
      throw new HostNotice("操作系统密钥服务不可用，未读写个人档案。");
  }
  function unlock(meta,create=false){
    protection();
    try{
      if(!meta.enabled&&!meta.disabled){
        if(!create)invalid();
        const secret=randomBytes(32).toString("base64url");
        const blob=safeStorage.encryptString(secret);
        if(!Buffer.isBuffer(blob)||!blob.length||blob.includes(Buffer.from(secret))||safeStorage.decryptString(blob)!==secret)invalid();
        if(!stat(meta.dir))fs.mkdirSync(meta.dir,{mode:0o700});
        const tmp=path.join(meta.dir,randomUUID()+".tmp");
        try{
          fs.writeFileSync(tmp,blob,{flag:"wx",mode:0o600,flush:true});
          fs.linkSync(tmp,meta.off);
        }finally{if(stat(tmp))fs.unlinkSync(tmp)}
        return {directory:meta.dir,password:secret};
      }
      const password=safeStorage.decryptString(fs.readFileSync(meta.enabled?meta.on:meta.off));
      if(typeof password!=="string"||!/^[A-Za-z\d_-]{43}$/.test(password))invalid();
      return {directory:meta.dir,password};
    }catch{throw new HostNotice("无法解锁本机持续工作档案，未以明文保存。")}
  }
  function enable(){
    const m=state();
    if(!m.disabled||!m.saved)invalid();
    fs.renameSync(m.off,m.on);
  }
  function disable(){
    const m=state();
    if(m.enabled)fs.renameSync(m.on,m.off);
    return m.saved;
  }
  return {state,unlock,protection,enable,disable};
}

// On-demand aggregate counters for the trusted scheduler only. The renderer
// cannot request a sample or supply one. Nothing here is stored in a profile.
function deviceCounters(){
  const os=require("node:os");
  let total=0,idle=0;
  for(const {times} of os.cpus()){
    idle+=times.idle;
    total+=times.user+times.nice+times.sys+times.idle+times.irq;
  }
  return {idle,total,free:os.freemem(),capacity:os.totalmem()};
}

// Renderer data, model responses and website content never choose paths or modules.
function installCompanion({app,safeStorage,ipcMain,dialog,safeStart=false,routeModel,onBoundary=()=>{},resources}){
  const root=app.isPackaged?path.join(process.resourcesPath,"companion"):path.resolve(__dirname,"../tools/companion");
  const runtime=app.isPackaged?path.join(process.resourcesPath,"engine"):path.resolve(__dirname,"../release/engine");
  const store=path.join(app.getPath("userData"),"engine-v2.bin");
  const regular=()=>{const s=fs.lstatSync(store);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>96*1024*1024)throw new HostNotice("存档无效。")};
  let win,entry,engine,epoch=0,privateMode=false,voice,native,serviceAgent;
  // Load bundled code before the first short request. Do not open a vault,
  // start model processes, grant access or take a snapshot here. A missing
  // optional bundle is reported at the original use site, including recovery.
  if(!safeStart){
    try{
      require(path.join(runtime,"serviceAgent.cjs"));
      require(path.join(runtime,"engine.cjs"));
      require(path.join(runtime,"continuityV3.cjs"));
    }catch{ /* no cached failure and no replacement provider */ }
  }
  const service=()=>serviceAgent??=require(path.join(runtime,"serviceAgent.cjs")).createServiceAgent(deviceCounters,()=>engine?.foregroundDemand?.());
  const local=continuityStore(app,safeStorage);
  let stopped=false,quietTimer,resumeToken,lastQuiet=false,lastStop=false;
  function boundary(){
    clearTimeout(quietTimer);
    if(engine?.paused?.())stopped=true;
    const until=engine?.quietUntil?.()||0;
    const next=engine?.nextBoundary?.()||until;
    const now=Date.now(),quiet=until>now;
    if(next)quietTimer=setTimeout(boundary,Math.max(1,next-now+1)).unref();
    if(lastQuiet!==quiet||lastStop!==stopped){
      if(quiet||stopped)serviceAgent?.reset();
      lastQuiet=quiet;lastStop=stopped;
      onBoundary({quiet,stopped});
    }
  }
  function pauseHosts(){permitted.clear();stopped=true;resumeToken=undefined;boundary()}
  let continuous=false,sessionGrants=false,proposal,switching,detach;
  async function approveSession(options,kind,p){
    if(!win||win.isDestroyed()||privateMode)return false;
    // Only platformGateway supplies an in-process task signal. Never interpret
    // fields on the other approval payloads as native dialog controls.
    const platform=["platformRun","platformPlan","platformSave","platformForget"].includes(kind);
    const selection=kind==="activateTraining"||kind==="challengeTraining"||kind==="recoverBase";
    const generation=epoch,signal=platform?p.signal:undefined;
    const frame=platform||selection?{sender:win.webContents,senderFrame:win.webContents.mainFrame}:undefined;
    const live=()=>!frame||((!platform||signal instanceof AbortSignal&&!signal.aborted)&&generation===epoch&&
      !privateMode&&!stopped&&!switching&&!proposal&&trusted(frame)&&
      (!selection||!safeStart&&options.adapterDir&&win.isVisible()&&!win.isMinimized()));
    if(!live())return false;
    const target=p.to??p;
    const labels={platformRun:"本次运行模块中的本地能力",platformSave:"保存工作模块到本机",platformForget:"移除已保存的工作模块",platformPlan:"本次使用内置模型设计工作模块",feedbackConsent:"本机反馈与偏好授权",feedbackClear:"清除本机反馈并停止自动训练",windowGrant:"授权这个窗口 15 分钟",windowRead:"读取控件内容",windowAction:"执行控件操作",
      desktopTransfer:"处理并交付本轮数据",program:"运行已选应用",probeProgram:"使用合成数据试运行",
      nativeBuild:"编译并复验本机独立程序",nativePublish:"交付独立程序和源码",nativeVerify:"验证教学样例",learningPolicy:"调整本机训练和启用策略",
      rollbackTraining:"停用自动训练并回退权重",correction:"保存已核对样例",trainNext:"训练一份候选权重",checkAnswer:"独立核对本机模型回答",
      activateTraining:"复验并启用个人模型",recoverBase:"隔离失效选择并恢复基础模型",
      challengeTraining:"比较基座与个人模型的公开任务",
      nativeBrief:"核对拟定的程序验收题",nativeOpen:"打开已校验的独立窗口",nativeClose:"关闭本次启动的窗口",
      progressCheck:"本机独立实答对比",answerPattern:"用已验证的软件回答这类问题"};
    const lines=[
      target.app&&[target.app,"PID "+target.pid,target.title].join("  "),
      target.actions?.join(" / "),target.action&&[target.action,target.type,target.name].filter(Boolean).join("  "),
      target.page!==undefined&&"仅读第 "+(target.page+1)+" 段",
      target.query!==undefined&&"匹配文字 "+JSON.stringify(target.query),
      target.grid&&"表格范围 "+JSON.stringify(target.grid),
      target.value!==undefined&&"目标数值 "+target.value,
      target.step&&"第 "+target.step+" 步，共 "+target.total+" 步",
      p.native&&[kind==="nativeClose"?"关闭窗口 PID "+p.pid:"本机重建并运行",p.native.name+" r"+p.native.revision,p.native.sha256].join("  "),
      kind==="progressCheck"&&["候选 "+p.id,"父版本 "+(p.parent||"基座"),p.expected].join("\n"),
      p.parts&&[p.name+" r"+p.revision,p.compiler,p.parts.map(a=>a.name+" v"+a.version).join(" → "),
        "验收 "+p.tests.length+" 项，附加 "+p.trials.length+" 项",p.sha256,p.folder&&path.join(options.nativeDir,p.folder)].filter(Boolean).join("\n"),
      p.software&&p.version&&"样例来源 "+p.software+" v"+p.version,
      p.gui&&"独立窗口 "+p.gui.title+" · "+p.gui.fields.map(f=>f.label+" ("+f.kind+")").join("、"),
      p.question&&"问题 "+JSON.stringify(p.question),p.answer&&"参考答案 "+JSON.stringify(p.answer),
      kind==="learningPolicy"&&p.enabled&&((p.autoSplit?"每批最多 ":"每批 ")+p.threshold+" 条，间隔至少 "+p.hours+" 小时，"+
        (p.continuous?"持续至关闭策略":"余 "+p.remaining+" 轮")+"，每批最多 "+p.minutes+" 分钟。"),
      p.from?.page!==undefined&&("来源为第 "+(p.from.page+1)+" 段"+(p.from.more?"，后面还有内容":"")),
      p.custom&&[p.publisher,p.version,p.fingerprint].filter(Boolean).join("  "),
      p.model?.goal,p.from?.app&&"来源 "+p.from.app+"  "+p.from.name,
      p.apps?.map(x=>x.name+" v"+x.version).join("、"),p.steps?.join(" → "),
      p.application,p.inputs?.map(x=>x.name).join("、"),p.programs?.map(x=>x.application).join("、"),
      p.archive?.application,p.formats?.join("、"),p.write&&"将在已选择的文件夹中新建报告。",p.keep&&"结果将进入个人资源库。如已授权同步该类别，结果也会同步。",
      p.notice,p.text!==undefined&&"本次内容 "+JSON.stringify(p.text)
    ].filter(Boolean);
    const rows=p.items?.map(v=>[v.role==="anchor"?"仅验收":"学习",JSON.stringify(v.question),JSON.stringify(v.answer)].join("  "))||
      (kind==="nativePublish"||kind==="nativeBrief"?[...p.tests,...(p.trials??[])].map(t=>JSON.stringify(t)):[]);
    for(const item of p.exam??[])rows.push("实答验收 "+JSON.stringify(item));
    if(["platformSave","platformRun"].includes(kind))for(const text of p.audit??[])rows.push(text);
    for(const item of p.auditExam??[])rows.push("最终复核 "+JSON.stringify(item));
    if(p.gui)for(const field of p.gui.fields)rows.push("窗口字段 "+JSON.stringify(field));
    for(const item of p.retiring??[])rows.push(["移出已使用的工具样例",JSON.stringify(item.question),JSON.stringify(item.answer)].join("  "));
    if(rows.length){
      // Review every item without relying on OS dialog truncation.
      let groups=[""];
      for(const text of rows){
        if(groups.at(-1).length+text.length>2500&&groups.at(-1))groups.push("");
        groups[groups.length-1]+=text+"\n";
      }
      for(const [i,body] of groups.entries()){
        const result=await dialog.showMessageBox(win,{...(platform?{signal}:{}),type:"question",title:"咚豆 · 核对本次操作",
          message:(labels[kind]||"确认")+" · 样例 "+(i+1)+"/"+groups.length,
          detail:body.replace(/[\p{Cf}]/gu,"�"),buttons:["取消","继续核对"],defaultId:0,cancelId:0,noLink:true});
        if(!live()||result.response!==1||!win||win.isDestroyed())return false;
      }
    }
    const reply=await dialog.showMessageBox(win,{...(platform?{signal}:{}),type:"question",title:"咚豆 · 核对本次操作",
      message:labels[kind]||"确认操作",detail:lines.join("\n").replace(/[\p{Cf}]/gu,"�"),
      buttons:["取消",kind==="feedbackConsent"?"授权并保存":"仅本次允许"],defaultId:0,cancelId:0,noLink:true});
    return live()&&reply.response===1;
  }
  // Consent is scoped to a particular model, endpoint, engine and generation.
  // Clear grants on navigation, privacy changes, stop and shutdown.
  const permitted=new Set();
  const grantKey=(engine,route)=>JSON.stringify([engine,route.revision,route.profileId,route.baseUrl,route.model,route.generation]);
  async function routed(payload,signal) {
    if (!routeModel || privateMode || safeStart) return null;
    const generation=epoch;
    return routeModel(payload,signal,async (engine,route)=>{
      const guard=()=>generation===epoch&&!signal.aborted&&win&&!win.isDestroyed()&&!privateMode;
      if (!guard()) return false;
      const target=grantKey(engine,route);
      if (permitted.has(target)) return true;
      const kind=({
        companion:"你的问题、最近几轮对话及主动附加的选区",
        webAssistant:"你的问题、最近对话和本次请求读取的页面内容",
        vision:"本次提供的图片和问题",
        study:"问题和所选资料的摘录",
        needs:"需求描述、工具类型和困难类别",
        learning:"用于推理的练习内容和示范样例",
        planning:"任务描述和相关界面控件信息",
        research:"研究问题及资料摘录",
        personalization:"访谈内容和偏好摘要",
        design:"需求与布局偏好"
      })[engine] || "任务描述及相关资料、流程、示例或代码";
      const answer=await dialog.showMessageBox(win,{
        type:"question",signal,title:"咚豆 · 确认云端推理",
        message:route.label+" 将使用 "+route.model,
        detail:"目标服务 "+new URL(route.baseUrl).origin+"\n将发送"+kind+"。\n允许本次会话后，同一引擎的后续任务也会使用该模型，包括已授权的后台任务。更改模型配置后会重新询问。",
        buttons:["取消","仅这一次","本次会话允许"],defaultId:0,cancelId:0,noLink:true
      });
      if (!guard()) return false;
      if (answer.response===2) permitted.add(target);
      return answer.response===1 || answer.response===2;
    });
  }
  function open(options={}){
    return require(path.join(runtime,"engine.cjs")).openEngine({
      modelDir:fs.existsSync(path.join(root,"model"))?path.join(root,"model"):undefined,
      ...options,
      startPaused:stopped,
      serviceIdle:()=>!stopped&&!privateMode&&!switching&&!proposal&&!safeStart&&service().canStartBackground(),
      routeModel:routed,
      resetFeedback:()=>serviceAgent?.resetFeedback(),
      approveDesktop:(kind,p)=>approveSession(options,kind,p)
    });
  }
  function ensureEngine(){
    if(engine)return engine;
    if(!privateMode&&!safeStart){
      const meta=local.state();
      if(meta.enabled){
        engine=open({vault:local.unlock(meta),scheduler:true});
        continuous=true;boundary();
        return engine;
      }
    }
    engine=open();
    return engine;
  }
  function resume(){
    if(safeStart||privateMode||engine||!win||win.isDestroyed()||!entry?.startsWith("file:"))return;
    try{
      if(!win.webContents.isDestroyed()&&win.webContents.getURL()===entry&&
          win.webContents.mainFrame?.url===entry&&local.state().enabled)ensureEngine();
    }catch{/* A trusted request retries and surfaces the error. Never start a fallback session. */}
  }
  const files=require("./projectRead.cjs").createReader(dialog);
  function reset(){
    serviceAgent?.reset();
    permitted.clear();
    epoch++;
    continuous=false;sessionGrants=false;proposal=switching=undefined;
    engine?.close();engine=undefined;resumeToken=undefined;boundary();
    voice?.close();voice=undefined;
    native?.stop?.();native=undefined;
    files.reset();
  }
  async function emergency(){
    pauseHosts();
    proposal=switching=undefined;
    native?.stop?.();voice?.close();files.reset();
    try{return engine?await engine.dispatch({op:"stop"}):{stopped:true}}
    finally{if(sessionGrants)reset()}
  }
  function trusted(event){
    return !!win&&!win.isDestroyed()&&entry?.startsWith("file:")&&event.sender===win.webContents&&
      !event.sender.isDestroyed()&&event.senderFrame&&event.senderFrame===event.sender.mainFrame&&
      event.senderFrame.url===entry&&event.sender.getURL()===entry;
  }
  // Electron logs exception objects, including full paths, on handler rejection.
  // The preload rejects the public promise from this message-only response.
  // Older direct callers retain rejection semantics with a fixed diagnostic.
  ipcMain.handle("dongbean:engine", async (event, request, protocol) => {
    try { return await dispatch(event, request); }
    catch (error) {
      const message = rejectionMessage(error);
      if (protocol === "notice-v1") return {dongBeanRefusal: true, message};
      const refusal = new Error(message);
      refusal.stack = "[engine] request_rejected";
      throw refusal;
    }
  });
  async function dispatch(event, request) {
    const arrival=Object.freeze({entered:performance.now(),at:Date.now()});
    if(!trusted(event))throw new HostNotice("仅咚豆本机主窗口可访问协作引擎。");
    const generation=epoch;
    const guard=()=>{if(generation!==epoch||!trusted(event))throw new HostNotice("页面或隐私状态已改变。")};
    if(!request||typeof request.op!=="string"||Array.isArray(request))throw new HostNotice("无效的请求。");
    const op=request.op;
    // This ticket can only revoke the currently active question in the
    // trusted window. Do not forward it to a provider or persisted state.
    if(op==="cancelAnswer"){
      if(Object.keys(request).length!==2||typeof request.answerId!=="string")throw new HostNotice("无效的问答标识。");
      return {cancelled:serviceAgent?.cancelAnswer?.(request.answerId)===true};
    }
    let answerId;
    if(Object.hasOwn(request,"answerId")){
      if(op!=="ask"||typeof request.answerId!=="string"||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request.answerId))throw new HostNotice("无效的问答标识。");
      answerId=request.answerId;
      request={...request};
      delete request.answerId;
    }
    if(op==="nativeOpen")throw new HostNotice("请在工具管理中选择「在这里使用」。");
    if(request.private!==undefined&&typeof request.private!=="boolean")throw new HostNotice("无效的隐私选项。");
    if(request.private===true){serviceAgent?.reset();proposal=undefined;resumeToken=undefined}
    if(op==="recovery36")return {safeStart};
    if(op==="serviceAgent"){
      try{
        const blocked=()=>safeStart||privateMode||stopped||!!switching||!!proposal||
          !!engine?.paused?.()||(engine?.quietUntil?.()||0)>Date.now();
        // Only the original main frame gets a live host. This is not an IPC
        // dispatch table. Its adapters are chosen solely by the service engine.
        let platform,confirmTrainingReview;
        if(request.action==="platform"&&!request.private&&!request.demo&&!request.restored&&!request.quiet&&!blocked()&&!["leave","precompute","discard","studyStatus","studyStop"].includes(request.event)){
          const bound=ensureEngine();
          const requireLive=()=>{
            guard();
            if(blocked()||engine!==bound)throw new HostNotice("工作模块会话已改变。");
          };
          const bind=fn=>async(...args)=>{
            requireLive();const result=await fn(...args);requireLive();return result;
          };
          if(["study","studyTrain"].includes(request.event)&&trusted(event)&&
            win.isVisible()&&win.isFocused()&&!win.isMinimized()){
            const present=bound.trainingReview?.();
            if(typeof present==="function")confirmTrainingReview=async signal=>{
              const live=()=>!signal.aborted&&!blocked()&&engine===bound&&trusted(event)&&
                win.isVisible()&&win.isFocused()&&!win.isMinimized();
              requireLive();
              if(!live())return;
              const consume=present();
              if(typeof consume!=="function")return;
              const en=app.getLocale?.()?.startsWith("en");
              const answer=await dialog.showMessageBox(win,{type:"question",signal,
                title:en?"DongBean · Local study":"咚豆 · 本机研究",
                message:en?"Use one recent LoRA review to order this study?":"允许用一次近期 LoRA 验收结论安排本轮实验顺序吗？",
                detail:en?"Only a gain or a lost answer on independent questions will be shared locally. No questions, answers, scores, identifiers or weights are shared. This cannot start training or switch models. Skipping continues the study.":
                  "只在本机使用“独立题有提升”或“出现丢题”这一项结论，不传递题目、答案、分数、编号或权重。不会启动训练或切换模型。跳过仍可继续研究。",
                buttons:en?["Skip","Allow once"]:["跳过","仅此一次"],defaultId:0,cancelId:0,noLink:true});
              requireLive();
              if(answer.response===1&&live())return ()=>{requireLive();if(live())return consume()};
            };
          }
          if(bound.platform&&!blocked()){
            const p=bound.platform;
            platform={inventory:bind(p.inventory),run:bind(p.run),
              ...(p.save?{save:bind(p.save),list:bind(p.list),load:bind(p.load),forget:bind(p.forget)}:{}),
              ...(p.propose&&["design","revise"].includes(request.event)&&
                (request.allowLocalModel===true||/(?:用|请|让)(?:本机|内置)模型/.test(request.goal||""))?
                  {propose:bind(p.propose)}:{})};
          }
        }
        let base;
        if(request.action==="prepareBase"&&!blocked()&&!request.private&&!request.quiet&&!request.demo&&
            !request.restored&&request.event!=="stop"&&trusted(event)&&win.isVisible()&&win.isFocused()&&!win.isMinimized()){
          const bound=request.event==="queue"?ensureEngine():engine;
          if(bound?.prepareBase){
            const live=()=>engine===bound&&!blocked()&&trusted(event)&&win.isFocused()&&win.isVisible()&&!win.isMinimized();
            base={available:live,ready:()=>live()&&bound.baseReady(),
              prepare:signal=>live()?bound.prepareBase(signal):Promise.resolve(false),
              async confirm(signal){
                guard();
                if(signal.aborted||!live())return false;
                const en=app.getLocale?.()?.startsWith("en");
                const answer=await dialog.showMessageBox(win,{type:"question",signal,title:en?"DongBean · Local model":"咚豆 · 本机模型",
                  message:en?"Load the local base model while idle?":"空闲时提前加载本机基础模型？",
                  detail:en?"Uses local RAM and GPU resources. No messages or personal adapters are loaded. No network or training. The worker exits after two idle minutes.":
                    "使用本机内存和计算资源。只加载基础模型，不带入对话或个人适配器，不联网、不训练。进程空闲两分钟后退出。",
                  buttons:en?["Cancel","Load once"]:["取消","仅这一次"],defaultId:0,cancelId:0,noLink:true});
                guard();
                return answer.response===1&&!signal.aborted&&live();
              }};
          }
        }
        const result=await service().handle(request,{
          base,
          platform,
          confirmTrainingReview,
          blocked,guard,id:randomUUID,resources,
          progress:message=>{
            guard();
            if(blocked()||!trusted(event)||!win.isVisible()||!win.isFocused()||win.isMinimized())return false;
            event.sender.send("dongbean:service-progress",message);
            return true;
          },
          confirmSyntheticTraining:request.action==="platform"&&request.event==="studyTrain"?async signal=>{
            guard();
            const live=()=>!signal.aborted&&!blocked()&&trusted(event)&&win.isVisible()&&win.isFocused()&&!win.isMinimized();
            if(!live())return false;
            const en=app.getLocale?.()?.startsWith("en");
            const decision=await dialog.showMessageBox(win,{type:"question",signal,title:en?"DongBean · Synthetic training":"咚豆 · 本次合成训练",
              message:en?"Train a small local classifier for this study?":"允许本轮在本机训练一个小型实验分类器吗？",
              detail:en?"Only built-in examples are used. Verified labels for public operations can break ties between suggestions on the next run of this task. Your material is excluded. Training parameters are discarded. Your personal model and training schedule stay unchanged.":
                "只在本机使用内置合成样例，不读取你的材料。验证通过后，公开操作的分类可用于本任务下次运行时的同分建议排序。不保存训练参数，不修改个人模型，也不开启持续训练。",
              buttons:en?["Cancel","Allow once"]:["取消","允许本轮"],defaultId:0,cancelId:0,noLink:true});
            guard();
            return decision.response===1&&live();
          }:undefined,
          foreground:()=>trusted(event)&&win.isVisible?.()===true&&win.isMinimized?.()===false&&win.isFocused?.()===true,
          async rateDecision(kind,signal,compareBoard=false){
            // Only this window supplies the choice. The service first checks
            // the one-use receipt; no renderer strings reach the dialog.
            const live=()=>!signal.aborted&&!blocked()&&trusted(event)&&
              win.isVisible()&&!win.isMinimized()&&win.isFocused();
            guard();
            if(request.action!=="adaptiveOutcome"||request.kind!==kind||
              !["board","plan","resources"].includes(kind)||!live())return;
            const en=app.getLocale?.()?.startsWith("en");
            const message=kind==="board"?(en?"How was the initial layout?":"这次初始布景合适吗？"):
              kind==="resources"?(en?"How was the ranking of these resources?":"这次资源排序合适吗？"):
              en?"How was this task suggestion?":"这次任务分工合适吗？";
            const compare=kind==="board"&&compareBoard===true;
            const buttons=en?["Cancel","Suitable","Unsuitable"]:["取消","合适","不合适"];
            if(compare)buttons.push(...(en?
              ["Unsuitable, easier","Unsuitable, harder"]:["不合适，更省事","不合适，更费事"]));
            const scope=en?"Adjusts similar suggestions in this session only. No task content is saved.":
              "只在本次会话中调整同类方案，不保存任务内容。";
            const answer=await dialog.showMessageBox(win,{type:"question",signal,message,
              title:en?"DongBean · Feedback":"咚豆 · 评价方案",
              detail:compare?(en?"If unsuitable, you can compare the effort with the previous version of this preset to help decide what to try next. ":
                "若不合适，可以比较这个预设与上一版的操作负担，帮助选择下次预览方案。只选不合适即可跳过比较。")+scope:scope,
              buttons,defaultId:0,cancelId:0,noLink:!compare});
            guard();
            if(!live())return;
            if(answer.response===1)return "accepted";
            if(answer.response===2)return "rejected";
            if(compare&&(answer.response===3||answer.response===4))
              return {rating:"rejected",effort:answer.response===3?"easier":"harder"};
          },
          afterDownload:()=>require("./homeSession.cjs").afterDownload(win.webContents),
          assess:routeModel?.inspect?async(name,signal)=>{
            const granted=(key,route)=>generation===epoch&&!blocked()&&trusted(event)&&permitted.has(grantKey(key,route));
            const eligible=(key,route)=>["execute","composeBoard"].includes(request.action)&&granted(key,route);
            const cloud={eligible,granted,async approve(key,route,token=signal){
              if(!eligible(key,route))return false;
              const decision=await dialog.showMessageBox(win,{type:"question",signal:token,title:"咚豆 · 确认合成评测",
                message:"是否允许本次任务额外调用已授权的云端模型？",
                detail:"最多 2 次，可能产生费用。仅发送固定测试题和公开的组合规则，不发送个人材料、答案、历史或文件名。取消后仍由本机工具完成。",
                buttons:["取消","仅本次允许"],defaultId:0,cancelId:0,noLink:true});
              return decision.response===1&&eligible(key,route);
            }};
            return require("./modelBridge.cjs").assessmentEndpoint({routeModel,root,runtime,blocked,cloud,
              askBuiltin:(...args)=>ensureEngine().assessBuiltin(...args)},name,signal);
          }:undefined,
          sensitive:s=>require(path.join(runtime,"feedbackCenter.cjs")).privateText(s),
          read:op=>ensureEngine().serviceRead(op),
          feedback:(req,beforeWrite)=>{
            const bound=ensureEngine();
            return bound.feedbackCenter(req,()=>{
              guard();
              if(blocked()||engine!==bound)throw new HostNotice("本次反馈已失效。");
              beforeWrite?.();
            });
          }
        },arrival);
        guard();
        if(request.action==="prepareBase"&&request.event==="stop"&&result?.ok===true)
          engine?.stopPreparingBase?.();
        return result;
      }catch(error){
        guard();
        if(["resources","resourceOutcome"].includes(request.action))
          return {ok:false,error:"当前资源请求已失效或暂不可用，请在任务中重新匹配。"};
        return {ok:false,error:error.message};
      }
    }
    if(op==="feedbackCenter"&&(["resourceSignals","detail","assistSignals","platformSignals"].includes(request.action)||Object.hasOwn(request,"agent")||Object.hasOwn(request,"recipeV1")))
      throw new HostNotice("请从实际服务结果保留整理步骤。");
    if(["eraseHabits","needForget"].includes(op))serviceAgent?.resetFeedback();
    if(op==="feedbackCenter"&&["configure","forget","clear"].includes(request.action))serviceAgent?.resetFeedback();
    if(op==="feedbackCenter"&&(safeStart||privateMode||request.private===true))throw new HostNotice("当前会话不访问本机反馈。");
    if(safeStart&&["saveLocal","resumeLocal","enableContinuity","grantSession","import","voice","native","pickFolder"].includes(op))
      throw new HostNotice("安全启动期间已停用档案、设备授权和扩展导入。");
    if(op==="stop"){
      pauseHosts();
      proposal=switching=undefined;
      native?.stop?.();voice?.close();files.reset();
      return engine?engine.dispatch({op}):{stopped:true};
    }
    if(privateMode&&!["ask","play","bench","compose","runtime"].includes(op))throw new HostNotice("隐私会话不读取或修改个人环境。");
    if(["enableContinuity","disableContinuity","saveLocal","resumeLocal"].includes(op)&&request.private===true)
      throw new HostNotice("隐私请求不访问或修改个人档案。");
    if(op==="disableContinuity"){
      try{return {enabled:false,saved:local.disable(),scheduler:false}}
      finally{if(continuous||switching)reset();proposal=undefined}
    }
    if(op==="revokeSession"){
      if(request.private===true)throw new HostNotice("隐私请求不修改个人授权。");
      if(sessionGrants||switching?.session)reset();
      return {connected:false};
    }
    if(switching)throw new HostNotice("正在切换连续工作档案。");
    // The vault prompt owns the next confirmation. Background reads must
    // neither cancel it nor let a second proposal compete for its token.
    if(proposal){
      if(op==="discard"||op==="windowRevoke"||op!=="confirm"&&Date.now()>=proposal.until)proposal=undefined;
      else if(op==="visit")return {recorded:false};
      else if(!["confirm","status","continuity","runtime","spaceRead","needs","needContext","humanStatus","cycleStatus"].includes(op))
        throw new HostNotice("请先确认或取消启用本机档案。");
    }
    if(op==="grantSession"){
      // The caller can request capabilities, but cannot supply a directory,
      // executable, command, network destination or file names.
      const flags=["nativeBuild","training","autoTrain","useLearned","personalStorage"];
      if(request.private===true||Object.keys(request).some(k=>!["op","programs","documents","write","syncPassword","desktop","portable",...flags].includes(k))||
        flags.some(k=>request[k]!==undefined&&typeof request[k]!=="boolean"))
        throw new HostNotice("只能申请本机已知能力，请在系统选择器内指定位置。");
      const actions=request.programs??[];
      const descriptions={syntax:"Node.js 语法检查",diff:"Git 只读比较",archive:"7-Zip 打包和校验",
        sheet:"WPS 表格",document:"WPS 文字",slides:"本机生成 PPTX",chart:"FFmpeg 图表",movie:"FFmpeg 视频",
        waveform:"FFmpeg 波形",audio:"FFmpeg 音频",table:"TSV 表格",markdown:"Markdown 笔记",
        calendar:"ICS 日程",csl:"CSL JSON 文献",ris:"RIS 文献",bibtex:"BibTeX 文献"};
      const connectors=[...require(path.join(runtime,"connectorsV5.cjs")).connectorActions,
        ...require(path.join(runtime,"interopV6.cjs")).interopActions];
      if(!Array.isArray(actions)||actions.length>3+connectors.length||new Set(actions).size!==actions.length||
        !Array.from(actions).every(a=>typeof a==="string"&&["diff","syntax","archive",...connectors].includes(a)&&Object.hasOwn(descriptions,a)))
        throw new HostNotice("不支持的本机操作。");
      const custom=request.portable??[],families={node:["syntax"],git:["diff"],sevenZip:["archive"],ffmpeg:["chart","movie","audio","waveform"]};
      if(!Array.isArray(custom)||custom.length>4||new Set(custom).size!==custom.length||
        !Array.from(custom).every(f=>typeof f==="string"&&Object.hasOwn(families,f)&&families[f].some(a=>actions.includes(a))))
        throw new HostNotice("请仅为本次操作选择程序类别。");
      const desktop=request.desktop===true;
      const building=request.nativeBuild===true,training=request.training===true;
      if(request.personalStorage&&!training&&!building)throw new HostNotice("请选择个人权重或程序交付。");
      const personal=name=>[require("./runtime23.cjs").person(app.getPath("userData"),name)];
      if(!training&&(request.autoTrain||request.useLearned))throw new HostNotice("需要选择独立的本机权重目录。");
      const shared=request.syncPassword,docs=request.documents===true,write=request.write===true;
      if(shared!==undefined&&(typeof shared!=="string"||shared.length<12||shared.length>256))throw new HostNotice("同步需要单独的口令。");
      if(!actions.length&&!docs&&!write&&!shared&&!desktop&&!building&&!training)throw new HostNotice("请先选择所需能力。");
      ensureEngine();
      if(!continuous)throw new HostNotice("请先启用本机加密档案。");
      const session=switching={session:true};
      proposal=undefined;
      const valid=()=>{guard();if(switching!==session)throw new HostNotice("操作已停止。")};
      async function pick(title,items=false,single=false){
        const result=await dialog.showOpenDialog(win,{title,properties:[
          ...(single?["openFile"]:items?["openFile","multiSelections"]:["openDirectory"]),"dontAddToRecent","noResolveAliases"]});
        valid();
        if(result.canceled||!result.filePaths?.length)return null;
        return result.filePaths;
      }
      try{
        const options={programs:actions,desktop};
        const details=[];
        if(desktop)details.push("可列出本机会话内符合条件的窗口标题和应用名。选定窗口、读取或操作控件时还须逐次确认。");
        if(actions.length){
          details.push(actions.map(a=>descriptions[a]).join("、"));
        }
        if(custom.length){
          options.portable={};
          for(const name of custom){
            const paths=await pick("为 "+name+" 选择已支持的本机程序版本",false,true);
            if(!paths)return {canceled:true};
            options.portable[name]=paths[0];
            details.push(name+"  "+paths[0]);
          }
          details.push("所选版本须通过离线文件校验和合成数据试运行，失败即停用。");
        }
        if(building){
          const paths=request.personalStorage?personal("programs"):await pick("选择独立的程序交付文件夹");
          if(!paths)return {canceled:true};
          options.nativeDir=paths[0];
          details.push("程序构建与交付  "+paths[0]+"。临时构建和导出单独确认，不会运行目录中已有的 EXE。");
        }
        if(training){
          const paths=request.personalStorage?personal("weights"):await pick("选择独立的本机 LoRA 权重目录");
          if(!paths)return {canceled:true};
          options.adapterDir=paths[0];options.autoTrain=!!request.autoTrain;options.useLearned=!!request.useLearned;
          details.push("使用个人问答模型及训练目录  "+paths[0]+"。权重保存在本机，独立于加密档案。");
          if(options.autoTrain)details.push("允许恢复此前核准的自动训练和通过验收后启用权重的任务。新策略须再次确认。");
          if(options.useLearned)details.push("允许在软件规划、修复和控件选择中使用已启用的本机权重。");
        }
        if(docs||write){
          const names=await pick(docs?"选择同一文件夹内可读取的材料":"选择允许新建报告的专用文件夹",docs);
          if(!names)return {canceled:true};
          const directory=docs?path.dirname(names[0]):names[0];
          if(docs&&names.some(n=>path.dirname(n)!==directory))throw new HostNotice("请仅选同一文件夹内的文件。");
          const inputs=docs?names.map(n=>path.basename(n)):[];
          options.handoff={directory,inputs,write};
          details.push((write?"允许新建报告和归档  ":"只读  ")+directory,...inputs);
        }
        if(shared){
          const chosen=await pick("选择独立的加密同步文件夹");
          if(!chosen)return {canceled:true};
          if(options.handoff&&!path.relative(chosen[0],options.handoff.directory))throw new HostNotice("同步和资料请分开存放。");
          options.sync={directory:chosen[0],password:shared};
          details.push("加密双向同步  "+chosen[0]);
        }
        const decision=await dialog.showMessageBox(win,{type:"question",title:"咚豆 · 本次会话授权",
          message:"允许在本机使用这些能力吗？",detail:details.join("\n")+
          "\n\n将替换本次会话的旧授权，已批准且与此位置匹配的任务可能恢复。关闭、刷新、隐私模式或撤权时结束。",
          buttons:["取消","仅本次允许"],cancelId:0,defaultId:0,noLink:true});
        valid();
        if(decision.response!==1)return {canceled:true};
        const meta=local.state();
        if(!meta.enabled)throw new HostNotice("本机档案已停用。");
        // Opening is synchronous. The new host sees the last committed
        // checkpoint. Closing the previous host invalidates in-flight replies.
        const started=open({...options,vault:local.unlock(meta),scheduler:true});
        const old=engine;
        serviceAgent?.reset();
        epoch++;engine=started;sessionGrants=true;boundary();
        old.close();
        return {connected:true,desktop,programs:actions,inputs:options.handoff?.inputs||[],write,sync:!!shared,
          ...(building?{nativeBuild:true}:{}),...(training?{training:true,autoTrain:options.autoTrain,useLearned:options.useLearned}:{})};
      }finally{if(switching===session)switching=undefined}
    }
    if(op==="enableContinuity"){
      if(Object.keys(request).some(k=>k!=="op"))throw new HostNotice("持续工作仅使用本机预设授权。");
      const meta=local.state();
      if(meta.enabled){ensureEngine();return {enabled:true,scheduler:true}}
      engine?.assertCanEnable();
      local.protection();
      proposal={kind:op,token:randomUUID(),until:Date.now()+600000,preview:{
        scheduler:true,resume:meta.saved,online:false,training:false,handoff:false,
        notice:meta.saved?"恢复已保留的本机加密档案，替换本次临时会话，继续已授权课题。":
          "保存本次已确认的环境与已授权的需求记录。临时课题和训练样本不会迁入，请在启用后另行授权。以后打开咚豆时自动恢复并调度已授权的本机课题。"
      }};
      return structuredClone(proposal);
    }
    if(op==="confirm"&&proposal){
      const pending=proposal;
      if(request.private===true||request.token!==pending.token||Date.now()>=pending.until)throw new HostNotice("持续工作确认已失效。");
      // A read may still be completing. Never consume this token on a busy host.
      engine?.assertCanEnable();
      proposal=undefined;switching=pending;
      let started;
      try{
        const initial=engine&&!pending.preview.resume?await engine.initialVaultState():undefined;
        guard();
        const meta=local.state();
        if(switching!==pending||meta.enabled||meta.saved!==pending.preview.resume)throw new HostNotice("档案已改变，请重新确认。");
        const vault=local.unlock(meta,true);
        started=open({vault,scheduler:true,...(initial?{initial}:{})});
        local.enable();
        const old=engine;
        serviceAgent?.reset();
        epoch++;engine=started;started=undefined;continuous=true;boundary();
        old?.close();
        return {applied:true,enabled:true,scheduler:true,resumed:meta.saved};
      }finally{
        started?.close();
        if(switching===pending)switching=undefined;
      }
    }
    const localCall=async(run,action=true)=>{
      if(request.private)throw new HostNotice("隐私请求不能使用本机应用或文件。");
      // Status polls and stop commands must not compete for a foreground slot.
      if(!action){const result=await run();guard();return result}
      const bound=engine;
      const directory=op==="pickFolder"||op==="readFiles";
      let granted;
      const blocked=()=>safeStart||privateMode||stopped||!!switching||!!proposal||bound!==engine||
        !!bound?.paused?.()||(bound?.quietUntil?.()||0)>Date.now();
      return service().application(op,async (signal,prompt)=>{
        const invoke=async()=>{
          guard();signal.throwIfAborted();
          if(blocked())throw new HostNotice("本机操作已停止。");
          const result=await run(directory?link=>{granted=link}:undefined,{signal,prompt});
          guard();signal.throwIfAborted();
          return result;
        };
        return op!=="pickFolder"&&bound?.nativeResult?bound.nativeResult(op,invoke):invoke();
      },guard,blocked,directory?()=>granted:undefined,arrival);
    };
    if(op==="native"){
      native??=require("./nativeV2.cjs").install({app,dialog,root});
      return localCall((_,scope)=>native.call(win,{op:request.action,privateMode},scope),!["monitor","catalog"].includes(request.action));
    }
    if(op==="voice"){
      voice??=require("./voice22.cjs").createVoice22({app,dialog,root});
      return localCall((_,scope)=>voice.call(win,request.action,scope),request.action==="start");
    }
    if(request.private&&["pickFolder","readFiles","closeFolder"].includes(op))throw new HostNotice("隐私请求不能访问个人目录。");
    if(op==="pickFolder"){
      // A listing may be ready when its turn expires. Release just this
      // unpublished session, including a picker that returned after abort.
      let pending,abandoned=false;
      const discard=()=>{if(pending){files.close(pending);pending=undefined}};
      try{
        return await localCall(async (observe,scope)=>{
          const value=await files.pick(win,observe,scope);
          pending=value?.sessionId;
          if(abandoned||scope.signal.aborted)discard();
          return value;
        });
      }catch(error){
        abandoned=true;
        discard();
        throw error;
      }
    }
    if(op==="readFiles")return localCall((observe,scope)=>files.read(request.sessionId,request.names,observe,scope));
    if(op==="closeFolder")return files.close(request.sessionId);
    ensureEngine();
    if(op==="feedbackCenter"){
      try{
        if(stopped||engine.paused?.()){
          const inactive=require(path.join(runtime,"feedbackCenter.cjs")).pausedResponse(request);
          if(inactive)return {ok:true,feedback:inactive};
        }
        const feedback=await engine.feedbackCenter(request);
        guard();
        if(request.action==="experience"&&["open","forget"].includes(request.event))
          serviceAgent?.supersede(request.service);
        return {ok:true,feedback};
      }catch(e){guard();return {ok:false,error:e.message}}
    }
    if(op==="saveLocal"||op==="resumeLocal"){
      local.protection();
      if(op==="resumeLocal"){
        if(!fs.existsSync(store))return null;
        regular();
        const raw=safeStorage.decryptString(fs.readFileSync(store));
        serviceAgent?.reset();
        return engine.restore(JSON.parse(raw));
      }
      const data=JSON.stringify(await engine.snapshot());
      guard();
      if(Buffer.byteLength(data)>34*1024*1024)throw new HostNotice("请先精简资料。");
      const encrypted=safeStorage.encryptString(data);
      const tmp=store+"."+randomUUID()+".tmp";
      if(fs.existsSync(store))regular();
      try{
        fs.writeFileSync(tmp,encrypted,{flag:"wx",mode:0o600,flush:true});
        fs.renameSync(tmp,store);
      }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
      return {saved:true};
    }
    // Direct low-level operations bypass the reviewed scheduler. Only the
    // dedicated Node host may request them. Desktop training uses policy gates.
    if(["train","selectModel"].includes(op))throw new HostNotice("当前宿主没有本机模型训练权限。");
    try{
      const bound=engine;
      const call=signal=>{
        const input=privateMode?{...request,private:true}:request;
        return op==="ask"&&bound.interactive?bound.interactive(input,signal):bound.dispatch(input);
      };
      const restricted=()=>privateMode||request.private===true||safeStart||stopped||!!bound.paused?.()||
        (bound.quietUntil?.()||0)>Date.now();
      const answer=()=>service().answer(call,()=>{
        guard();
        if(bound!==engine)throw new HostNotice("问答已停止。");
      },restricted(),"conversation",answerId,arrival);
      const live=()=>generation===epoch&&bound===engine&&!switching&&!proposal&&
        !restricted()&&trusted(event)&&win.isVisible()&&win.isFocused()&&!win.isMinimized();
      const result=op!=="ask"?await call():
        bound.withPreparingBase&&request.surface===undefined&&!request.demo&&!request.restored&&!request.quiet?
          await bound.withPreparingBase(answer,live):await answer();
      guard();
      if(op==="pauseWork")pauseHosts();
      if(op==="resumeWork"&&result?.kind==="resumeWork")resumeToken=result.token;
      if(op==="confirm"&&resumeToken&&request.token===resumeToken&&result?.paused===false){
        stopped=false;resumeToken=undefined;
      }
      return result;
    }finally{boundary()}
  }
  return {
    emergency,
    leaveResources:key=>serviceAgent?.leaveResources(key),
    webMemory(name){
      if(stopped||!engine||engine.paused?.()||privateMode||safeStart||!win||win.isDestroyed()||!entry?.startsWith("file:")||
        win.webContents.isDestroyed()||win.webContents.mainFrame?.url!==entry)return null;
      return engine.webMemory(name);
    },
    async askBuiltin(system,user,signal){
      if(privateMode||safeStart||!win||win.isDestroyed()) throw new HostNotice("内置模型暂不可用。");
      signal.throwIfAborted();
      return ensureEngine().askBuiltin(system,user,signal);
    },
    bind(w,file){
      detach?.();reset();win=w;entry=file;
      const wc=w.webContents;
      const navigation=(event,url,inside,main)=>{
        const details=url&&typeof url==="object"?url:event;
        const top=typeof main==="boolean"?main:details?.isMainFrame;
        const same=typeof inside==="boolean"?inside:details?.isSameDocument;
        if(top!==false&&!same)reset();
      };
      const inPage=(_,url,main)=>{if(main!==false&&wc.getURL()!==entry)reset()};
      const listeners={"did-start-navigation":navigation,"did-navigate-in-page":inPage,
        "did-finish-load":resume,"render-process-gone":reset,"destroyed":reset};
      for(const [name,fn] of Object.entries(listeners))wc.on(name,fn);
      detach=()=>{for(const [name,fn] of Object.entries(listeners))wc.removeListener(name,fn)};
      resume();
    },
    privacy(value){reset();privateMode=!!value;if(!privateMode)resume()},
    close(){detach?.();detach=undefined;reset();win=null;entry=""}
  };
}
module.exports={installCompanion};
