"use strict";
// A self-contained offline study. Only its own generated application, test
// character-map instance, synthetic answers and temporary profile are approved.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto"),{setTimeout:wait}=require("node:timers/promises");
const {withCharacterMap}=require("./verify-windows.cjs");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const tmp=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(tmp,"dongbean-lab8-"));
const folder=n=>{const p=path.join(dir,n);fs.mkdirSync(p);return p};
const output=process.env.DONGBEAN_SAMPLE_FOLDER,desktop=process.argv.includes("--desktop");
const log=value=>console.log(JSON.stringify(value));
const save=(name,obj)=>{if(output)fs.writeFileSync(path.join(output,name),JSON.stringify(obj,null,2),{flag:"wx"})};
const hash=object=>createHash("sha256").update(JSON.stringify(object)).digest("hex");
const question="实验耗时为 {input} 秒，换算成毫秒，按记录格式回答。",prefix="实验记录为 ",suffix=" 毫秒。";
const format=ms=>({group:"记录格式",mode:"template",prefix,suffix,question:question.replace("{input}",String(ms/1000)),answer:prefix+ms+suffix});
const numeric=ms=>({group:"数值换算",mode:"number",question:"实验耗时为 "+(ms/1000)+" 秒，只回答换算后的毫秒数，不要单位。",answer:String(ms)});
const text=rows=>rows.map(([question,answer])=>({question,answer,group:"通用对照"}));
const exam=[...[34,68,214,578].map(format),...[83,172,688,1980].map(numeric),
  ...text([["只输出英文单词 coffee 的大写形式。","COFFEE"],["只回答数字。26 乘 3 的结果是多少？","78"],
    ["从“海上日出”中取最后两个汉字，只输出这两个字。","日出"],["将 21 和 37 放入 JSON 数组，不要空格，只写数组。","[21,37]"]])];
const audit=[...[56,91,344,706].map(format),...[62,196,804,1520].map(numeric),
  ...text([["将 notebook 转为大写，只输出结果。","NOTEBOOK"],["只回答一个数字，12 乘 11 等于几？","132"],
    ["请仅输出“读书笔记”中最后两个汉字。","笔记"],["将 41 和 63 按顺序写成紧凑的 JSON 数组，只写数组。","[41,63]"]])];
// This optional release gate reproduces a regression found by a fresh,
// post-training study. It is no longer evidence from unseen tasks.
const gate=[...[39,82,258,373,586,845].map(format),...[71,123,223,563,972,1430].map(numeric),
  ...text([["只写出英文单词 piano 的大写形式。","PIANO"],["只回答数字。14 乘 11 是多少？","154"],
    ["只返回地球这个词的第一个汉字。","地"],["只回答数字。99 减去 32 等于几？","67"]])];
