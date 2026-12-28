"use strict";
// Trusted main-process adapters. Catalog rows are data only. Execution rebuilds
// the exact same binding, then repeats that check after native consent and work.
const {createHash,randomUUID}=require("node:crypto");
const {capabilities39,softwareV4,describeTool22,checkGenerated22,tryTool22,rules22,runSteps}=require("./core.cjs");
const {privateText}=require("./feedbackCenter.cjs");
const {indexResources}=require("./search22.cjs");
const ensure=(ok,message="当前模块不可用，请重新核对。")=>{if(!ok)throw Error(message)};
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0,32);
const name=(s,fallback)=>privateText(s)||/[\p{Cc}<>]/u.test(s)||!s.trim()?fallback:s.trim().slice(0,48);
const ops=new Set(["trim","unique","csv","numbers","todos","pad","data","publish"]);
const requireLocal=()=>{throw Error("请回到原任务运行此步骤。")};
function adapters(data,{world,shelf},board){
  const rows=new Map();
  function add(op,binding,label,input,output,description,run,ports,audit=[]){
    const id="host."+op+"."+hash(binding);
    const cap={id,op,label,input,output,description,domain:capabilities39[op].domain,
      permission:"sandbox",available:true,...(ports?{ports}:{})};
    ensure(!rows.has(id));
    rows.set(id,{cap,run,audit});
  }
  // The resource index lives only for this authorized call. Do not expose
  // filenames, paths, queries, snippets or identifiers during discovery.
  const resources=world.resources;
  if(resources.length){
    const ids=resources.map(r=>r.id);
    add("search",ids,"检索本机资料库","text","lines","确认后从本机资料搜索相关标题，不联网。",
      ([q])=>{
        ensure(q.trim().length<=200);
        const index=indexResources(resources);
        try{return index.query(q).slice(0,12).map(hit=>resources.find(r=>r.id===hit.id).name).join("\n")}
        finally{index.close()}
      },[{label:"本机资料关键词",type:"text"}]);
    add("read",ids,"读取本机资料","text","text","确认后按完整标题读取唯一一份本机资料，不联网。",
      ([q])=>{
        const hits=resources.filter(r=>r.name===q.trim());
        ensure(hits.length===1);
        return hits[0].text;
      },[{label:"完整资料标题",type:"text"}]);
  }
  const flow=shelf.flows.find(f=>f.id===shelf.focus);
  if(flow?.steps.some(step=>!step.done))
    add("needContext",flow.id,"当前计划待办","none","tasks","确认后读取当前计划未完成的目标和时长。",
      ()=>flow.steps.filter(step=>!step.done).map(s=>s.goal+"（"+s.minutes+" 分钟）").join("\n"));
  for(const {id,app,enabled} of data.kit?.apps||[]){
    if(!enabled||app.stateful||!app.tests?.length)continue;
    add("useSoftware",[id,app],name(app.name,"已验收的个人软件"),"text","text",
      "个人软件 v"+app.version+"，仅处理本次输入。确认后复测并重放，不写软件状态。",
      async([input],signal)=>{
        ensure((await softwareV4.check(app,signal)).pass);
        const {text}=await softwareV4.run(app,input,"",signal);
        ensure((await softwareV4.run(app,input,"",signal)).text===text);
        return text;
      });
  }
  const tool=(id,value)=>{
    let item;
    try{item=describeTool22(value)}catch{return}
    if(!item.tests.length||!item.fields.length)return;
    const ports=item.fields.map(f=>({label:name(f.label,"输入"),type:f.kind}));
    add("use",[id,item],name(item.name,"工坊工具"),ports[0].type,"text",
      "核对源码后在隔离环境复测并重放本次输入。仅使用本次填写的字段。",
      async(values,signal)=>{
        ensure((await checkGenerated22(value,signal)).pass);
        const text=await tryTool22(item,values,signal);
        ensure(await tryTool22(item,values,signal)===text);
        return text;
      },ports,item.code.match(/[\s\S]{1,1400}/gu)||[]);
  };
  for(const skill of world.skills)tool("skill:"+skill.id,skill.value);
  for(const b of world.boards){
    if(board&&board!==b.id)continue;
    for(const cell of b.design.cells){
      if(cell.kind==="forge"&&b.values[cell.id])tool("board:"+b.id+":"+cell.id,b.values[cell.id]);
    }
    let rules;
    try{rules=rules22(b)}catch{continue}
    if(!rules.length||!rules.every(r=>r.actor==="app"&&r.trigger==="now"&&r.repeat===1&&r.gate==="always"&&
      ops.has(r.op)&&["previous","original"].includes(r.from)))continue;
    add("flow",[b.id,rules],name(b.design.title,"工作流")+" · 本机流程","text","text",
      "复用已保存的纯处理步骤，不触发定时、写入、网络或模型。",
      async([input],signal)=>{
        const copy={design:b.design,values:{}};
        const result=await runSteps(copy,input,true,signal,()=>{},{authorized:true,ask:requireLocal,decide:requireLocal});
        return result.text;
      },undefined,[rules.map(r=>r.op).join(" → ")]);
  }
  return rows;
}

