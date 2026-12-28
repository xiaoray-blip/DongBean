"use strict";
// node scripts/verify-gui8.cjs release/engine [--desktop]
// Exercises only a self-built synthetic app. Never attaches to an existing window.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict"),{spawnSync}=require("node:child_process");
const {setTimeout:delay}=require("node:timers/promises"),{createHash}=require("node:crypto");
const engine=path.resolve(process.argv[2]||"release/engine");
const {buildNative,openGui}=require(path.join(engine,"nativeBuildV7.cjs"));
const app=require("./fixtures/seconds-v2.json");
const gui={title:"耗时分析",description:"输入以逗号分隔的耗时，换算为毫秒。",layout:"split",theme:"green",
  fields:[{label:"耗时（秒）",kind:"text"}],action:"计算",result:"毫秒"};
const input="0.093,0.101,0.088",expected="93,101,88";
function headless(program){
  const base=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(base,"dongbean-gui-"));
  const file=path.join(dir,"program.exe");
  try{
    fs.writeFileSync(file,Buffer.from(program.base64,"base64"),{flag:"wx"});
    function run(mode,wire,reply){
      assert.deepEqual(fs.readdirSync(dir),["program.exe"]);
      assert.equal(fs.realpathSync.native(file),file);
      assert.equal(createHash("sha256").update(fs.readFileSync(file)).digest("hex"),program.sha256);
      const result=spawnSync(file,[mode],{encoding:"utf8",shell:false,windowsHide:true,timeout:6000,
        cwd:dir,env:{SystemRoot:"C:\\Windows"},input:wire});
      assert.equal(result.status,0);
      assert.equal(result.stdout,reply);
    }
    const answer=JSON.stringify({text:expected,state:""});
    run("--line",input+"\r\n",expected);
    run("--json",JSON.stringify({input,state:""}),answer);
    run("--fields",JSON.stringify({fields:[input]}),answer);
  }finally{
    assert.equal(path.dirname(dir),base);assert.equal(fs.realpathSync.native(dir),dir);
    assert.match(path.basename(dir),/^dongbean-gui-[\w-]{6}$/);
    fs.unlinkSync(file);fs.rmdirSync(dir);
  }
}
async function desktop(program,previousKey){
  const windows=require(path.join(engine,"windowsV5.cjs")).createWindows();
  const owner=new AbortController();
  const session=await openGui(app,owner.signal,{gui,expectedSha256:program.sha256,reference:false});
  try{
    assert.equal(session.sha256,program.sha256);
    let rows=[];
    for(let i=0;i<8&&!rows.length;i++){
      await delay(400);
      rows=await windows.list({pid:session.pid});
    }
    assert.equal(rows.length,1);
    const [target]=rows;
    assert.equal(target.pid,session.pid);assert.equal(target.app,"program.exe");assert.equal(target.title,gui.title);
    const id=target.id;
    await assert.rejects(windows.inspect(id),/授权/);
    const {programKey}=await windows.grant(id,["read","write","invoke"]);
    assert.match(programKey,/^[a-f0-9]{64}$/);
    if(previousKey)assert.equal(programKey,previousKey);
    async function action(match,verb,params={}){
      const {controls}=await windows.inspect(id);
      const hits=controls.filter(c=>match(c)&&c.actions.includes(verb));
      assert.equal(hits.length,1,"缺少唯一且可操作的控件 "+verb);
      const plan=await windows.prepare({window:id,control:hits[0].id,action:verb,...params});
      return plan.run();
    }
    await action(c=>c.name.includes("[1000]"),"write",{text:input});
    await action(c=>c.name===gui.action,"invoke");
    await delay(250);
    const output=await action(c=>c.name.includes("[1300]")&&!c.actions.includes("write"),"read");
    assert.equal(output.text,expected);
    windows.revoke(id);
    await assert.rejects(windows.inspect(id),/授权/);
    return programKey;
  }finally{
    windows.close();
    if(previousKey)owner.abort();else session.close();
    await session.closed;
  }
}
(async()=>{
  assert(process.argv.length<=4&&(!process.argv[3]||process.argv[3]==="--desktop"));
  const program=await buildNative(app,undefined,{gui,inputs:[input]});
  assert.deepEqual(program.outputs,[expected]);
  headless(program);
  if(process.argv[3])await desktop(program,await desktop(program));
  console.log(JSON.stringify({sha256:program.sha256,checks:program.checks,headless:true,
    desktop:!!process.argv[3],windows:process.argv[3]?2:0,input,output:expected}));
})().catch(error=>{console.error(error);process.exitCode=1});
