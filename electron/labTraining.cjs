"use strict";
const {spawn}=require("node:child_process");
const fs=require("node:fs");
const path=require("node:path");
const {createHash,randomUUID}=require("node:crypto");
const isId=id=>typeof id==="string"&&/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(id);
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const validBlind=values=>Array.isArray(values)&&values.length>=4&&values.length<=64&&values.length%2===0&&
  new Set(values).size===values.length&&values.every(x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x));
function read(file,max=1024**2){
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||!st.size||st.size>max)throw Error("文件无效");
  return fs.readFileSync(file);
}
function directory(folder){
  const st=fs.lstatSync(folder);
  if(!st.isDirectory()||st.isSymbolicLink())throw Error("本机版本目录不可用");
}
function training({folder,root,py,env,portable=false}){
  let job=null;
  const active=path.join(folder,"active.txt");
  function selection(){
    try{
      const value=read(active,96).toString("utf8").trim();
      return isId(value)?value:"invalid";
    }catch(e){return e.code==="ENOENT"?"":"invalid"}
  }
  function catalog(){
    const entries=new Map();
    if(!fs.existsSync(folder))return entries;
    directory(folder);
    for(const id of fs.readdirSync(folder).filter(isId)){
      try{
        const dir=path.join(folder,id);
        directory(dir);
        const file=path.join(dir,"report.json"),raw=read(file),r=JSON.parse(raw);
        const latest=r.format===3;
        const version={id,at:fs.statSync(file).mtimeMs,summary:String(r.summary||"").slice(0,600),
          parent:r.parent??"",generation:r.generation??1,approved:false,
          checks:r.checks,metrics:r.metrics};
        const entry={version,digest:hash(raw),base:r.base,parentDigest:r.parentSha256,report:r,valid:false};
        entries.set(id,entry);
        if(!r.ok||r.approved!==true||r.ok!==true||!r.checks||
            !["heldout","general","frozen"].every(k=>r.checks[k]===true)||
            !Object.values(r.checks).every(v=>v===true)||!/^[\da-f]{64}$/.test(r.base))continue;
        if(latest){
          if(r.id!==id||r.checks.baseGeneral!==true||typeof r.parent!=="string"||
            !Number.isInteger(r.generation)||r.generation<1||r.generation>512||
            !Array.isArray(r.trainKeys)||r.trainKeys.length<4||r.trainKeys.length>18||
            !r.trainKeys.every(x=>typeof x==="string"&&/^[\da-f]{64}$/.test(x))||
            !r.metrics||Object.hasOwn(r.metrics,"anchors")!==Object.hasOwn(r.checks,"anchors")||
            (r.parent?(!isId(r.parent)||r.generation<=1||!/^[\da-f]{64}$/.test(r.parentSha256)):
              (r.generation!==1||r.parentSha256!=="")))continue;
        }else if(["format","generation","parent","parentSha256","trainKeys"].some(k=>Object.hasOwn(r,k)))continue;
        const cfg=read(path.join(dir,"adapter_config.json"));
        if(hash(cfg)!==r.configSha256||hash(read(path.join(dir,"adapter_model.safetensors"),64*1024**2))!==r.adapterSha256)continue;
        const metadata=JSON.parse(cfg);
        entry.valid=metadata.peft_type==="LORA"&&metadata.task_type==="CAUSAL_LM"&&metadata.r===4&&metadata.lora_alpha===8&&
          Array.isArray(metadata.target_modules)&&metadata.target_modules.slice().sort().join(",")==="q_proj,v_proj";
      }catch{/* Missing, partial or changed versions cannot be selected. */}
    }
    for(const e of [...entries.values()].filter(v=>v.valid).sort((a,b)=>a.version.generation-b.version.generation)){
      const v=e.version,prev=entries.get(v.parent);
      v.qualified=!v.parent||!!prev&&prev.version.approved&&prev.version.generation===v.generation-1&&
        prev.base===e.base&&prev.digest===e.parentDigest;
      v.approved=v.qualified;
      if(e.report.requiresReview===true){
        v.approved=false;
        try{
          const receipt=JSON.parse(read(path.join(folder,v.id,"acceptance.json"),8192));
          if(receipt.blindKeys!==undefined){
            if(!validBlind(receipt.blindKeys))continue;
            e.blindKeys=receipt.blindKeys;
          }
          v.approved=v.qualified&&receipt.digest===e.digest&&receipt.id===v.id&&receipt.retained===true&&
            receipt.live===3&&/^[0-9a-f]{64}$/.test(receipt.suiteId);
        }catch{/* Interrupted, failed and unreviewed candidates stay inactive. */}
      }
    }
    return entries;
  }
  function status(){
    const entries=catalog(),id=selection(),selected=entries.get(id)?.version.approved?id:"";
    const versions=[...entries.values()].map(e=>e.version).sort((a,b)=>b.at-a.at);
    return {versions,selected,invalidSelection:id!==selected};
  }
  function invoke(args,input,ms){
    if(job)throw Error("训练器正在忙。");
    const options={...env};delete options.DONGBEAN_ADAPTER;
    return new Promise((resolve,reject)=>{
      const proc=spawn(py,["-B",...(portable?["-X","utf8"]:[]),"-u",path.join(root,"tune.py"),...args],{
        cwd:root,env:options,windowsHide:true,shell:false,stdio:["pipe","pipe","ignore"]
      });
      const item=job={cancelled:false,proc};
      const stop=()=>{item.cancelled=true;proc.kill()};
      const timer=setTimeout(stop,ms);
      let result="";
      proc.stdin.on("error",()=>{});
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data",s=>{result+=s;if(result.length>1000000)stop()});
      proc.on("error",()=>{item.cancelled=true});
      proc.on("close",code=>{
        clearTimeout(timer);job=null;
        try{
          if(item.cancelled)throw Error();
          const report=JSON.parse(result.trim());
          if(code!==0&&report?.ok!==false)throw Error();
          resolve(report);
        }catch{reject(Error("训练或校验已中止，当前模型未改变。"))}
      });
      proc.stdin.end(input?JSON.stringify(input):"","utf8");
    });
  }
  function binding(){
    const id=selection();
    if(!id)return {id:"",digest:""};
    const current=catalog().get(id);
    if(!current?.version.approved)throw Error("当前版本已失效，请先退回基座。");
    return {id,digest:current.digest};
  }
  function recoveryStamp(){
    // This route can quarantine only the broken selector. Never follow a
    // link, touch a weight directory or remove an approved selection.
    directory(folder);
    if(!status().invalidSelection)throw Error("当前没有失效的版本选择。");
    const s=fs.lstatSync(active,{bigint:true});
    if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1n||s.size>1048576n)
      throw Error("选择文件不是可安全隔离的本机普通文件。");
    return hash([s.dev,s.ino,s.birthtimeNs,s.ctimeNs,s.mtimeNs,s.size,hash(fs.readFileSync(active))].join(":"));
  }
  function recoverBase(expected,guard){
    if(job)throw Error("训练尚未结束");
    guard();
    if(!expected||expected!==recoveryStamp())throw Error("选择文件已改变，请重新确认。");
    fs.renameSync(active,path.join(folder,"inactive-"+randomUUID()+".txt"));
    return status();
  }
  // The scheduling preview reuses only an index of the active lineage. The
  // final training check always rebuilds it from the freshly verified files.
  let cachedReview;
  function priorReviewFilter(entries){
    const id=selection();
    if(!id)return ()=>false;
    if(!entries&&cachedReview?.id===id)return cachedReview.filter;
    const versions=entries??catalog(),history=[];
    for(let entry=versions.get(id);entry?.version.approved;entry=versions.get(entry.version.parent))
      if(entry.blindKeys)history.push([entry.version.id,new Set(entry.blindKeys)]);
    const filter=row=>history.some(([version,known])=>
      require("./progressV8.cjs").blindKeys(version,[row]).some(k=>known.has(k)));
    cachedReview={id,filter};
    return filter;
  }
  async function select(id,{live=false,guard=()=>{},expected,timeout=120000,review,blindKeys}={}){
    if(job)throw Error("训练尚未结束");
    directory(folder);
    guard();
    let probes;
    if(id===""){
      if(fs.existsSync(active))fs.unlinkSync(active);
    }else{
      const entry=catalog().get(id);
      const promote=live&&entry?.report.requiresReview===true&&!entry.version.approved&&
        review?.candidate?.id===id&&review.parent?.id===selection()&&review.vsBase?.lost===0&&
        review.vsParent?.lost===0&&review.trend?.consistent===true&&/^[0-9a-f]{64}$/.test(review.suiteId);
      if(!isId(id)||!(entry?.version.approved||promote&&entry.version.qualified))throw Error("版本未通过检查");
      if(blindKeys!==undefined&&(!promote||review?.pass!==true||!validBlind(blindKeys)))
        throw Error("独立盲测记录不完整。");
      if(live&&(!expected||entry.digest!==expected||entry.report.checks.anchors!==true))
        throw Error("训练报告或验收题已更改。");
      const previous=selection();
      const result=await invoke([live?"--verify-live":"--verify",path.join(folder,id)],null,timeout);
      guard();
      if(live){
        if(result.live!==3)throw Error("候选加载或独立生成检查失败，保留原版。");
        probes=result.live;
      }
      const final=catalog().get(id);
      if(!result?.ok||!result.approved||result.id!==id||result.digest!==entry.digest||!(final?.version.approved||promote&&final?.version.qualified)||
          final.digest!==entry.digest||previous!==selection())throw Error("参数、父版本或基座校验失败，未切换版本。");
      const tmp=active+"."+randomUUID()+".tmp";
      try{
        fs.writeFileSync(tmp,id,{flag:"wx",mode:0o600,flush:true});
        guard();
        if(promote){
          const receipt={id,digest:entry.digest,suiteId:review.suiteId,retained:true,live:probes};
          if(blindKeys)receipt.blindKeys=blindKeys;
          fs.writeFileSync(path.join(folder,id,"acceptance.json"),JSON.stringify(receipt),{flag:"wx",mode:0o600,flush:true});
          if(!catalog().get(id)?.version.approved)throw Error("实答复验记录无法验证。");
        }
        fs.renameSync(tmp,active);
      }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
    }
    return {...status(),...(live?{probes}:{})};
  }
  function removeFiles(id){
    if(!isId(id))throw Error("版本编号错误。");
    const dir=path.join(folder,id);
    if(!fs.existsSync(dir))return;
    directory(dir);
    for(const n of ["adapter_config.json","adapter_model.safetensors","report.json","report.tmp","README.md","acceptance.json"]){
      const target=path.join(dir,n);
      if(fs.existsSync(target))fs.unlinkSync(target);
    }
    if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);
  }
  function discard(id){
    if(!isId(id)||job)throw Error("无法删除");
    const versions=status().versions;
    if(versions.some(v=>v.parent===id))throw Error("仍有后续版本依赖此版本。");
    if(selection()===id)fs.unlinkSync(active);
    removeFiles(id);
    return status();
  }
  async function train(samples,anchors=[],timeout=600000,gentle=false,requiresReview=false){
    const valid=s=>[s?.question,s?.answer].every(x=>typeof x==="string"&&x.trim()&&x.length<=512&&!x.includes("<|")&&!x.includes("\0"));
    if(job||!Array.isArray(samples)||samples.length<6||samples.length>24||!samples.every(valid)||
        !Array.isArray(anchors)||anchors.length===1||anchors.length>24||!anchors.every(valid))throw Error("请检查纠正样本与回归验收题。");
    fs.mkdirSync(folder,{recursive:true});
    const entries=catalog(),parent=selection(),base=entries.get(parent);
    if(parent&&!base?.version.approved)throw Error("当前版本校验失败，请先退回基座。");
    if(parent&&[...samples,...anchors].some(priorReviewFilter(entries)))
      throw Error("样例与当前版本或父版本的独立盲测重合。");
    const id=randomUUID(),dir=path.join(folder,id);
    const pair=({question,answer,preferenceKey})=>({question,answer,...(preferenceKey?{preferenceKey}:{})});
    let report;
    try{
      report=await invoke([dir],{samples:samples.map(pair),anchors:anchors.map(pair),parent,parentSha256:base?.digest||"",
        ...(gentle?{gentle:true}:{}),...(requiresReview?{requiresReview:true}:{})},timeout);
    }catch(e){
      try{removeFiles(id)}catch{/* Candidate will be excluded on the next scan. */}
      throw e;
    }
    if(!report?.ok)return {...status(),candidate:"",message:report?.summary||"本轮训练未完成。"};
    const candidate=catalog().get(id);
    if(!candidate||JSON.stringify(candidate.report)!==JSON.stringify(report)||report.id!==id||report.parent!==parent||
        report.approved!==!!candidate.version.qualified||requiresReview&&report.requiresReview!==true||
        parent!==selection()||candidate.version.parent!==parent){
      removeFiles(id);throw Error("训练期间版本发生变化，已放弃本轮候选。");
    }
    return {...status(),candidate:id,digest:candidate.digest,message:candidate.version.summary};
  }
  function reviewedLineage(id,expected,catalogBefore=catalog()){
    const entry=catalogBefore.get(id);
    if(!isId(id)||!entry?.version.qualified||!expected||expected!==entry.digest)
      throw Error("目标权重版本已变化或不合格。");
    const lineage=[];
    for(let p=entry;p;p=catalogBefore.get(p.version.parent)){
      if(!p.version.qualified||!p.report.trainKeys)throw Error("无法隔离历史训练题。");
      lineage.push(p.report);
    }
    return lineage;
  }
  async function measure(id,cases,{guard=()=>{},expected,timeout=300000}={}){
    guard();
    const catalogBefore=catalog(),entry=catalogBefore.get(id),activeBefore=selection();
    const lineage=reviewedLineage(id,expected,catalogBefore);
    const questions=cases.map(c=>c.question);
    const response=await invoke(["--blind",path.join(folder,id)],{questions,digest:entry.digest},timeout);
    guard();
    const final=catalog().get(id);
    if(!response.ok||response.digest!==entry.digest||response.parent!==entry.version.parent||
        response.id!==id||!final?.version.qualified||final.digest!==entry.digest||selection()!==activeBefore)
      throw Error("实答中断，或题目与历史数据重叠，原版本不变。");
    const outputs=new Map(response.results.map(r=>[r.id,r.answers]));
    if(outputs.size!==(entry.version.parent?3:2)||!outputs.has("")||!outputs.has(entry.version.parent)||!outputs.has(id))
      throw Error("未获得各对照版本的完整回复。");
    return {outputs,lineage};
  }
  function reviewedDigest(id){
    const entry=catalog().get(id);
    if(!entry?.version.approved)throw Error("目标版本未通过验收。");
    return entry.digest;
  }
  // Read an unapproved candidate for its mandatory blind examination. This
  // never creates the acceptance receipt or grants ordinary selection.
  function pendingDigest(id){
    const entry=catalog().get(id);
    if(!entry?.version.qualified||entry.version.approved||entry.report.requiresReview!==true)
      throw Error("没有可复验的待审候选。");
    return entry.digest;
  }
  return {status,binding,select,train,measure,reviewedDigest,pendingDigest,priorReviewFilter,reviewedLineage,recoveryStamp,recoverBase,discard,clear(){
    if(job)throw Error("训练尚未结束");
    if(fs.existsSync(folder)){
      directory(folder);
      if(fs.existsSync(active))fs.unlinkSync(active);
      for(const id of fs.readdirSync(folder).filter(isId))removeFiles(id);
    }
  },stop(){if(job){job.cancelled=true;job.proc.kill()}},busy:()=>!!job,adapter(receive){
    // Use the same validated selection for both inference and attribution.
    const current=binding();
    receive?.(current);
    return current.id?path.join(folder,current.id):"";
  }};
}
module.exports={training};