// A module is a small graph. It never contains input defaults, output values,
// source code, an approval, a runtime handle, or the original task transcript.
// The caller type-checks graph edges against the live registry on every use.
function definition(d){
  function text(value,n=64){
    ensure(typeof value==="string"&&value.trim()&&value.length<=n&&!privateText(value)&&!/[\p{Cc}<>]/u.test(value),
      "模块名称或字段含敏感内容或过长，请改为简短通用名称。");
    return value;
  }
  const id=x=>{ensure(typeof x==="string"&&/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(x)&&!Object.hasOwn(Object.prototype,x)&&x!=="prototype");return x};
  const node=x=>({id:id(x.id),label:text(x.label)});
  const items=(v,n,fn)=>{ensure(Array.isArray(v)&&v.length<=n);return v.map(x=>fn(x))};
  ensure(d&&Number.isSafeInteger(d.version)&&d.version>=1&&d.steps?.length&&d.views?.length);
  return {title:text(d.title,80),summary:text(d.summary,400),version:d.version,...(d.repeat===true?{repeat:true}:{}),
    fields:items(d.fields,16,x=>{
      ensure(["text","textarea","number","date","checkbox","select"].includes(x.type)&&typeof x.required==="boolean");
      return {...node(x),type:x.type,required:x.required,...(x.type==="select"?{options:items(x.options,24,text)}:{})};
    }),steps:items(d.steps,12,x=>{
      ensure(typeof x.op==="string"&&/^(?:local\.[a-zA-Z0-9_.:-]{1,92}|host\.[a-zA-Z0-9]+\.[a-f0-9]{32})$/.test(x.op));
      const step={...node(x),op:x.op,from:items(x.from,16,id)};
      if(x.columns){
        const n=x.op==="local.group"?2:["local.column","local.order","local.orderDesc","local.groupCount"].includes(x.op)?1:0;
        ensure(n&&x.columns.length===n);
        step.columns=items(x.columns,n,x=>text(x,32));
      }
      return step;
    }),views:items(d.views,12,x=>{
      ensure(["text","list","metrics","chart","table"].includes(x.type));
      return {...node(x),type:x.type,from:id(x.from)};
    })};
}

