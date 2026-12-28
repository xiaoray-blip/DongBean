"use strict";
const {randomUUID,randomBytes}=require("node:crypto");
const {softwareV4}=require("./core.cjs");
const {replicate}=require("./replicaV4.cjs");
const {createPrograms}=require("./programsV4.cjs");
const {createConnectors,connectorActions}=require("./connectorsV5.cjs");
const {createInterop,interopActions}=require("./interopV6.cjs");
const {createPortable,portableActions}=require("./portableV6.cjs");
const {createRefiner}=require("./refineV5.cjs");
const {practice}=require("./practiceV5.cjs");
const {createDesk}=require("./deskV5.cjs");
const {projects}=require("./projectsV7.cjs");
const {digest}=require("./handoffV3.cjs");
const {ingest}=require("./ingestV2.cjs");
const operations=new Set(["softwareBrief","syncLink","syncNow","syncReview","syncStatus","syncUnlink","program","programs","probeProgram",
  "invent","software","softwareInfo","importSoftware","enableSoftware","rollbackSoftware","removeSoftware",
  "disableSoftware","useSoftware","editResource","softwarePolicy","acceptDraft","discardDraft"]);
const ensure=(condition,error)=>{if(!condition)throw Error(error)};
const signature=value=>digest(JSON.stringify(value));
const secret=()=>randomBytes(32).toString("hex");
function validateKit(apps){
  ensure(apps.length<=48&&Buffer.byteLength(JSON.stringify(apps))<=4*1024**2,"个人软件库已满。");
  for(const row of apps){
    softwareV4.validate(row.app);
    ensure(row.previous.length<=5&&typeof row.state==="string"&&row.state.length<=4000,"软件版本或状态异常。");
  }
}
function blank(){return {apps:[],drafts:[],policy:null,link:null,recipes:[],routes:[]}}
function platform({options,core,data,ask,now,root,py,log,save,guard,stage,folder,stageExamples}){
  const kit=data.kit??=blank();
  const pinned=options.useLearned===true;
  if(pinned)ensure(options.adapterDir,"启用个人协作模型需要本机权重目录。");
  // Bind the label at the feature boundary. It survives a queued job,
  // a later confirmation or an automatic retry entered through tick.
  const infer=ask;
  const forEngine=engine=>(system,query,base,signal)=>
    infer(system,query,pinned?false:base,signal,pinned?undefined:engine);
  ask=forEngine("software");
  kit.recipes??=[];
  const grants=options.programs??[];
  ensure(Array.isArray(grants)&&Array.from(grants).every(x=>typeof x==="string"),"无效的本机软件授权。");
  const portable=createPortable(options.portable);
  const native=createPrograms(grants.filter(x=>!connectorActions.includes(x)&&!interopActions.includes(x)),portable);
  const media=createConnectors(grants.filter(x=>connectorActions.includes(x)),portable);
  const documents=createInterop(grants.filter(x=>interopActions.includes(x)));
  const backend=key=>interopActions.includes(key)?documents:connectorActions.includes(key)?media:native;
  const programs={
    describe:action=>action===undefined?[...native.describe(),...media.describe(),...documents.describe()]:backend(action).describe(action),
    plan:(action,inputs)=>backend(action).plan(action,inputs),
    run:(plan,signal)=>backend(plan.action).run(plan,signal)
  };
  const refine=createRefiner({kit,ask:forEngine("refine"),stage,guard,record,now,install});
  const learning=practice({kit,core,ask:forEngine("learning"),stage,guard,record,now,install});
  const sync=replicate({config:options.sync,core,kit,now,log,save,guard,stage,validateKit,changed:refine.changed});
  const find=id=>{
    const row=kit.apps.find(a=>a.id===id);
    ensure(row,"找不到个人软件。");return row;
  };
  const workshop=projects({options,kit,stage,stageExamples,ask:forEngine("projects"),assess:forEngine(undefined),find,record,guard,now,examples:()=>data.examples,prepareNative});
  const desk=createDesk({options,kit,core,stage,guard,record,now,root,py,folder,resource,find,refine,practice:learning,programs,connectorActions:[...connectorActions,...interopActions],ask:forEngine("planning"),projects:workshop});
  const list=()=>kit.apps.map(({id,app,enabled,previous,localOnly})=>({id,name:app.name,enabled,...(localOnly?{localOnly}:{}),
    stateful:app.stateful,version:app.version,versions:previous.length,steps:app.steps.map(s=>s.kind),tests:app.tests.length}));
  function reset(){workshop.stop();desk.reset();refine.reset();learning.erase();Object.assign(kit,blank(),{releases:[],answers:[]})}
  function record(event,id){
    guard();log(event,id);save();
  }
  function available(action){
    const info=programs.describe(action).find(v=>v.action===action);
    ensure(info?.available,"本机没有授权或找不到匹配版本的程序。");return info;
  }
  function checkArchive(hash){
    ensure(available("archive").fingerprint===hash,"归档软件版本已改变，请重新授权。");
  }
  async function archive(items,hash,signal){
    guard();checkArchive(hash);
    const inputs=items.map(i=>({name:"report."+i.format,base64:i.base64}));
    const result=await programs.run(programs.plan("archive",inputs),signal);
    signal.throwIfAborted();guard();
    items.push({format:"zip",base64:result.base64});
  }
  // Pin the exact application, not a mutable name. Mission runs cannot access private state.
  function bind(m,req){
    const auth={};
    if(req.software!==undefined){
      const row=find(req.software);
      ensure(row.enabled&&!row.app.stateful,"研究只接受已启用的无状态个人软件。");
      m.software=row.id;m.softwareHash=signature(row.app);auth.software=row.app;
    }
    if(req.archive===true){
      ensure(m.formats.length&&folder?.write,"自动归档需要已授权的报告输出。");
      auth.archive=available("archive");m.archive=auth.archive.fingerprint;
    }
    return auth;
  }
  function verify(m){
    if(m.software){
      const row=find(m.software);
      ensure(row.enabled&&!row.app.stateful&&signature(row.app)===m.softwareHash,"个人软件版本或授权已改变。");
    }
    if(m.archive)checkArchive(m.archive);
  }
  async function analyze(m,pack,signal){
    if(!m.software)return;
    verify(m);
    const app=find(m.software).app;
    const measures=m.compare?[m.compare.left,m.compare.right].map(title=>pack.measures.find(v=>v.source===m.compare.source&&v.title===title)):pack.measures;
    ensure(measures.length&&measures.every(Boolean),"本轮没有适用的数值。");
    const input=measures.map(v=>v.mean).join(",");
    const output=await refine.run(find(m.software),input,"",signal);
    signal.throwIfAborted();
    pack.tool=[pack.tool,app.name+" v"+app.version+"("+input+") = "+output.text.slice(0,1200)].filter(Boolean).join("\n");
  }
  function authorizeFiles(names){
    ensure(Array.isArray(names)&&names.length<=12&&new Set(names).size===names.length&&
      names.every(n=>folder?.names.includes(n)),"输入文件未授权。");
    return names.map(n=>folder.read(n));
  }
  function unchanged(sources){
    guard();
    for(const src of sources)ensure(folder.read(src.name).hash===src.hash,"输入文件已改变，请重新预览。");
  }
  function resource(id){
    const r=core.snapshot().world.resources.find(v=>v.id===id);
    ensure(r,"资料已移除。");return r;
  }
  function program(req){
    ensure(Object.keys(req).every(k=>["op","action","files","ids","write","request","private","software"].includes(k)),"本机操作不接受其他参数。");
    const files=authorizeFiles(req.files??[]),ids=req.ids??[];
    ensure(Array.isArray(ids)&&ids.length<=12&&new Set(ids).size===ids.length,"无效的资源列表。");
    const rows=ids.map(resource);
    const write=req.write===true;
    if(write)ensure(folder?.write,"未授权输出目录。");
    const inputs=[...files,...rows.map((r,i)=>({name:"resource-"+(i+1)+(req.action==="syntax"?".js":".txt"),base64:Buffer.from(r.text).toString("base64")}))];
    let generated;
    if(req.software!==undefined){
      const row=find(req.software);
      ensure(row.enabled,"请先在本机验收软件。");
      const js=row.app.steps.filter(s=>s.kind==="js");
      ensure(js.length,"此软件仅组合内建步骤，无自定义函数。");
      // Preview the identical pure function bodies tested by the guest. No
      // private state, test cases or surrounding application data are included.
      const source=js.map((s,i)=>"function transform"+(i+1)+"(input){\n"+s.code+"\n}").join("\n");
      inputs.push({name:"generated.js",base64:Buffer.from(source).toString("base64")});
      generated={id:row.id,name:row.app.name,version:row.app.version,source};
    }
    const p=programs.plan(req.action,inputs);
    const current=()=>{
      unchanged(files);
      for(const row of rows)ensure(signature(resource(row.id))===signature(row),"所选资料已改变。");
    };
    const preview={...p,generated,resources:rows.map(({id,name})=>({id,name})),write};
    return stage("program",preview,async signal=>{
      current();
      if(options.approveDesktop)ensure(await options.approveDesktop("program",structuredClone(preview))===true,"已取消本机操作。");
      signal.throwIfAborted();current();
      const result=await programs.run(p,signal);
      signal.throwIfAborted();current();
      const receipt=write?folder.publish(randomUUID(),[result],secret()):null;
      record("program",p.action);
      return {...result,receipt};
    });
  }
  async function install(app,old,info,signal,extra={}){
    const checked=softwareV4.validate(app);
    const proof=await softwareV4.check(checked,signal);
    signal.throwIfAborted();
    ensure(proof.pass,"软件未通过本机独立验收。");
    const previous=old&&!extra.activate?[old.app,...old.previous].slice(0,5):old?.previous||[];
    const row={id:old?.id??randomUUID(),app:checked,state:old?.state??"",enabled:true,previous};
    if(old?.localOnly||extra.localOnly)row.localOnly=true;
    const next=[row,...kit.apps.filter(a=>a.id!==row.id)];
    validateKit(next);
    return stage("installSoftware",{id:row.id,app:checked,proof,...info,localOnly:!!row.localOnly,prior:old?.app.version,
      notice:"只在隔离计算器中执行。无法直接调用本机程序、文件、网络或密钥。"},async confirmSignal=>{
      guard();confirmSignal.throwIfAborted();
      extra.beforeInstall?.();
      kit.apps=next;refine.changed(row.id);
      if(extra.draft)kit.drafts=kit.drafts.filter(d=>d.id!==extra.draft);
      record("software-installed",row.id);
      return {id:row.id,version:row.app.version,enabled:true,passed:proof.passed};
    });
  }
  // Prepare a private version without modifying the installed one. A failed
  // compilation, an expired proposal or a refused export leaves it untouched.
  function prepareNative(app,old){
    const snapshot=signature(kit.apps);
    const row={id:old?.id??randomUUID(),app:softwareV4.validate(app),enabled:true,
      state:old?.state??"",previous:old?[old.app,...old.previous].slice(0,5):[],localOnly:true};
    const next=[row,...kit.apps.filter(other=>other.id!==row.id)];
    validateKit(next);
    return {row,check(){
      guard();
      ensure(snapshot===signature(kit.apps)&&(!old||find(row.id)===old),"个人软件已变化，候选已失效。");
    },commit(){kit.apps=next;refine.changed(row.id)}};
  }
  async function use(req,signal){
    const row=find(req.id);
    ensure(row.enabled,"软件未在本机启用，请先验收。");
    ensure([req.text,req.file,req.resource].filter(x=>x!==undefined).length===1,"请指定一份输入。");
    const src=req.file===undefined?[]:authorizeFiles([req.file]);
    let input=req.text;
    if(req.resource!==undefined)input=resource(req.resource).text;
    if(src.length){
      const r=await ingest({root,py},{name:src[0].name,base64:src[0].base64},signal);
      ensure(!r.truncated,"文件超出可处理范围。");input=r.text;
    }
    const out=await refine.run(row,input,row.state,signal);
    signal.throwIfAborted();
    const keep=req.keep===true;
    const id=randomUUID();
    const result={id,name:row.app.name,type:"结果",text:out.text,from:"个人软件",at:now()};
    return stage("useSoftware",{id:row.id,input,text:out.text,keep,stateful:row.app.stateful,
      ...(row.app.stateful?{before:row.state,after:out.state}:{})},async confirmSignal=>{
      unchanged(src);confirmSignal.throwIfAborted();
      const publish=keep?core.preparePublication(result,"","个人软件"):null;
      validateKit(kit.apps.map(a=>a===row?{...a,state:out.state}:a));
      row.state=out.state;publish?.();
      const ref=learning.observe(input,[],["text","text"],[row],out.text);
      core.learned("code");record("software-run",row.id);
      return {text:out.text,resource:keep?id:undefined,ref};
    });
  }
  function idea(){
    const p=kit.policy;
    if(!p?.enabled||!p.remaining||kit.drafts.length>=4||p.attempted)return null;
    // Derive an oracle from repeated pure transforms only. Never send user content,
    // labels, source paths or logged outputs to the generator.
    const labels={trim:"去掉每行两端空白并删除空行",unique:"按行去重并保留首次出现顺序",csv:"把制表符、中文逗号、中英文分号替换为英文逗号"};
    const evaluate=(x,step)=>step==="trim"?x.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).join("\n"):
      step==="unique"?[...new Set(x.split(/\r?\n/))].join("\n"):x.replace(/[\t，;；]/g,",");
    for(const board of core.snapshot().world.boards){
      const counts=new Map();
      for(const line of board.logs){
        if(line.source!=="完成")continue;
        const ops=line.steps.split(",").filter(x=>x!=="publish");
        if(ops.length<2||ops.length>6||!ops.every(x=>Object.hasOwn(labels,x)))continue;
        const id=ops.join(",");
        counts.set(id,1+(counts.get(id)||0));
        if(counts.get(id)<3)continue;
        const name="常用流程 · "+ops.map(op=>({trim:"清理",unique:"去重",csv:"分隔符"})[op]).join("、");
        if(kit.apps.some(a=>a.app.name===name)||kit.drafts.some(d=>d.app.name===name))continue;
        const tests=[" B  \n A\nB\n\n", "x，y\nx;y\nx\ty\nx，y", " A\nA \na\n A\nC"].map(input=>({input,expected:ops.reduce(evaluate,input)}));
        return {name,text:"处理多行文字，依次"+ops.map(x=>labels[x]).join("，然后")+"。只输出处理后文本，保持大小写和原顺序。",tests};
      }
    }
    const uses=data.missions.filter(m=>m.compare&&!m.software).reduce((n,m)=>n+m.history.length,0);
    if(uses<2||kit.apps.some(a=>a.app.name==="两组均值相对变化"))return null;
    return {name:"两组均值相对变化",text:"输入是用英文逗号分隔的两个正数 a,b。计算 (a-b)/b*100，返回保留两位小数再拼接 % 的字符串，不加描述。",
      tests:[{input:"16,20",expected:"-20.00%"},{input:"24,20",expected:"20.00%"},{input:"5,5",expected:"0.00%"}]};
  }
  async function draft(signal){
    const spec=idea();ensure(spec,"暂时没有可验证的重复需求。");
    kit.policy.remaining--;kit.policy.attempted=true;
    record("software-drafting","");
    try{
      const made=await softwareV4.create(spec,null,forEngine("learning"),signal);
      signal.throwIfAborted();guard();
      const id=randomUUID();
      kit.drafts.push({id,...made});
      record("software-draft",id);
      return {draft:id,passed:made.passed};
    }catch(e){
      if(!signal.aborted)record("software-failed","");
      throw e;
    }
  }
  function due(){return sync.due()||refine.due()||learning.due()||!!idea()}
  async function tick(signal){
    if(sync.due())return sync.exchange(signal);
    if(refine.due())return refine.tick(signal);
    if(learning.due())return learning.tick(signal);
    return draft(signal);
  }
  async function invoke(req,signal){
    if(workshop.handles(req.op))return workshop.invoke(req,signal);
    if(desk.handles(req.op))return desk.invoke(req,signal);
    if(refine.handles(req.op))return refine.invoke(req,signal);
    if(learning.handles(req.op))return learning.invoke(req,signal);
    switch(req.op){
      case "syncLink":return sync.link(req);
      case "syncNow":return sync.exchange(signal);
      case "syncUnlink":return sync.unlink();
      case "syncReview":return sync.review(req,signal);
      case "syncStatus":return sync.status();
      case "programs":return programs.describe();
      case "probeProgram":{
        ensure(portableActions.includes(req.action)&&grants.includes(req.action)&&
          Object.keys(req).every(k=>["op","action","request"].includes(k)),"只能试运行已授权的程序。");
        const action=req.action,info=available(action);
        const preview={...info,notice:"使用内置合成材料验证所选版本。不会使用你的文件。"};
        return stage(req.op,preview,async approved=>{
          if(options.approveDesktop)ensure(await options.approveDesktop("probeProgram",structuredClone(preview))===true,"已取消试运行。");
          approved.throwIfAborted();guard();
          ensure(available(action).fingerprint===info.fingerprint,"程序版本已改变。");
          const result=await portable.probe(action,backend(action),approved);
          approved.throwIfAborted();guard();record("probe",action);
          return result;
        });
      }
      case "program":return program(req);
      case "software":return {apps:list(),drafts:kit.drafts.map(d=>({id:d.id,name:d.app.name,passed:d.passed})),policy:kit.policy};
      case "softwareInfo":{
        const row=find(req.id);
        return {id:row.id,app:row.app,enabled:row.enabled,localOnly:!!row.localOnly,history:row.previous.map(v=>v.version)};
      }
      case "softwarePolicy":{
        const p={enabled:req.enabled===true,remaining:req.enabled===true?1:0,attempted:false};
        return stage("softwarePolicy",{...p,notice:"发现重复的数据比较或纯文本处理流程后，允许所选学习模型创建一份隔离草稿。只使用合成样例，无权安装或执行系统动作。"},
          async()=>{kit.policy=p;record("software-policy","");return p});
      }
      case "discardDraft":case "acceptDraft":{
        const row=kit.drafts.find(d=>d.id===req.id);
        ensure(row,"没有这份草稿。");
        if(req.op==="discardDraft"){
          kit.drafts=kit.drafts.filter(d=>d!==row);record("discard-draft",row.id);return {discarded:true};
        }
        return install(row.app,null,{source:"自动草稿",attempts:row.attempts},signal,{draft:row.id});
      }
      case "softwareBrief":{
        ensure(typeof req.text==="string"&&req.text.trim()&&req.text.length<=1000,"请描述软件需要解决的问题。");
        const raw=await ask('给需求拟定三个不同的简短验收例。只输出 JSON，格式 {"name":"简短软件名","tests":[{"input":"输入","expected":"预期文本"}]}。输入和输出都是字符串。不要代码，不要读取真实文件。',req.text,true,signal);
        signal.throwIfAborted();
        let brief;
        try{brief=JSON.parse(raw.trim().replace(/^(?:\x60){3}(?:json)?|(?:\x60){3}$/gi,"").trim())}catch{throw Error("模型未生成可核对的例子，请提供验收用例。")}
        ensure(typeof brief?.name==="string"&&brief.name.trim()&&brief.name.length<=60&&Array.isArray(brief.tests)&&
          brief.tests.length>=2&&brief.tests.length<=5&&brief.tests.every(v=>typeof v?.input==="string"&&typeof v?.expected==="string"&&
          v.input.length<=512&&v.expected.length<=512)&&new Set(brief.tests.map(v=>v.input)).size===brief.tests.length,"未获得有效的验收用例。");
        const spec={name:brief.name,text:req.text,tests:brief.tests.map(({input,expected})=>({input,expected}))};
        return stage("softwareBrief",{...spec,notice:"验收样例由同一模型拟定，请先核对。确认后才生成软件，安装另需批准。"},async approved=>{
          const {app,...info}=await softwareV4.create(spec,null,ask,approved);
          return install(app,null,{source:"本人核对模型拟定的样例",...info},approved);
        });
      }
      case "invent":{
        const old=req.id?find(req.id):null;
        if(old)ensure(old.enabled,"请先复验当前版本。");
        const {name=old?.app.name,text,tests=[]}=req;
        const spec={name,text,tests,...(req.stateful===undefined?{}:{stateful:req.stateful})};
        const {app,...info}=await softwareV4.create(spec,old?.app,ask,signal);
        return install(app,old,{source:"模型创作",...info},signal);
      }
      case "importSoftware":{
        const row=req.id?find(req.id):null;
        const app=row?softwareV4.upgrade(req.app,row.app):req.app;
        return install(app,row,{source:"外部定义"},signal);
      }
      case "enableSoftware":{
        const row=find(req.id);
        return install(row.app,row,{source:"本机复验"},signal,{activate:true});
      }
      case "rollbackSoftware":{
        const row=find(req.id),old=row.previous[0];
        ensure(old,"没有上一版本。");
        return install(old,row,{source:"恢复以前版本"},signal);
      }
      case "removeSoftware":case "disableSoftware":{
        const row=find(req.id);
        return stage(req.op,{id:row.id,name:row.app.name,remove:req.op==="removeSoftware"},async()=>{
          if(req.op==="removeSoftware")kit.apps=kit.apps.filter(a=>a!==row);else row.enabled=false;
          refine.changed(row.id);record(req.op,row.id);return {id:row.id,enabled:false};
        });
      }
      case "useSoftware":return use(req,signal);
      case "editResource":{
        const before=resource(req.id);
        ensure(typeof req.text==="string"&&req.text.trim()&&req.text.length<=120000,"请提供修改后的正文。");
        const after={...before,text:req.text,at:now()};
        return stage("editResource",{before,after},async()=>{
          const snapshot=core.snapshot();
          ensure(signature(before)===signature(resource(req.id)),"材料已经修改。");
          snapshot.world.resources=snapshot.world.resources.map(r=>r.id===req.id?after:r);
          core.prepareSync(snapshot).apply();record(req.op,req.id);return {applied:true};
        });
      }
      default:throw Error("未知操作。");
    }
  }
  return {handles:code=>operations.has(code)||desk.handles(code)||refine.handles(code)||learning.handles(code)||workshop.handles(code),
    invoke,bind,verify,analyze,archive,sync,due,tick,reset,answer:workshop.answer,
    stop(){workshop.stop();desk.reset()},close(){workshop.stop();desk.close()},
    erase(){kit.answers=[];learning.erase()}};
}
module.exports={platform};
