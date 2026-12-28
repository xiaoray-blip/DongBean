"use strict";
// No model substitutions. Only approves the exact synthetic exercise below.
const assert=require("node:assert/strict"),path=require("node:path"),os=require("node:os"),fs=require("node:fs");
const {randomUUID}=require("node:crypto");
const {withCharacterMap}=require("./verify-windows.cjs");
const app=require("./fixtures/seconds-v2.json");
const root=path.resolve(process.argv[2]||"release/engine");
const {openEngine}=require(path.join(root,"engine.cjs"));
const desktop=process.argv.includes("--desktop"),destination=process.env.DONGBEAN_SAMPLE_FOLDER;
const tests=["2,,3","xy","-3","1e308","0.02,"].map(input=>({input,expected:"输入无效"}));
tests.push({input:"0, 0.005",expected:"0,5"});
const goal="输入一个或多个用英文逗号分隔的非负秒数。请 trim 每一项，如果为空字符串，或者 Number 结果为负数，或者乘以1000后不是有限数字，立即返回整个字符串“输入无效”。否则依次把每一项秒数乘以1000转成毫秒，并用英文逗号连接，返回不带单位的数字字符串。允许0和小数。";
// These do not enter either the prompt or the acceptance set.
const blind=[["7,0.042,0","7000,42,0"],["1,2,b","输入无效"],["1, ,3","输入无效"],["0.5,-0.1","输入无效"],["3e306","输入无效"],["0.333, 0.025","333,25"],
  ["  \t","输入无效"],[",2","输入无效"],["1.25,2.3ms","输入无效"],["0.5,1e307","输入无效"],["0.011,0,2.5e-2","11,0,25"],[" 0.25 , 0.125 ","250,125"]];