function create({core,data,persistence,allowed,check,save,approve}){
  const guard=signal=>{signal.throwIfAborted();ensure(allowed());check()};
  const confirm=async(kind,notice,signal,audit=[])=>{
    guard(signal);
    // Pass the live signal only to the main-process approval callback. Still
    // release the lease if a host ignores cancellation or returns a late vote.
    let onCancel;
    const cancelled=new Promise((_,reject)=>{
      onCancel=()=>reject(signal.reason);
      signal.addEventListener("abort",onCancel,{once:true});
    });
    try{
      ensure(approve&&await Promise.race([cancelled,approve(kind,{notice,audit,signal})])===true,"本次操作已取消。");
    }finally{signal.removeEventListener("abort",onCancel)}
    guard(signal);
  };
  const library=()=>data.platformModules||[];
  function commit(items){
    const previous=data.platformModules;
    data.platformModules=items;
    try{save()}catch(error){data.platformModules=previous;throw error}
  }
  const ref=({id,design})=>({id,title:design.title,summary:design.summary});
  const stored=persistence?{
    async list(signal){guard(signal);return library().map(ref)},
    async load(id,signal){
      guard(signal);
      const item=library().find(x=>x.id===id);ensure(item);
      return definition(item.design);
    },
    async save(raw,signal,confirming){
      guard(signal);
      const design=definition(raw),before=library();
      ensure(before.length<32,"已保存 32 个工作模块，请先移除不再需要的模块。");
      const audit=JSON.stringify(design,null,2).match(/[\s\S]{1,1700}/gu);
      const resume=confirming?.();
      try{await confirm("platformSave","把刚核对的模块名称、说明、字段名、选项、列名与连接关系保存到本机加密档案。请检查是否含私人内容。不会保存本次材料、填写值或运行结果。",signal,audit);}finally{resume?.()}
      guard(signal);
      ensure(!data.platformModules||before===library());
      const item={id:randomUUID(),design};commit([item,...before]);
      return ref(item);
    },
    async forget(id,signal,confirming){
      guard(signal);
      const before=library(),item=before.find(x=>x.id===id);
      ensure(item);
      const resume=confirming?.();
      try{await confirm("platformForget","从本机移除工作模块「"+item.design.title+"」及其字段定义。",signal);}finally{resume?.()}
      guard(signal);
      ensure(before===library());commit(before.filter(x=>x!==item));return true;
    }
  }:{};
  return {...stored,
    async prompt(goal,catalog,signal,hint,confirming){
      guard(signal);
      if(privateText(goal)||goal.length>380||!goal.trim()||/[\r\n\t\\/@]|[A-Za-z0-9_-]+\.[A-Za-z]{2,}|\d{5}|(?:以下|如下|原始|原文|具体|附件|内容|数据|材料|输入|文本|文件名|日志)[\s:：]|(?:不用|不要|禁止|别用|跳过|不调用)/u.test(goal))return;
      const {world}=core.snapshot();
      // Do not forward custom names, even when the goal explicitly names them.
      const names=[...world.skills.map(x=>x.name),...world.resources.map(x=>x.name),
        ...world.boards.map(x=>x.design.title),...(data.kit?.apps||[]).map(x=>x.app.name)];
      for(const b of world.boards)for(const c of b.design.cells){
        if(c.kind==="forge"&&b.values[c.id])try{names.push(describeTool22(b.values[c.id]).name)}catch{}
      }
      const canonical=s=>s.normalize("NFKC").toLowerCase().replace(/\s+/gu,"");
      if(names.some(s=>s&&canonical(s)&&canonical(goal).includes(canonical(s))))return;
      const caps=catalog.filter(c=>c.permission==="local"&&c.available&&/^local\.[a-z0-9_.-]{1,90}$/i.test(c.id))
        .map(c=>[c.id,c.label,c.ports?.map(p=>[p.label,p.type])??(c.input==="none"?[]:[["输入",c.input]]),c.output]);
      if(!caps.length)return;
      const sequence=Number.isInteger(hint?.sequence)&&hint.sequence>=1&&hint.sequence<=3;
      const user=JSON.stringify({goal,operations:sequence?caps.map(([id,label],i)=>[id,label,String(i+1)]):caps});
      if(user.length>9000)return;
      const done=confirming?.();
      try{await confirm("platformPlan",(sequence?"如果模型尚未就绪，将只加载基座，直接采用规则方案。再次使用仍需确认。":"")+"仅本次把下方目标和内置公开能力说明交给本机基座设计模块。请确认目标中没有私人信息、工具名称、原始材料或日志。不联网，不传输入材料，不保存本次对话。\n\n"+goal,signal)}finally{done?.()}
      guard(signal);
      if(sequence)return {user,index:caps.map(c=>c[0]),
        system:hint.sequence===1?
          "你是操作分类器。只选一项最匹配的操作。只输出选项编码，禁止解释和追加其他操作。没有匹配的选项回答0。":
          "根据目标选择内置操作。operations 每项是 [操作名,含义,编号]。只输出按执行先后排列的 "+hint.sequence+" 个编号的 JSON 数组。没有匹配时输出 []。不要解释。"};
      const system="你是本机工作模块设计器。只按本次目标输出一个 JSON 对象，不执行任务。"+
        "operations 每项是 [op,名称,输入端口列表,输出类型]，严格按端口次序连接。"+
        "格式 {title,summary,fields:[{id,label,type,required:true}],steps:[{id,label,op,from:[id]}],views:[{id,label,type,from:id}]}。"+
        "所有 id 唯一，字母开头英文数字。字段类型 text/textarea/number/date/checkbox，视图 text/list/table/chart/metrics。"+
        "每步引用字段或前一步结果，每个字段和步骤必须用到，视图引用步骤。local.join 可合并两项以上；local.record 可组合多个字段。"+
        "只可使用给出的 op，不能调用其他工具、生成代码或填入用户数据。";
      return {system,user};
    },
    async inventory({board,signal}){
      guard(signal);
      return [...adapters(data,core.snapshot(),board).values()].slice(0,256).map(x=>x.cap);
    },
    async run(id,input,{board,signal,confirming}){
      guard(signal);
      const revision=core.revision();
      const current=()=>{
        guard(signal);ensure(revision===core.revision());
        const row=adapters(data,core.snapshot(),board).get(id);
        ensure(row,"工具已变更或停用，请重新设计本次模块。");
        return row;
      };
      const {cap,audit}=current();
      const values=structuredClone(input);
      ensure(Array.isArray(values)&&values.length===(cap.ports?.length??(cap.input==="none"?0:1))&&
        values.every((x,i)=>typeof x==="string"&&x.trim()&&x.length<=48000&&!x.includes("\0")&&
          (cap.ports?.[i].type!=="number"||Number.isFinite(Number(x)))));
      const size=values.reduce((n,v)=>n+v.length,0);
      const read=["read","search"].includes(cap.op);
      const resume=confirming?.();
      try{
        await confirm("platformRun",cap.label+"\n"+cap.description+"\n输入 "+size+" 字。结果将回到本次工作模块，可由后续本机步骤继续处理。"+
          (read?"\n本次查询 "+JSON.stringify(values[0].slice(0,200)):""),signal,audit);
      }finally{resume?.()}
      const result=await current().run(values,signal);
      current();ensure(typeof result==="string"&&result.trim()&&result.length<=48000&&!result.includes("\0"));
      return result;
    }
  };
}
module.exports={create};
