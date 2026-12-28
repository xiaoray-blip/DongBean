"use strict";
// Real model, actual local scheduler, distinct synthetic examples and one
// application. The script confirms only its own fixed, disposable fixture.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict"),{randomUUID,createHash}=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const {withCharacterMap}=require("./verify-windows.cjs");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const native=process.argv.includes("--native"),desktop=process.argv.includes("--desktop");
const requireLearned=process.argv.includes("--require-learned");
const output=process.env.DONGBEAN_SAMPLE_FOLDER;
const log=x=>console.log(JSON.stringify(x));
const scope=fs.realpathSync.native(os.tmpdir());
const directory=fs.mkdtempSync(path.join(scope,"dongbean-chain-"));
async function main(){
  const dir=name=>{const d=path.join(directory,name);fs.mkdirSync(d);return d};
  const programs=["table","markdown"];
  const adapterDir=dir("training"),nativeDir=native?dir("builds"):undefined;
  let now=Date.now();
  const config={desktop,programs,adapterDir,nativeDir,clock:()=>now,vault:{directory:dir("vault"),password:randomUUID()},
    autoTrain:true,useLearned:true,scheduler:true,pollMs:1500};
  let h=openEngine(config);
  const run=(op,x)=>h.dispatch({op,...x});
  const approve=async(op,x)=>confirm(await run(op,x));
  function confirm(p){assert(p.token);return run("confirm",{token:p.token})}
  function restart(){h.close();h=openEngine(config)}
  try{
    if(output)assert(path.isAbsolute(output)&&!fs.readdirSync(output).length);
    await approve("settings",{learn:true,level:3});
    let lesson;
    for(const [text,expected] of [["0.120","120"],["0.75","750"],["1.25","1250"]]){
      const {ref}=await approve("desktopTransfer",{source:{text}});
      lesson=await approve("showWork",{ref,id:lesson?.id,method:"local",name:"实验耗时秒转毫秒",expected});
    }
    let learned;
    for(let i=0;i<90;i++){
      try{learned=(await run("practiceInfo",{id:lesson.id}));if(learned.status==="review")break}
      catch(e){if(!e.message.includes("上一项操作"))throw e}
      await wait(400);
    }
    assert.equal(learned.rule,"affine");
    const {id}=await approve("adoptPractice",{id:lesson.id});
    const {app}=await run("softwareInfo",{id});
    log({created:learned.rule,software:app.name,tests:app.tests.length});
    let release;
    if(native){
      const built=await approve("nativeBuild",{software:[id],trials:[{input:"0.013",expected:"13"},{input:"0.25",expected:"250"}]});
      assert.equal(built.kind,"nativePublish");assert.equal(built.preview.passed,5);
      const published=await confirm(built);
      release=published.id;
      log({published});
      if(output)fs.cpSync(path.join(nativeDir,published.folder),path.join(output,"native"),{recursive:true,errorOnExist:true,force:false});
    }
    const lessonSpec={id,release,question:"实验耗时为 {input} 秒，换算成毫秒，按记录格式回答。",prefix:"实验记录为 ",suffix:" 毫秒。"};
    // These fresh inputs never enter either training fold. A mismatch in
    // strict mode must fail before a correction or software pattern can help.
    async function verifyLearned(entry,report,first,extra,inputs){
      assert(entry.automatic&&entry.qualified&&entry.approved&&entry.activated);
      assert.equal(entry.probes,3);
      assert.equal((await run("versions")).selected,entry.id);
      assert.equal(report.id,entry.id);
      assert(report.approved&&report.parameters>0&&report.checks.frozen&&report.checks.anchors);
      assert(Object.values(report.checks).every(v=>v===true));
      assert.equal((await run("answerPatterns")).length,0);
      const exact=async item=>{
        assert.equal(item.via,undefined);
        assert.equal(item.matched,true,"训练后本机模型没有独立生成完整格式。");
        assert.equal(item.response.trim(),item.answer);
        assert.match((await run("runtime")).model,/ \+ LoRA$/);
      };
      await exact(first);
      // Reconcile only the fixed Chinese/numeric fixture against the recorded
      // split identifiers. Neither the labels nor these hashes go to the model.
      const held=inputs.filter(input=>{
        const question=lessonSpec.question.replace("{input}",input);
        const key=question.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{C}]/gu,"");
        const digest=createHash("sha256").update(report.id+"\0"+key).digest("hex");
        const learning=report.trainKeys.includes(digest),review=report.reviewKeys.includes(digest);
        assert.notEqual(learning,review);
        return review;
      });
      assert.equal(held.length,2);
      assert.equal(held.length,report.metrics.heldout.count);
      for(const input of [...extra,...held]){
        const item=await approve("checkAnswer",{...lessonSpec,input});
        assert.equal(item.answer,lessonSpec.prefix+Number(input)*1000+lessonSpec.suffix);
        await exact(item);
      }
      log({generation:report.generation,exact:1+extra.length,heldoutExact:held.length,epochs:report.epochs,trained:report.trained,
        heldout:report.metrics.heldout.count,firstCorrect:report.metrics.heldout.firstCorrectAfter});
    }
    const samples=["0.043","0.087","0.124","0.217","0.365","0.429"];
    for(const [holdout,inputs] of [[true,["0.018","0.076"]],[false,samples]]){
      const offered=await run("softwareLessons",{...lessonSpec,inputs,holdout});
      if(native)assert.equal(offered.kind,"nativeVerify");
      const p=native?await confirm(offered):offered;
      assert.equal(p.preview.items.length,inputs.length);
      for(const [i,s] of p.preview.items.entries()){
        assert.equal(s.answer,"实验记录为 "+Number(inputs[i])*1000+" 毫秒。");
        assert.equal(s.role,holdout?"anchor":"learn");
      }
      await confirm(p);
    }
    const permission=await approve("learningPolicy",{enabled:true,activate:true,continuous:true,hours:1,threshold:6});
    assert(permission.policy.continuous);
    restart();
    let growth;
    const end=Date.now()+670000;
    while(Date.now()<end){
      await wait(900);
      try{growth=await run("growth")}catch(e){if(e.message.includes("上一项操作"))continue;throw e}
      if(growth.runs.length||!growth.policy?.enabled)break;
    }
    const round=growth?.runs[0];
    log({round});assert(round?.automatic);
    const versions=await run("versions");
    if(round.activated){
      assert.equal(versions.selected,round.id);
      assert.equal(growth.policy.enabled,true);
      assert.equal(growth.available,0);
    }else{
      assert.equal(versions.selected,"");
      assert(!growth.policy.enabled);
    }
    const report=JSON.parse(fs.readFileSync(path.join(adapterDir,round.id,"report.json"),"utf8"));
    assert(report.parameters>0&&report.checks.frozen);
    log({parameters:report.parameters,checks:report.checks,trained:report.trained});
    if(output){
      fs.writeFileSync(path.join(output,"seconds.json"),JSON.stringify(app,null,2),{flag:"wx"});
      fs.writeFileSync(path.join(output,"evaluation.json"),JSON.stringify(report,null,2),{flag:"wx"});
      if(round.activated)fs.cpSync(path.join(adapterDir,round.id),path.join(output,round.id),{recursive:true,errorOnExist:true,force:false});
    }
    restart();
    const result=await approve("checkAnswer",{...lessonSpec,input:"0.093"});
    const runtime=await run("runtime");
    assert.equal(result.answer,"实验记录为 93 毫秒。");
    assert.equal(runtime.model.includes("LoRA"),round.activated);
    if(requireLearned)await verifyLearned(round,report,result,["0.058","0.238","0.462"],samples);
    const acceptedBefore=(await run("growth")).available;
    if(!result.matched){
      assert.equal(result.kind,"correction");
      assert.equal((await confirm(result)).accepted,1);
      assert.equal((await run("growth")).available,acceptedBefore+1);
    }
    log({question:result.question,response:result.response.slice(0,240),answer:result.answer,
      matched:result.matched,correction:!result.matched,runtime});
    const text="0.093",expected="93";
    const exercise=async pid=>{
      let source={text};
      if(pid){
        const [win]=await run("windowList",{pid});assert.equal(win.pid,pid);assert.equal(win.app,"charmap.exe");
        const grant=await approve("windowGrant",{id:win.id,actions:["readSelection","write","selectText"]});
        const control=(await run("windowInspect",{id:grant.id,type:"Edit"})).controls.find(c=>["write","readSelection","selectText"].every(x=>c.actions.includes(x)));
        assert(control);
        const field={window:grant.id,control:control.id};
        const writing=await run("windowSequence",{actions:[{...field,action:"write",text:"Trial A 0.093 s"},{...field,action:"selectText",query:text}]});
        assert.equal(writing.preview.pid,pid);
        const selection=await confirm(writing);assert.equal(selection.preview.pid,pid);
        assert.equal((await confirm(selection)).completed,2);
        source={...field,action:"readSelection"};
      }
      const req={source,programs,...(native?{native:release}:{software:[id]})};
      const first=await run("desktopTransfer",req);
      const plan=pid?await confirm(first):first;
      assert.equal(plan.preview.input,text);assert.equal(plan.preview.text,expected);
      const done=await confirm(plan);
      assert.equal(done.text,expected);
      assert.deepEqual(done.files.map(f=>f.format),["tsv","md"]);
      if(native)assert.equal(done.nativeProof.id,release);
      if(output)for(const f of done.files)fs.writeFileSync(path.join(output,"result."+f.format),Buffer.from(f.base64,"base64"),{flag:"wx"});
      if(pid){await run("windowRevoke",{id:source.window});await assert.rejects(run("desktopTransfer",req))}
      log({desktop:!!pid,native:done.nativeProof,value:done.text,files:done.files.map(f=>f.format),revoked:!!pid});
    };
    if(desktop)await withCharacterMap(exercise);else await exercise(null);
    if(round.activated&&process.argv.includes("--second")){
      const inputs=["0.007","0.036","0.152","0.318","0.552","0.639"].slice(0,result.matched?6:5);
      const p=await run("softwareLessons",{...lessonSpec,inputs});
      const next=native?await confirm(p):p;
      for(const [i,item] of next.preview.items.entries())assert.equal(item.answer,"实验记录为 "+Number(inputs[i])*1000+" 毫秒。");
      await confirm(next);
      assert.equal((await run("growth")).available,6);
      // Advance only the interval in this disposable profile, not OS time.
      now+=3600001;
      restart();
      const deadline=Date.now()+670000;
      let state;
      while(Date.now()<deadline){
        await wait(1000);
        try{state=await run("growth")}catch(e){if(e.message.includes("上一项操作"))continue;throw e}
        if(state.runs.length>1||!state.policy?.enabled)break;
      }
      assert.equal(state.runs.length,2);
      const latest=state.runs[0];
      assert.equal(latest.parent,round.id);
      assert.equal((await run("versions")).selected,latest.activated?latest.id:round.id);
      log({latest,advancedTestIntervalHours:1});
      const file=path.join(adapterDir,latest.id,"report.json");
      if(requireLearned)assert(latest.activated,"第二轮训练没有通过原有的资格审核与切换条件。");
      if(output)fs.copyFileSync(file,path.join(output,"evaluation-2.json"),fs.constants.COPYFILE_EXCL);
      if(latest.activated){
        if(output)fs.cpSync(path.dirname(file),path.join(output,latest.id),{recursive:true,errorOnExist:true,force:false});
        const probe=await approve("checkAnswer",{...lessonSpec,input:"0.156"});
        log({afterSecond:probe.response.slice(0,240),matched:probe.matched,expected:probe.answer});
        if(requireLearned){
          assert.equal(probe.answer,"实验记录为 156 毫秒。");
          await verifyLearned(latest,JSON.parse(fs.readFileSync(file,"utf8")),probe,["0.061","0.347","0.704"],inputs);
        }
        if(!probe.matched)await run("discard");
        assert.equal((await approve("rollbackTraining")).selected,round.id);
      }
    }
    if(round.activated)assert.equal((await approve("rollbackTraining")).selected,"");
    const {release:ignored,...template}=lessonSpec;
    const pattern=await approve("answerPattern",template);
    restart();
    const guided=await run("ask",{text:template.question.replace("{input}","0.156")});
    assert.equal(guided.response,"实验记录为 156 毫秒。");
    assert.equal(guided.via,"software");
    assert.equal((await run("answerPatterns"))[0].valid,true);
    await approve("forgetPattern",{id:pattern.id});
    assert.equal((await run("answerPatterns")).length,0);
    log({guided,ruleRevoked:true});
    log({completed:true,selected:(await run("versions")).selected});
  }finally{h.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  assert.equal(fs.realpathSync.native(directory),directory);assert.equal(path.dirname(directory),scope);
  assert.match(path.basename(directory),/^dongbean-chain-[\w-]{6}$/);
  fs.rmSync(directory,{recursive:true,maxRetries:5,retryDelay:180});
});