async function main(){
  if(destination)assert(path.isAbsolute(destination)&&!fs.readdirSync(destination).length,"需要新建的空目录。");
  const tmp=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(tmp,"dongbean-iteration-"));
  const out=path.join(dir,"out");fs.mkdirSync(out);
  const programs=desktop?["sheet","document","slides","chart","table","markdown"]:["table","markdown"];
  const opts={vault:{directory:dir,password:randomUUID()},desktop,programs:[...programs,...(desktop?["archive"]:[])],
    handoff:{directory:out,write:true,inputs:[]}};
  let h=openEngine(opts);
  const run=(op,x={})=>h.dispatch({op,...x});
  const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
  const approve=async(op,x)=>confirm(await run(op,x));
  const save=(name,json)=>{if(destination)fs.writeFileSync(path.join(destination,name),JSON.stringify(json,null,2),{flag:"wx"})};
  const restart=()=>{h.close();h=openEngine(opts)};
  try{
    const {id}=await approve("importSoftware",{app});
    const start=await run("softwareFeedback",{id,text:goal,tests});
    assert(!start.preview.baseline.pass);assert.equal(start.preview.baseline.total,6);
    const change=await confirm(start);
    restart();
    let tick=await run("tick");
    if(tick.status==="queued")tick=await run("tick");
    const runtime=await run("runtime");
    console.log(runtime,tick.status,tick.trace);
    assert.equal(tick.status,"ready");assert.equal(tick.passed,11);
    assert.equal(tick.regressions,5);
    assert.equal((await run("softwareInfo",{id})).app.version,2);
    const verified=[];
    for(const [text,expected] of blind){
      const trial=await run("trialChange",{id:change.draft,text});
      assert.equal(trial.text,expected);
      verified.push({input:text,expected,actual:trial.text});
    }
    const verify=await run("acceptChange",{id:change.draft});
    assert.equal(verify.preview.proof.passed,11);
    assert.equal(verify.preview.extraProof.passed,tick.checks);
    assert.equal((await confirm(verify)).version,3);
    restart();
    const updated=(await run("softwareInfo",{id})).app;
    assert.deepEqual(updated.tests,[...app.tests,...tests]);
    const {installed}=await run("repairReport",{id});
    assert.equal(installed.length,1);assert.equal(installed[0].version,3);
    console.log("PASS regression / acceptance / additional probes / blind",5,6,tick.checks,verified.length);
    const probes=[];
    if(desktop)for(const action of ["chart","archive"]){
      const result=await approve("probeProgram",{action});assert(result.passed);probes.push(result);
    }
    const text="0.093,0.101,0.088",expected="93,101,88";
    let products=[];
    async function runFlow(pid){
      let source={text};
      if(pid){
        const [win]=await run("windowList",{pid});assert.equal(win.app,"charmap.exe");assert.equal(win.pid,pid);
        const grant=await approve("windowGrant",{id:win.id,actions:["write","readPage"]});
        const field=(await run("windowInspect",{id:grant.id})).controls.find(c=>c.type==="Edit"&&c.actions.includes("write")&&c.actions.includes("readPage"));
        assert(field);
        const target={window:grant.id,control:field.id};
        const writing=await run("windowAction",{...target,action:"write",text});
        assert.equal(writing.preview.pid,pid);assert.equal(writing.preview.text,text);await confirm(writing);
        source={...target,action:"readPage",page:0};
      }
      const job=await run("desktopTransfer",{source,software:[id],title:"实验耗时（毫秒）",programs,archive:desktop,keep:true,write:true,formats:["json"]});
      if(pid){assert.equal(job.preview.pid,pid);assert.equal(job.preview.page,0)}
      const review=pid?await confirm(job):job;
      assert.equal(review.preview.input,text);assert.equal(review.preview.text,expected);
      if(pid)assert.equal(review.preview.from.more,false);
      const done=await confirm(review);
      assert.equal((await run("read",{resource:done.resource})).text,expected);
      products=done.receipt.files.map(f=>f.name);
      assert.equal(products.length,programs.length+1+Number(desktop));
      const from=path.join(out,done.receipt.folder);
      assert(fs.readFileSync(path.join(from,"report.tsv"),"utf8").includes("93\t101\t88"));
      if(pid){await run("windowRevoke",{id:source.window});await assert.rejects(run("desktopTransfer",{source}))}
      console.log("PASS",pid?"readPage":"text",expected,products);
      if(destination)for(const name of products)fs.copyFileSync(path.join(from,name),path.join(destination,name),fs.constants.COPYFILE_EXCL);
    }
    if(desktop)await withCharacterMap(runFlow);else await runFlow();
    // Infer a second tool without passing any example to the model.
    let lesson;
    for(const [observed,expected] of [["1,9,3","3"],["5,4,9","5"],["6,8,1,9","7"]]){
      const {ref}=await approve("desktopTransfer",{source:{text:observed}});
      lesson=await approve("showWork",{name:"耗时中位数",ref,id:lesson?.id,expected,method:"local"});
    }
    const learned=await run("tick");
    assert.equal(learned.rule,"median");
    const second=await approve("adoptPractice",{id:lesson.id});
    const median=(await run("softwareInfo",{id:second.id})).app;
    const joint=await approve("desktopTransfer",{source:{text},software:[id,second.id],programs:["table"]});
    assert.equal(joint.text,"93");
    console.log("PASS locally inferred median combined with v3",joint.text);
    const paper=await approve("desktopTransfer",{source:{text},software:[id],programs:["table"]});
    const recipe=await approve("saveDeskRecipe",{ticket:paper.ticket,name:"实验计时"});
    restart();
    const r=await approve("runDeskRecipe",{id:recipe.id,source:{text:"0.3,0.7"}});
    assert.equal(r.text,"300,700");
    assert.equal((await approve("rollbackSoftware",{id})).version,2);
    await assert.rejects(run("runDeskRecipe",{id:recipe.id,source:{text:"0.7"}}),/已更新或停用/);
    console.log("PASS restarted recipe",r.text,"rollback, stale recipe denied");
    save("实验耗时-v2.json",app);save("实验耗时-v3.json",updated);
    save("耗时中位数.json",median);
    save("验收记录.json",{runtime,repair:installed[0],blind:verified,products,probes,median:joint.text,replay:r.text,rollback:2,staleRecipeBlocked:true});
  }finally{
    h.close();assert.equal(fs.realpathSync.native(dir),dir);assert.equal(path.dirname(dir),tmp);
    assert.match(path.basename(dir),/^dongbean-iteration-[\w-]{6}$/);
    fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:150});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
