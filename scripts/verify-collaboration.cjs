"use strict";
// System integration check. Only synthetic inputs and an isolated child window.
// The fixed assertions below stand in for the user's review of THIS fixture only.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {randomUUID}=require("node:crypto");
const {withCharacterMap}=require("./verify-windows.cjs");
const root=path.resolve(process.argv[2]||"release/engine");
const {openEngine}=require(path.join(root,"engine.cjs"));
const office=process.argv.includes("--office");
const media=process.argv.includes("--media");
const onlyModel=process.argv.includes("--model-only");
const temp=fs.realpathSync.native(os.tmpdir());
async function run(){
  const folder=fs.mkdtempSync(path.join(temp,"dongbean-userflow-"));
  const out=path.join(folder,"documents");
  fs.mkdirSync(out);
  const programs=[...(office?["sheet","document","slides"]:[]),...(media?["chart","movie"]:[])];
  const destination=process.env.DONGBEAN_SAMPLE_FOLDER;
  const vault={directory:folder,password:randomUUID()};
  const opts={vault,desktop:!onlyModel,programs:[...programs,...(programs.length?["archive"]:[])],
    handoff:{directory:out,inputs:[],write:true}};
  let h=openEngine(opts);
  const run=(op,args)=>h.dispatch({op,...args});
  const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
  const accept=async(op,args)=>confirm(await run(op,args));
  async function exercise(pid){
    let field;
    async function bind(){
      const [win]=await run("windowList",{pid});
      assert.equal(win.app,"charmap.exe");assert.equal(win.pid,pid);
      const {id}=await accept("windowGrant",{id:win.id,actions:["read","write"]});
      const {controls}=await run("windowInspect",{id});
      const edit=controls.find(c=>c.type==="Edit"&&c.actions.includes("write"));
      assert(edit);field={window:id,control:edit.id};
    }
    async function write(text){
      const p=await run("windowAction",{...field,action:"write",text});
      assert.equal(p.preview.pid,pid);assert.equal(p.preview.text,text);await confirm(p);
    }
    if(pid)await bind();
    let lesson;
    for(const [text,expected] of [["0.125","125"],["0.75","750"],["1.5","1500"]]){
      if(pid)await write(text);
      const observed=pid?await accept("windowAction",{...field,action:"read"}):await accept("desktopTransfer",{source:{text}});
      assert.equal(observed.text,text);
      lesson=await accept("showWork",{id:lesson?.id,ref:observed.ref,name:"实验耗时秒转毫秒",hint:"输入为秒数。转换成毫秒，输出纯数字字符串，不要单位和说明。",expected});
    }
    assert.equal(lesson.status,"queued");
    // Close and restart with the private vault. No window grant should survive.
    h.close();h=openEngine(opts);
    if(pid)await assert.rejects(run("windowInspect",{id:field.window}));
    const made=await run("tick");assert.equal(made.origin,"model");assert.equal(made.passed,3);
    const trial=await run("tryPractice",{id:made.draft,text:"0.039"});
    assert.equal(trial.text,"39");
    assert.equal((await run("software")).apps.length,0);
    const p=await run("adoptPractice",{id:made.draft});
    assert(p.preview.localOnly&&p.preview.proof.pass);
    const {id}=await confirm(p);
    console.log("PASS",await run("runtime"),"three demonstrations + private restart + independent input",trial.text);
    const feedback={id,text:"输入字符串中有一个或多个英文逗号分隔的数字，代表以秒为单位的耗时。把每个数字分别乘以1000转换为毫秒，再用英文逗号拼接为字符串返回。只输出结果，无单位，无空格。单个数字也要支持。",
      tests:[{input:"0.015,0.020",expected:"15,20"},{input:"1,2,3",expected:"1000,2000,3000"}]};
    const proposed=await run("softwareFeedback",feedback);
    assert.equal(proposed.preview.baseline.pass,false);
    const change=await confirm(proposed);
    const improved=await run("tick");
    assert.equal(improved.status,"ready");
    const text="0.093,0.101,0.088",expected="93,101,88";
    const test=await run("trialChange",{id:change.draft,text});
    assert.equal(test.text,expected);
    assert.equal((await run("softwareInfo",{id})).app.version,1);
    const upgrade=await run("acceptChange",{id:change.draft});
    assert.equal(upgrade.preview.proof.passed,5);await confirm(upgrade);
    const current=await run("softwareInfo",{id});
    assert.equal(current.app.version,2);assert(current.localOnly);
    console.log("PASS old and new cases",upgrade.preview.proof,"unseen sample",test.text);
    if(destination){
      assert(path.isAbsolute(destination)&&fs.readdirSync(destination).length===0,"请使用新建的空输出目录。");
      for(const app of [p.preview.app,current.app])fs.writeFileSync(path.join(destination,"实验耗时-v"+app.version+".json"),JSON.stringify(app,null,2),{flag:"wx"});
    }
    if(pid){
      await bind();
      const proposed=await run("assistWindow",{window:field.window,goal:"把我提供的文本写入可编辑的输入框。选择 write 操作。",text});
      assert(proposed.preview.model);assert.equal(proposed.preview.action,"write");
      assert.equal(proposed.preview.pid,pid);assert.equal(proposed.preview.control,field.control);
      await confirm(proposed);
      console.log("PASS natural language control choice",proposed.preview.app,proposed.preview.type,proposed.preview.action);
    }
    const source=pid?field:{text};
    const route=await run("assistTransfer",{goal:"使用秒转毫秒工具处理实验耗时。只需要换算结果。",choices:[id],source});
    assert.deepEqual(route.preview.tools,[[current.app.name,2]]);
    const selection=await confirm(route);
    const converted=pid?await confirm(selection):selection;
    assert.equal(converted.preview.text,expected);
    await run("discard");
    console.log("PASS model-selected workflow",route.preview.tools);
    const request={source,software:[id],title:"实验耗时（毫秒）",programs,keep:true,write:true,archive:!!programs.length,formats:["json"]};
    const job=await run("desktopTransfer",request);
    const review=pid?await confirm(job):job;
    assert.equal(review.preview.input,text);assert.equal(review.preview.text,expected);
    const done=await confirm(review);
    assert.equal((await run("read",{resource:done.resource})).text,expected);
    const fileNames=done.receipt.files.map(v=>v.name);
    assert.equal(fileNames.length,programs.length+1+Number(!!programs.length));
    if(destination)for(const name of fileNames){
      fs.copyFileSync(path.join(out,done.receipt.folder,name),path.join(destination,name),fs.constants.COPYFILE_EXCL);
    }
    console.log("PASS",pid?"Windows control":"text","→ installed v2 → resource +",fileNames);
    if(media){
      const audioHost=openEngine({programs:["audio","waveform","chart"]});
      try{
        const job={op:"desktopTransfer",source:{text:"392,440,523.25,659.25"},programs:["audio","waveform"]};
        await assert.rejects(audioHost.dispatch({...job,programs:["audio","chart","waveform"]}),/重复/);
        const preview=await audioHost.dispatch(job);
        const {files}=await audioHost.dispatch({op:"confirm",token:preview.token});
        assert.deepEqual(files.map(f=>f.format),["wav","png"]);
        for(const f of files){
          const bytes=Buffer.from(f.base64,"base64");
          assert.equal(bytes.readUInt32BE(0),f.format==="wav"?0x52494646:0x89504e47);
          if(destination)fs.writeFileSync(path.join(destination,"合成音."+f.format),bytes,{flag:"wx"});
        }
        console.log("PASS tones → WAV → waveform, duplicate output blocked");
      }finally{audioHost.close()}
    }
    if(pid){
      const reply=await run("desktopTransfer",{source:{resource:done.resource},to:field});
      assert.equal(reply.preview.to.pid,pid);assert.equal(reply.preview.to.text,expected);
      await confirm(reply);
      const receipt=await accept("windowAction",{...field,action:"read"});
      assert.equal(receipt.text,expected);
      await run("windowRevoke",{id:field.window});
      await assert.rejects(write("unexpected"));
      console.log("PASS result returned to same window, readback",receipt.text,"then revoked");
    }
    assert.equal((await accept("rollbackSoftware",{id})).version,1);
    assert.equal((await accept("useSoftware",{id,text:"0.043"})).text,"43");
    console.log("PASS rollback");
  }
  try{if(onlyModel)await exercise(null);else await withCharacterMap(exercise)}
  finally{
    h.close();
    assert.equal(fs.realpathSync.native(folder),folder);assert.equal(path.dirname(folder),temp);
    assert.match(path.basename(folder),/^dongbean-userflow-[\w-]{6}$/);
    fs.rmSync(folder,{recursive:true,maxRetries:5,retryDelay:150});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