const extra=process.argv.includes("--guard")?{auditExam:gate}:{};
// The audit set never participates in selecting, training or accepting a version.
const cohorts=[[43,87,124,217,365,429],[7,36,152,318,552,639],[13,75,164,282,472,933]];
async function main(){
  if(output)assert(path.isAbsolute(output)&&!fs.readdirSync(output).length);
  const design={exam,audit,cohorts,criterion:"preserve",rounds:3,...extra};
  log({fixedBeforeTraining:hash(design)});save("study.json",design);
  let now=Date.now();
  const config={desktop,adapterDir:folder("training"),nativeDir:folder("builds"),vault:{directory:folder("vault"),password:randomUUID()},
    programs:["table","markdown"],autoTrain:true,useLearned:true,scheduler:true,clock:()=>now,pollMs:1300};
  let h=openEngine(config);
  const run=(op,x)=>h.dispatch({op,...x});
  const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
  const approve=async(op,x)=>confirm(await run(op,x));
  const restart=()=>{h.close();h=openEngine(config)};
  try{
    await approve("settings",{learn:true,level:3});
    let lesson,learned;
    for(const [text,expected] of [["0.120","120"],["0.75","750"],["1.25","1250"]]){
      const {ref}=await approve("desktopTransfer",{source:{text}});
      lesson=await approve("showWork",{ref,id:lesson?.id,method:"local",name:"实验耗时秒转毫秒",expected});
    }
    for(let i=0;i<90;i++){
      try{learned=await run("practiceInfo",{id:lesson.id});if(learned.status==="review")break}
      catch(e){if(!e.message.includes("上一项操作"))throw e}
      await wait(400);
    }
    assert.equal(learned.rule,"affine");
    const {id}=await approve("adoptPractice",{id:lesson.id});
    const proposed=await approve("nativeBuild",{software:[id],gui:"auto",trials:[{input:"0.21",expected:"210"},{input:"0.25",expected:"250"}]});
    const release=await confirm(proposed);
    assert.equal(release.gui.fields[0].kind,"number");
    log({gui:release.gui,sha256:release.sha256});
    if(output)fs.cpSync(path.join(config.nativeDir,release.folder),path.join(output,"gui"),{recursive:true,errorOnExist:true,force:false});
    if(desktop){
      const instance=await approve("nativeOpen",{id:release.id});
      await withCharacterMap(async pid=>{
        async function bind(pid,app,actions){
          let win;
          for(let i=0;i<8&&!win;i++){[win]=await run("windowList",{pid});if(!win)await wait(320)}
          assert.equal(win?.app,app);assert.equal(win?.pid,pid);
          const grant=await approve("windowGrant",{id:win.id,actions});
          const list=(await run("windowInspect",{id:grant.id})).controls;
          return {id:grant.id,field:where=>{const c=list.find(where);assert(c,"Missing control "+where);return {window:grant.id,control:c.id}}};
        }
        const gui=await bind(instance.pid,"program.exe",["write","invoke","read"]);
        const source=await bind(pid,"charmap.exe",["write","selectText","readSelection"]);
        const field=source.field(c=>c.type==="Edit"&&c.actions.includes("selectText"));
        const dest=gui.field(c=>c.name.includes("[1000]")&&c.actions.includes("write"));
        const button=gui.field(c=>c.name==="计算"&&c.actions.includes("invoke"));
        const result=gui.field(c=>c.name.includes("[1300]")&&c.actions.includes("read"));
        const ins=await approve("windowSequence",{actions:[{...field,action:"write",text:"Trial A 0.093 s"},{...field,action:"selectText",query:"0.093"}]});
        assert.equal((await confirm(ins)).completed,2);
        const pass=await approve("desktopTransfer",{source:{...field,action:"readSelection"},to:dest});
        assert.equal(pass.preview.text,"0.093");await confirm(pass);
        await approve("windowAction",{...button,action:"invoke"});await wait(180);
        const delivery=await approve("desktopTransfer",{source:{...result,action:"read"},programs:config.programs});
        assert.equal(delivery.preview.text.trim(),"93");
        const done=await confirm(delivery);assert.equal(done.files.length,2);
        if(output)for(const f of done.files)fs.writeFileSync(path.join(output,"result."+f.format),Buffer.from(f.base64,"base64"),{flag:"wx"});
        for(const w of [source,gui])await run("windowRevoke",{id:w.id});
        await assert.rejects(run("windowAction",{...button,action:"invoke"}));
        log({crossWindow:["charmap.exe",instance.sha256,"tsv","md"],result:done.text,revoked:true});
      });
      await approve("nativeClose",{id:release.id});
      assert.equal((await run("nativeStatus")).releases[0].open,false);
    }
    if(process.argv.includes("--gui-only"))return;
    // One reviewed queue. Neither real window input nor audit answers become examples.
    for(const [holdout,values] of [[true,[18,76]],[false,cohorts.flat()]]){
      const next=await approve("softwareLessons",{id,release:release.id,question,prefix,suffix,holdout,inputs:values.map(v=>String(v/1000))});
      assert.deepEqual(next.preview.items.map(i=>i.answer),values.map(v=>prefix+v+suffix));
      assert.equal((await confirm(next)).accepted,values.length);
    }
    log({approvedSynthetic:18,anchors:2});
    await approve("learningPolicy",{enabled:true,activate:true,continuous:true,exam,criterion:"preserve",...extra,
      retryGentle:process.argv.includes("--retry"),threshold:6,hours:1,minutes:10});
    const ids=[];
    for(let n=1;n<=cohorts.length;n++){
      if(n>1)now+=3600001; // No OS time changes or accelerated training.
      restart();
      const deadline=Date.now()+670000;
      let g;
      do{
        await wait(850);
        try{g=await run("growth")}catch(e){if(e.message.includes("上一项操作"))continue;throw e}
        if(g.runs.length===n||!g.policy?.enabled)break;
      }while(Date.now()<deadline);
      assert.equal(g.runs.length,n,g.policy?.reason);
      const row=g.runs[0];
      assert(row.automatic);assert.equal(row.parent,ids.at(-1)??"");
      assert.equal((await run("versions")).selected,row.activated?row.id:row.parent);
      log({n,activated:row.activated,approved:row.approved,issue:row.issue,score:row.progress?.trend,summary:row.summary});
      save("round-"+n+".json",row);
      if(output&&row.retryOf)fs.cpSync(path.join(config.adapterDir,row.retryOf.id),path.join(output,row.retryOf.id),{recursive:true,errorOnExist:true,force:false});
      if(output)fs.cpSync(path.join(config.adapterDir,row.id),path.join(output,row.id),{recursive:true,errorOnExist:true,force:false});
      if(row.audit)log({round:n,finalGate:row.audit.trend.correct,lost:row.audit.vsParent.lost});
      for(const rejected of [row,row.retryOf].filter(v=>v?.qualified&&!v.approved)){
        await assert.rejects(approve("selectModel",{id:rejected.id}),/检查/);
        assert.equal((await run("versions")).selected,row.activated?row.id:row.parent);
        log({cannotSelectRejected:rejected.id});
      }
      if(!row.activated){assert(!g.policy.enabled);break}
      ids.push(row.id);
    }
    await approve("learningPolicy",{enabled:false});
    for(const [n,id] of ids.entries()){
      const r=await approve("progressCheck",{id,exam:audit});
      assert.equal(r.candidate.id,id);assert.equal(r.total,audit.length);
      save("audit-"+(n+1)+".json",r);
      log({audit:n+1,answers:r.trend.correct,groups:r.groups,strictGrowth:r.trend.strictGrowth});
    }
    for(let i=ids.length-1;i>=0;i--)assert.equal((await approve("rollbackTraining")).selected,ids[i-1]??"");
    assert.equal((await run("versions")).selected,"");
    log({completed:true,activated:ids.length,rolledBack:true,simulatedIntervals:Math.max((await run("growth")).runs.length-1,0)});
  }finally{h.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  assert.equal(fs.realpathSync.native(dir),dir);assert.equal(path.dirname(dir),tmp);
  assert.match(path.basename(dir),/^dongbean-lab8-[\w-]{6}$/);fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:250});
});
