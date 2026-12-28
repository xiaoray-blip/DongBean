"use strict";
// Starting with a new requirement, no existing tool, mocked model or command
// input. Only the exact synthetic approvals below are performed by this test.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const root=path.resolve(process.argv[2]||"release/engine");
const {openEngine}=require(path.join(root,"engine.cjs"));
const temp=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(temp,"dongbean-newapp-"));
const h=openEngine({nativeDir:dir,programs:["table","markdown"]});
const run=(op,args)=>h.dispatch({op,...args});
const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
const approve=async(op,args)=>confirm(await run(op,args));
const pairs=rows=>rows.map(([input,expected])=>({input,expected}));
const log=value=>console.log(JSON.stringify(value));
async function verify(){
  const output=process.env.DONGBEAN_SAMPLE_FOLDER;
  if(output)assert(path.isAbsolute(output)&&!fs.readdirSync(output).length);
  const request={name:"实验加速比",text:"输入为两个英文逗号分隔的正数，依次是原始耗时和改进耗时。用第一个数除以第二个数，得到加速比。仅输出保留两位小数的字符串，不要单位或说明。请调用 toFixed(2)。",
    tests:pairs([["12,4","3.00"],["5,2","2.50"],["1,4","0.25"],["2,3","0.67"]])};
  async function publish(spec,trials){
    const panel=process.argv.includes("--gui");
    const proposal=await run("inventNative",{...spec,trials,...(panel&&!spec.previous?{gui:"auto"}:{})});
    assert.equal(proposal.kind,"nativeBuild");
    const {steps,attempts,verification}=proposal.preview.creation;
    assert(steps.some(s=>s.kind==="js"));
    log({runtime:await run("runtime"),attempts,trace:verification.history});
    const build=await confirm(proposal);
    assert.equal(build.kind,"nativePublish");
    const before=await run("nativeStatus");
    assert.equal(before.releases.length,spec.previous?1:0);
    const released=await confirm(build);
    if(panel){
      assert.equal(released.gui.fields.length,2);
      assert.deepEqual(released.gui.fields.map(f=>f.label),["原始耗时","改进耗时"]);
      assert(build.preview.checks.includes("win32-gui"));
    }
    if(output)fs.cpSync(path.join(dir,released.folder),path.join(output,"v"+released.revision),{recursive:true,errorOnExist:true,force:false});
    log({version:released.revision,passed:released.passed,sha256:released.sha256,bytes:released.bytes});
    return released;
  }
  const trial=pairs([["11,4","2.75"]]);
  const first=await publish(request,trial);
  const id=first.parts[0].id;
  assert.equal(first.passed,5);
  const sample=text=>({source:{text},native:first.id});
  const before=await approve("desktopTransfer",sample("15,6"));assert.equal(before.text,"2.50");
  const recipe=await approve("saveDeskRecipe",{ticket:before.ticket,name:request.name});
  const invalid=["3,0","0,1","-1,2","2","1,2,3","4,?","  ,5","4, -5","1e308,1e-7"];
  const tests=invalid.map(input=>({input,expected:"输入无效"}));
  tests.push({input:" 3.5 , 2 ",expected:"1.75"});
  const change={previous:first.id,tests,text:"保留加速比的计算与两位小数格式。英文逗号分隔后必须恰好两个字段，去两端空白。每个字段必须是非空、有限且严格大于零的数字。第一个数除以第二个数得到的比值也必须有限。如果上述任一条件不满足，整个函数立即返回字符串“输入无效”。否则返回比值.toFixed(2)。"};
  const blind=pairs([["4.8,1.5","3.20"],["8,0.125","64.00"],["5, ,9","输入无效"],["0.01,-0.0003","输入无效"],["3e307,0.002","输入无效"]]);
  const second=await publish(change,[...trial,...blind]);
  assert.equal(second.passed,20);
  assert.equal(second.parts[0].id,id);assert.equal(second.parts[0].version,2);
  await assert.rejects(run("runDeskRecipe",{id:recipe.id,source:{text:"3,1"}}),/更新/);
  const finished=await approve("desktopTransfer",{source:{text:"13.5,5"},native:second.id,programs:["table","markdown"]});
  assert.equal(finished.text,"2.70");assert.equal(finished.nativeProof.sha256,second.sha256);
  assert.equal((await approve("rollbackSoftware",{id})).version,1);
  await assert.rejects(run("desktopTransfer",{native:second.id,source:{text:"13.5,5"}}));
  const old=await approve("runDeskRecipe",{id:recipe.id,source:{text:"5,4"}});
  assert.equal(old.text,"1.25");
  log({newValue:finished.text,rolledBack:old.text,oldRecipeRestored:true});
}
verify().catch(async e=>{
  console.error(e.message);
  try{log(await run("repairReport"))}catch{}
  process.exitCode=1;
}).finally(()=>{
  h.close();assert.equal(fs.realpathSync.native(dir),dir);assert.equal(path.dirname(dir),temp);
  assert.match(path.basename(dir),/^dongbean-newapp-[\w-]{6}$/);fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:160});
});
