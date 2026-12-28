"use strict";
// The host chooses the output root. The engine never spawns an existing
// delivery, loads a path from a request or treats generated source as host code.
const fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto");
const {digest}=require("./handoffV3.cjs");
const {directory}=require("./vaultV3.cjs");
const {softwareV4:software}=require("./core.cjs");
const keys={
  nativeStatus:[],nativeBuild:["software","name","tests","trials","previous","gui"],
  inventNative:["name","text","tests","trials","previous","stateful","gui"],
  nativeOpen:["id"],nativeClose:["id"],
  nativeForget:["id"],softwareLessons:["id","inputs","question","prefix","suffix","holdout","release"],
  checkAnswer:["id","input","question","prefix","suffix","release"],
  answerPattern:["id","question","prefix","suffix"],answerPatterns:[],forgetPattern:["id"]
};
const must=(ok,why="无效的工程请求。")=>{if(!ok)throw Error(why)};
const hash=v=>digest(JSON.stringify(v));
const safe=(s,n)=>typeof s==="string"&&s.length<=n&&s.isWellFormed()&&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\p{Cf}]|密码|口令|密钥|验证码|私钥|助记词|secret|api[._ -]?key|token\s*[:=]|bearer\s+|password|sk-[a-z0-9_-]{10,}|<\||\|>/iu.test(s);
const identity=dir=>{
  const full=directory(dir),s=fs.statSync(full,{bigint:true});
  return hash([full,String(s.dev),String(s.ino),String(s.birthtimeNs)]);
};
function separate(options){
  const dirs=[options.nativeDir,options.adapterDir,options.handoff?.directory,options.sync?.directory,options.vault?.directory].filter(Boolean);
  const inside=(a,b)=>{
    const rel=path.relative(a,b);
    return !rel||!path.isAbsolute(rel)&&!rel.startsWith(".."+path.sep)&&rel!=="..";
  };
  for(const d of [options.nativeDir].filter(Boolean)){
    must(dirs.filter(other=>inside(d,other)||inside(other,d)).length===1,"训练、程序、资料、同步和档案请使用相互独立的目录。");
  }
  if(options.adapterDir&&options.autoTrain)for(const d of [options.handoff?.directory,options.sync?.directory].filter(Boolean))
    must(!inside(d,options.adapterDir)&&!inside(options.adapterDir,d),"训练目录需与资料、同步目录分开。");
}
function saveProject(base,fingerprint,id,files){
  const check=()=>must(identity(base)===fingerprint,"输出位置已变化，已取消。");
  check();
  const temp=fs.mkdtempSync(path.join(base,".dongbean-compile-"));
  const expected=identity(temp);
  const protect=()=>{check();must(identity(temp)===expected,"暂存目录已变化。")};
  const name="DongBean-"+id,final=path.join(base,name);
  const manifest=[];
  try{
    for(const [file,content] of files){
      protect();
      const target=path.join(temp,file);
      fs.writeFileSync(target,content,{flag:"wx",flush:true});
      const info=fs.lstatSync(target);
      must(info.isFile()&&info.nlink===1&&info.size===Buffer.byteLength(content),"交付文件异常。");
      manifest.push({name:file,sha256:digest(content),size:info.size});
    }
    protect();
    must(!fs.existsSync(final)&&fs.readdirSync(temp).length===manifest.length,"交付目录已存在或发生变化。");
    for(const f of manifest){
      const file=path.join(temp,f.name),s=fs.lstatSync(file);
      must(s.isFile()&&s.nlink===1&&s.size===f.size&&digest(fs.readFileSync(file))===f.sha256,"交付文件已变化。");
    }
    protect();fs.renameSync(temp,final);
    return {folder:name,files:manifest};
  }catch(e){
    // Never follow unknown entries during best-effort cleanup.
    try{
      for(const f of manifest){
        protect();
        const item=path.join(temp,f.name),s=fs.lstatSync(item);
        if(s.isFile()&&s.nlink===1&&s.size===f.size&&digest(fs.readFileSync(item))===f.sha256)fs.unlinkSync(item);
      }
      protect();fs.rmdirSync(temp);
    }catch{}
    throw e;
  }
}
// Infer form structure from the accepted examples. Never use sample content as
// a title, default value, executable instruction or a stock list of choices.
function design(app,goal=""){
  const valid=app.tests.filter(x=>!/^输入无效|^error\b|^invalid\b/i.test(x.expected));
  const rows=valid.length?valid:app.tests;
  const sep=[",",";","\t","|","\n"].find(s=>{
    const width=rows[0].input.split(s).length;
    return width>1&&width<=8&&rows.every(t=>t.input.split(s).length===width);
  });
  const columns=rows.map(t=>sep?t.input.split(sep):[t.input]);
  const n=columns[0].length;
  const labels=goal.match(/(?:依次是|依次为|字段为|分别为)([^。；，\n]{2,128})/)?.[1].split(/[、和与]/).map(x=>x.trim());
  const named=labels?.length===n&&new Set(labels).size===n&&labels.every(x=>/^[\p{L}\p{N} ()（）]{1,18}$/u.test(x));
  const fields=columns[0].map((_,i)=>{
    const numeric=columns.every(values=>/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?$/i.test(values[i].trim())&&Number.isFinite(Number(values[i])));
    return {kind:numeric?"number":columns.some(values=>values[i].includes("\n"))||n===1?"multiline":"text",
      label:named?labels[i]:n===1?"输入":"输入 "+(i+1),required:!columns.some(values=>!values[i].trim())};
  });
  const numbers=fields.every(field=>field.kind==="number");
  return {title:app.name,fields,layout:n>1?"columns":numbers?"stack":"split",theme:numbers?"blue":"green",
    action:numbers?"计算":"处理",result:"结果",separator:sep||",",description:"本机处理 · "+n+" 项输入"};
}
function projects({options,kit,stage,stageExamples,ask,assess,find,record,guard,now,examples,prepareNative}){
  const running=new Map();
  function stop(){for(const task of running.values())task.close();running.clear()}
  separate(options);
  const target=options.nativeDir&&directory(options.nativeDir);
  const root=target&&identity(target);
  kit.releases??=[];
  kit.answers??=[];
  function access(){
    must(target,"未授予独立程序构建目录。");
    guard();must(identity(target)===root,"目录发生变化，请重新授权。");
    return require("./nativeBuildV7.cjs");
  }
  function compiler(){
    const details=access().describeNative();
    must(details.available&&details.fingerprint,details.reason||"未找到已核验的本机编译环境。");
    return details;
  }
  function lookup(id){
    const row=kit.releases.find(r=>r.id===id);
    must(row,"没有这个版本。");return row;
  }
  function current(parts,get=find){
    return parts.map(p=>{
      const row=get(p.id);
      must(row.enabled&&hash(row.app)===p.hash,"引用的软件已更新或停用，请重建后再使用。");
      return row.app;
    });
  }
  function info(r){
    let matches=false;
    try{current(r.parts);matches=true}catch{}
    return {id:r.id,name:r.name,revision:r.revision,previous:r.previous,parts:r.parts,at:r.at,passed:r.passed,
      folder:r.folder,sha256:r.sha256,bytes:r.bytes,nativeSteps:r.nativeSteps,guestSteps:r.guestSteps,
      ...(r.gui?{gui:r.gui,guiPassed:r.guiPassed,open:running.has(r.id)}:{}),matchingSoftware:matches,matchingDirectory:!!target&&r.target===root};
  }
  function make(parts,name,tests,get=find){
    const apps=current(parts,get),stateful=apps.some(a=>a.stateful);
    must(!stateful||apps.length===1,"私有状态只允许单独构建。");
    const app=software.validate({v:1,name,stateful,version:apps.length===1?apps[0].version:1,steps:apps.flatMap(a=>a.steps),
      tests:apps.length===1?apps[0].tests:tests});
    return app;
  }
  async function invent(req,signal){
    compiler();
    if(req.tests===undefined&&req.previous===undefined){
      must(safe(req.text,1000)&&req.text.trim()&&!req.stateful&&(!req.name||safe(req.name,56)),
        "请提供简短的普通工具需求。带状态的程序需另给验收题。");
      const system='为独立的本地小工具拟定三个不同的简短合成验收例。仅返回 JSON {"name":"简短软件名","tests":[{"input":"输入","expected":"预期文本"}]}。所有输入和预期输出都是字符串，不含个人信息，不要代码、网址或真实文件。';
      let spec;
      for(let retry=0;retry<2&&!spec;retry++){
        const raw=await ask(system,req.text+(retry?"\n请重新拟定，使用双引号和字符串，输入互不相同。":""),true,signal);
        signal.throwIfAborted();guard();
        let r;
        try{r=JSON.parse(raw.trim().replace(/^(?:\x60){3}(?:json)?|(?:\x60){3}$/gi,"").trim())}catch{continue}
        const name=req.name??r?.name;
        if(!safe(name,56)||!name.trim()||!Array.isArray(r?.tests)||r.tests.length<2||r.tests.length>5||
          !r.tests.every(t=>safe(t?.input,512)&&safe(t?.expected,512))||
          new Set(r.tests.map(t=>t.input)).size!==r.tests.length)continue;
        spec={...req,name,gui:req.gui??"auto",tests:r.tests.map(({input,expected})=>({input,expected}))};
      }
      must(spec,"未能拟定可靠的样例，请补充期望的输入输出。");
      const preview={name:spec.name,text:req.text,tests:spec.tests,notice:"模型拟定了这些验收题，请独立核对预期输出。确认后生成软件和窗口方案，编译与交付均需另行批准。"};
      return stage("nativeBrief",preview,async approved=>{
        await consent("nativeBrief",preview,approved);
        return invent(spec,approved);
      });
    }
    const prior=req.previous===undefined?null:lookup(req.previous);
    let old=null;
    if(prior){
      must(prior.target===root&&prior.parts.length===1,"只直接改进当前目录内的单项工程。");
      current(prior.parts);
      old=find(prior.parts[0].id);
    }
    const name=req.name??old?.app.name;
    must(safe(name,56)&&safe(req.text,1200)&&req.text.trim()&&Array.isArray(req.tests)&&req.tests.length>=(old?1:2),
      "请提供名称、需求和至少两条独立验收，改进旧程序时请提供新反例。");
    const spec={name,text:req.text,tests:req.tests,...(req.stateful===undefined?{}:{stateful:req.stateful})};
    const {app,attempts,verification}=await software.create(spec,old?.app,ask,signal,{attempts:4,textRecovery:true,monitor:()=>{}});
    signal.throwIfAborted();guard();
    if(prior)current(prior.parts);
    const pending=prepareNative(app,old);
    pending.review={attempts,verification,steps:app.steps,localOnly:true,prior:old?.app.version};
    return build({software:[pending.row.id],previous:req.previous,name,trials:req.trials,
      gui:req.gui==="auto"?design(app,req.text):req.gui},pending);
  }
  function build(req,pending){
    const get=id=>pending?.row.id===id?pending.row:find(id);
    const host=compiler(),previous=req.previous===undefined?null:lookup(req.previous);
    const ids=req.software??previous?.parts.map(p=>p.id);
    must(Array.isArray(ids)&&ids.length>=1&&ids.length<=6&&new Set(ids).size===ids.length,"每个工程可选择一至六个不同的工具。");
    if(previous)must(previous.target===root&&hash(ids)===hash(previous.parts.map(p=>p.id)),"更新必须沿用原工程的组件和本机目录。");
    const parts=Array.from(ids,id=>{
      const row=get(id);
      must(row.enabled,"组件未启用。");
      return {id,name:row.app.name,version:row.app.version,hash:hash(row.app)};
    });
    const name=req.name??previous?.name??parts[0].name;
    must(safe(name,56)&&name.trim()&&!/[\r\n\t]/.test(name),"需要简短的本机软件名称。");
    must(kit.releases.length<32,"请先清理旧工程记录。");
    if(parts.length===1)must(req.tests===undefined,"单项工具自动保留全部验收题。附加用例请使用 trials。");
    const tests=req.tests??previous?.tests;
    if(parts.length>1)must(Array.isArray(tests)&&tests.length>=2,"组合工程需要至少两条独立的端到端验收用例。");
    const app=make(parts,name,tests,get);
    const requested=req.gui===undefined?previous?.gui:req.gui;
    const gui=requested===undefined?undefined:access().validateGui(requested==="auto"?design(app):requested);
    must(!gui?.auto||!app.stateful,"带状态的工具必须手动运行。");
    const trials=req.trials??previous?.trials??[];
    must(Array.isArray(trials)&&trials.length<=16,"最多十六条额外验证。");
    const extra=trials.length?software.validate({...app,tests:trials}).tests:[];
    for(const t of [...app.tests,...extra])must(Object.values(t).every(v=>safe(v,1024)),"请使用已脱敏的短样例。");
    must(!extra.some(t=>app.tests.some(a=>t.input===a.input&&t.state===a.state)),"额外验证不能与原用例重复。");
    if(previous){
      const suite=[...app.tests,...extra];
      must([...previous.tests,...previous.trials].every(t=>suite.some(v=>hash(v)===hash(t))),"不能移除或篡改旧版验收。");
    }
    const revision=(previous?.revision??0)+1,id=randomUUID();
    const plan={id,name,parts,revision,...(gui?{gui}:{}),compiler:host.compiler,fingerprint:host.fingerprint,
      architecture:host.architecture,tests:app.tests,trials:extra,stateful:app.stateful,
      notice:"只编译受信模板和已验收的组件。先在临时目录进行原生复验。不会携带私有状态，不自动安装或注册启动项。"};
    function check(signal){
      signal.throwIfAborted();guard();
      pending?.check();
      must(hash(make(parts,name,tests,get))===hash(app)&&compiler().fingerprint===host.fingerprint,"构建环境或组件发生变化。");
    }
    if(pending){
      plan.creation=pending.review;
      plan.notice+=" 只有批准最终交付后，才在本机软件库中启用新版本。";
    }
    return stage("nativeBuild",plan,async signal=>{
      check(signal);await consent("nativeBuild",plan,signal);check(signal);
      for(const part of current(parts,get))must((await software.check(part,signal)).pass,"组件复验未通过。");
      for(const suite of [app.tests,extra])if(suite.length)must((await software.check({...app,tests:suite},signal)).pass,"组合或额外验收未通过。");
      check(signal);
      const built=await access().buildNative(app,signal,{trials:extra,...(gui?{gui}:{})});
      if(gui){
        must(built.gui&&hash(built.gui)===hash(gui)&&built.checks.includes("win32-gui")&&
          built.checks.includes("native-fields")&&built.guiPassed>0,"图形窗口定义或表单验收不一致。");
        plan.guiPassed=built.guiPassed;
      }
      check(signal);
      const binary=Buffer.from(built.base64,"base64");
      must(binary.length===built.bytes&&binary.length<32*1024*1024&&binary.readUInt16LE(0)===0x5a4d&&
        digest(binary)===built.sha256&&built.fingerprint===host.fingerprint&&built.passed===app.tests.length+extra.length&&
        built.source&&built.license,"产物、编译器标识或验收结果不一致。");
      const {passed,bytes,sha256,nativeSteps,guestSteps,checks}=built;
      const preview={...plan,passed,bytes,sha256,nativeSteps,guestSteps,checks,folder:"DongBean-"+id,
        notice:"将新建独立 EXE、C 源码、含验收样例的工程文件和许可说明。文件未签名，不会覆盖以前版本。"+
          (pending?" 同时启用本机私有软件版本，旧工作流须重新核对。":"")};
      const metadata={v:1,...plan,passed,bytes,sha256,nativeSteps,guestSteps,checks,app};
      return stage("nativePublish",preview,async finish=>{
        check(finish);await consent("nativePublish",preview,finish);check(finish);
        const receipt=saveProject(target,root,id,[["program.exe",binary],["main.c",built.source],
          ["project.json",JSON.stringify(metadata,null,2)],["LICENSE.txt",built.license]]);
        const release={id,revision,name,parts,target:root,fingerprint:host.fingerprint,previous:previous?.id,
          tests:app.tests,trials:extra,at:now(),folder:receipt.folder,passed,sha256,bytes,nativeSteps,guestSteps,
          ...(gui?{gui,guiPassed:built.guiPassed}:{}),reference:checks.includes("reference-rebuild")};
        pending?.commit();
        kit.releases.unshift(release);record("native-published",id);
        return {...info(release),files:receipt.files};
      });
    });
  }
  async function consent(kind,preview,signal){
    if(options.approveDesktop)must(await options.approveDesktop(kind,structuredClone(preview))===true,"本机操作已取消。");
    signal.throwIfAborted();guard();
  }
  function resolve(id){
    const row=lookup(id);
    function verify(){
      must(row.target===root&&compiler().fingerprint===row.fingerprint&&kit.releases.includes(row),"工程目录、授权或编译器已变化。");
      const app=make(row.parts,row.name,row.tests);
      must(!app.stateful,"工作流仅使用无状态程序。");
      return app;
    }
    const app=verify();
    return {info:info(row),
      async preview(text,signal){verify();return (await software.run(app,text,"",signal)).text},
      async execute(text,expected,signal){
        verify();
        // Rebuild in private storage even when a delivered EXE was edited.
        const result=await access().buildNative(app,signal,{trials:row.trials,inputs:[text],expectedSha256:row.sha256,reference:!!row.reference,gui:row.gui});
        signal.throwIfAborted();verify();
        must(result.fingerprint===row.fingerprint&&result.sha256===row.sha256&&result.passed===row.passed&&result.outputs.length===1&&
          expected===result.outputs[0],"原生运行与已批准预览不一致，未交付。");
        return {text:result.outputs[0],passed:result.passed,sha256:result.sha256};
      }};
  }
  async function lessons(req,signal){
    must(typeof stageExamples==="function"&&options.adapterDir,"没有授权的训练目录。");
    const row=find(req.id),base=hash(row.app);
    must(row.enabled&&!row.app.stateful,"只接受已启用的纯计算工具。");
    const checking=req.op==="checkAnswer";
    const {question,prefix="",suffix="",holdout=false}=req;
    const inputs=checking?[req.input]:req.inputs;
    must(Array.isArray(inputs)&&inputs.length>=(holdout?2:1)&&inputs.length<=24&&new Set(inputs).size===inputs.length&&
      typeof holdout==="boolean"&&safe(question,200)&&question.split("{input}").length===2&&safe(prefix,80)&&safe(suffix,80),
      "请指定包含一个 {input} 的问题模板和互不重复的合成输入。");
    const release=req.release===undefined?null:lookup(req.release);
    if(release){
      must(release.parts.length===1&&release.parts[0].id===row.id&&release.parts[0].hash===base,
        "原生工程与教学工具不匹配。");
      resolve(release.id);
    }
    const samples=[],expected=[];
    const excluded=new Set(row.app.tests.map(t=>t.input.trim()));
    for(const item of kit.releases){
      if(item.parts.length!==1||item.parts[0].id!==row.id)continue;
      for(const t of [...item.tests,...item.trials])excluded.add(t.input.trim());
    }
    for(const input of inputs){
      must(safe(input,240)&&input.trim()&&!excluded.has(input.trim()),"教学材料必须与软件验收题分开。");
      const result=await software.run(row.app,input,"",signal);
      const replay=await software.run(row.app,input,"",signal);
      must(result.text===replay.text&&safe(result.text,260)&&result.text.trim()&&!/(?:NaN|Infinity|输入无效)/.test(result.text),
        "出现不稳定、异常或不适合作为训练材料的输出。");
      samples.push({question:question.replace("{input}",()=>input),answer:prefix+result.text+suffix});
      expected.push(result.text);
    }
    must(new Set(samples.map(x=>x.answer.trim())).size===samples.length,"训练与留出样例需要不同回答。");
    signal.throwIfAborted();guard();
    must(hash(find(req.id).app)===base,"软件已改变。");
    async function crossCheck(approved){
      if(!release)return;
      resolve(release.id);
      const result=await access().buildNative(row.app,approved,{trials:release.trials,inputs,expectedSha256:release.sha256,reference:!!release.reference,gui:release.gui});
      approved.throwIfAborted();resolve(release.id);
      must(result.sha256===release.sha256&&result.fingerprint===release.fingerprint&&
        result.passed===release.passed&&hash(result.outputs)===hash(expected),"原生和隔离结果不一致，不加入训练池。");
    }
    if(checking){
      // Missing local assessment must never default to a configured provider.
      must(typeof assess==="function","本机模型未就绪，不能核验。");
      const [{question,answer}]=samples;
      const preview={software:row.app.name,version:row.app.version,question,answer,native:release&&info(release),
        notice:"向本机模型提出这个新问题。工具独立计算参考答案，若模型不一致，仅提出纠正，核对通过后才用于学习。"};
      return stage("checkAnswer",preview,async approved=>{
        await consent("checkAnswer",preview,approved);
        await crossCheck(approved);
        const response=await assess("按要求简短作答，若要求特定格式，请严格遵守。",question,true,approved);
        approved.throwIfAborted();guard();
        must(hash(find(req.id).app)===base,"核对期间软件已变化。");
        const outcome={question,response,answer,matched:response.trim()===answer};
        record(outcome.matched?"answer-verified":"answer-different",row.id);
        if(outcome.matched)return outcome;
        const next=stageExamples(samples,false,{software:row.app.name,version:row.app.version,
          notice:"模型回答与工具结果不完全一致。核对正确值或取消。只有工具算出的参考答案会加入训练池。"});
        return {...next,...outcome};
      });
    }
    const submit=()=>stageExamples(samples,holdout,{software:row.app.name,version:row.app.version,
      notice:"仅使用另行提供的合成输入和独立复算的回答。请逐条核对。确认后加入本地"+(holdout?"独立回归题。":"训练候选池。")+
      (release?"关联已验收工程 "+release.name+" r"+release.revision+"。":"")+" 不会读取实际窗口或文件内容。"});
    if(!release)return submit();
    const preview={native:info(release),text:JSON.stringify(inputs),notice:"使用本次合成输入交叉验证独立程序和工具结果。样例入库仍需单独核对。"};
    return stage("nativeVerify",preview,async approved=>{
      await consent("nativeVerify",preview,approved);
      await crossCheck(approved);
      record("native-verified",release.id);
      return submit();
    });
  }
  // Constrained tool-backed responses for a specific family of questions.
  // Only a pure, approved local tool may provide the answer. Never a command.
  function extract(pattern,question){
    if(!safe(question,512)||!question.startsWith(pattern.left)||!question.endsWith(pattern.right))return;
    const value=question.slice(pattern.left.length,question.length-pattern.right.length);
    if(safe(value,240)&&value.trim())return value;
  }
  function patternSource(pattern){
    const row=kit.apps.find(a=>a.id===pattern.software);
    if(!row?.enabled||row.app.stateful||hash(row.app)!==pattern.hash)return;
    const live=new Set(examples().filter(x=>x.role==="learn"&&x.generated).map(x=>x.id));
    if(pattern.evidence.filter(id=>live.has(id)).length<2)return;
    return row.app;
  }
  async function computed(app,input,shape,signal){
    const result=await software.run(app,input,"",signal);
    signal.throwIfAborted();guard();
    if(!safe(result.text,260)||!result.text.trim()||/NaN|Infinity|输入无效/.test(result.text))return;
    return shape.prefix+result.text+shape.suffix;
  }
  async function answer(text,signal){
    const matches=kit.answers.filter(p=>extract(p,text)&&patternSource(p));
    if(matches.length!==1)return;
    const [pattern]=matches,app=patternSource(pattern);
    const response=await computed(app,extract(pattern,text),pattern,signal);
    if(!response)return;
    return {response,via:"software",used:[pattern.software],version:app.version};
  }
  async function pattern(req,signal){
    const row=find(req.id),{question,prefix="",suffix=""}=req;
    must(row.enabled&&!row.app.stateful&&safe(question,200)&&safe(prefix,80)&&safe(suffix,80)&&
      question.split("{input}").length===2&&kit.answers.length<24,"请核对问题格式、工具与规则数量。");
    const [left,right]=question.split("{input}");
    must((left+right).trim().length>=4&&!kit.answers.some(p=>p.left===left&&p.right===right&&patternSource(p)),
      "需要有明确含义且不重复的问题格式。");
    const rule={id:randomUUID(),software:row.id,hash:hash(row.app),version:row.app.version,left,right,prefix,suffix,evidence:[]};
    for(const item of examples()){
      if(item.role!=="learn"||!item.generated)continue;
      const input=extract(rule,item.question);
      if(!input)continue;
      must(await computed(row.app,input,rule,signal)===item.answer,"已有工具示例与指定格式冲突。");
      if(rule.evidence.length<12)rule.evidence.push(item.id);
    }
    must(patternSource(rule),"须先核对至少两条与工具结果一致的教学示例。");
    const preview={software:row.app.name,version:row.app.version,question,answer:prefix+"{工具结果}"+suffix,
      notice:"仅在开启学习、非隐私、无上下文且整句唯一匹配时，用此版本的隔离工具计算答案。不操作其他软件，不采集新问题。"};
    return stage("answerPattern",preview,async approved=>{
      await consent("answerPattern",preview,approved);must(patternSource(rule));
      kit.answers.push(rule);record("pattern-enabled",rule.id);
      return {id:rule.id,samples:rule.evidence.length};
    });
  }
  async function invoke(req,signal){
    must(!req.private&&Object.keys(req).every(k=>["op","private","request",...keys[req.op]].includes(k)),"不接受额外路径、权限或参数。");
    if(req.op==="nativeStatus")return {compiler:target?access().describeNative():{available:false},releases:kit.releases.map(info)};
    if(req.op==="answerPattern")return pattern(req,signal);
    if(req.op==="answerPatterns")return kit.answers.map(({id,software,left,right,version,...p})=>({
      id,software,version,question:left+"{input}"+right,valid:!!patternSource({software,...p})}));
    if(req.op==="forgetPattern"){
      const rule=kit.answers.find(p=>p.id===req.id);must(rule,"没有这个回答规则。");
      return stage(req.op,{id:req.id,software:rule.software},async approved=>{
        approved.throwIfAborted();guard();kit.answers=kit.answers.filter(p=>p!==rule);record("pattern-forgot",rule.id);return {removed:true};
      });
    }
    if(req.op==="softwareLessons"||req.op==="checkAnswer")return lessons(req,signal);
    if(req.op==="inventNative")return invent(req,signal);
    if(req.op==="nativeBuild")return build(req);
    const row=lookup(req.id);
    if(req.op==="nativeOpen"||req.op==="nativeClose"){
      must(options.desktop===true&&row.gui,"需要桌面权限及已批准的图形程序。");
      const close=req.op==="nativeClose",task=running.get(row.id);
      const validate=()=>{
        guard();must(lookup(row.id)===row&&row.target===root&&compiler().fingerprint===row.fingerprint,"交付目录或环境已改变。");
        must(!running.has(row.id)&&running.size<4,"程序已打开或窗口已达到上限。");
        return make(row.parts,row.name,row.tests);
      };
      if(close)must(task,"当前会话未打开该窗口。");else validate();
      const preview={native:info(row),...(close?{pid:task.pid}:{}),notice:close?"将关闭此窗口，未保存的内容会丢失。":"将私有重建并校验程序，再打开独立窗口。操作窗口需另行授权。会话结束自动关闭。"};
      return stage(req.op,preview,async approved=>{
        await consent(req.op,preview,approved);
        if(close){
          must(running.get(row.id)===task);task.close();await task.closed;return {closed:true};
        }
        const instance=await access().openGui(validate(),approved,{expectedSha256:row.sha256,gui:row.gui,trials:row.trials,reference:!!row.reference});
        try{
          approved.throwIfAborted();validate();must(instance.sha256===row.sha256);
          running.set(row.id,instance);
          const done=()=>{if(running.get(row.id)===instance)running.delete(row.id)};
          instance.closed.then(done,done);record("native-open",row.id);
          return {id:row.id,pid:instance.pid,sha256:instance.sha256};
        }catch(e){instance.close();throw e}
      });
    }
    must(!running.has(row.id),"请先关闭此窗口。");
    return stage(req.op,{...info(row),notice:"移除本机记录。不会删除已交付的程序。"},async approved=>{
      approved.throwIfAborted();guard();kit.releases=kit.releases.filter(r=>r!==row);record("native-forgot",row.id);return {removed:true};
    });
  }
  const isOpenGui=(pid,key)=>[...running.values()].some(p=>p.pid===pid&&p.sha256===key);
  return {invoke,resolve,answer,stop,isOpenGui,handles:op=>Object.hasOwn(keys,op)};
}
module.exports={projects};
