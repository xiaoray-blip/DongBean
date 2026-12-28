"use strict";
// Real private model, human-readable requirement, independent oracle,
// two new processes, no edits to a pre-existing file, window or application.
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto"),{setTimeout:wait}=require("node:timers/promises");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const tmp=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(tmp,"dongbean-author8-"));
const folder=n=>{const p=path.join(dir,n);fs.mkdirSync(p);return p};
const output=process.env.DONGBEAN_SAMPLE_FOLDER,desktop=process.argv.includes("--desktop");
const log=event=>console.log(JSON.stringify(event));
async function main(){
  if(output)assert(path.isAbsolute(output)&&!fs.readdirSync(output).length);
  const config={nativeDir:folder("projects"),desktop,vault:{directory:folder("vault"),password:randomUUID()}};
  let h=openEngine(config);
  const run=(op,x)=>h.dispatch({op,...x});
  const confirm=p=>{assert(p.token);return run("confirm",{token:p.token})};
  const approve=async(op,x)=>confirm(await run(op,x));
  try{
    let release;
    if(process.argv.includes("--fixture")){
      const {id}=await approve("importSoftware",{app:{v:1,version:1,name:"文献编号整理",stateful:false,steps:[{kind:"trim"},{kind:"upper"}],tests:[
        {input:"  pr-34 ",expected:"PR-34"},{input:"ri-56",expected:"RI-56"}]}});
      release=await confirm(await approve("nativeBuild",{software:[id],gui:"auto"}));
    }else{
      const task="整理英文文献编号。去掉输入字符串首尾的所有空白，把英文字母转为大写，其余内容保持原样。只输出整理好的编号，不要附加说明。";
      const independent=[["  qcb-171  ","QCB-171"],[" r2.v9 ","R2.V9"],[" zb 421 ","ZB 421"]];
      const trials=independent.map(([input,expected])=>({input,expected}));
      let brief=await run("inventNative",{text:task,trials});
      // The independent verifier supplies only the category of the mistake,
      // never the test string, reference answer, or an implementation.
      if(!brief.preview.tests.every(t=>t.expected===t.input.trim().toUpperCase())){
        await run("discard");log({rejected:"model-proposed examples changed internal characters"});
        brief=await run("inventNative",{text:task+"注意，只删除最两端空白。编号中间的空格、标点及其位置必须完整保留。",trials});
      }
      assert.equal(brief.kind,"nativeBrief");
      for(const t of brief.preview.tests)assert.equal(t.expected,t.input.trim().toUpperCase());
      log({task,brief:brief.preview.name,tests:brief.preview.tests.length});
      const build=await confirm(brief);
      assert.equal(build.kind,"nativeBuild");
      const published=await confirm(build);
      assert.equal(published.kind,"nativePublish");
      release=await confirm(published);
      assert.equal(release.passed,brief.preview.tests.length+independent.length);
      log({passes:release.passed,steps:build.preview.creation.steps.map(s=>s.kind),sha256:release.sha256,gui:release.gui});
    }
    if(output)fs.cpSync(path.join(config.nativeDir,release.folder),path.join(output,"project"),{recursive:true,errorOnExist:true,force:false});
    if(!desktop)return;
    const instances=new Set();
    async function launch(){
      const p=await approve("nativeOpen",{id:release.id});
      assert.equal(p.sha256,release.sha256);assert(!instances.has(p.pid));instances.add(p.pid);
      let win;
      for(let i=0;i<8&&!win;i++){[win]=await run("windowList",{pid:p.pid});if(!win)await wait(250)}
      assert.equal(win?.app,"program.exe");assert.equal(win?.pid,p.pid);
      const grant=await approve("windowGrant",{id:win.id,actions:["read","write","invoke"]});
      assert(!grant.programKey);
      const items=(await run("windowInspect",{id:grant.id})).controls;
      const pick=(action,f)=>{
        const c=items.find(i=>i.actions.includes(action)&&f(i));assert(c,action);
        return {window:grant.id,control:c.id,action};
      };
      return {id:grant.id,steps:[pick("write",c=>c.name.includes("[1000]")),pick("invoke",c=>c.name===release.gui.action),pick("read",c=>c.name.includes("[1300]"))]};
    }
    async function close(w){
      await run("windowRevoke",{id:w.id});await approve("nativeClose",{id:release.id});
    }
    const a=await launch();
    const route=await approve("saveWindowRoute",{name:"整理新编号",actions:a.steps});
    assert.equal(route.steps.length,3);
    async function replay(win,text){
      let p=await run("runWindowRoute",{id:route.id,windows:[win.id],values:[text]});
      for(const s of win.steps){assert.equal(p.preview.action,s.action);p=await confirm(p)}
      assert.equal(p.completed,3);
      assert.equal(p.result.text.trim(),text.trim().toUpperCase());
      return p.result.text;
    }
    const first=await replay(a," db-752 ");
    await close(a);
    h.close();h=openEngine(config);
    assert.equal((await run("windowRoutes"))[0].id,route.id);
    await assert.rejects(run("runWindowRoute",{id:route.id,windows:[a.id],values:["x"]}));
    const b=await launch(),next=await replay(b," nn 768 ");
    await close(b);
    await approve("removeWindowRoute",{id:route.id});
    assert.equal((await run("windowRoutes")).length,0);
    log({first,next,instances:instances.size,oldPermissionRejected:true,removed:true});
  }finally{h.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  assert.equal(fs.realpathSync.native(dir),dir);assert.equal(path.dirname(dir),tmp);
  assert.match(path.basename(dir),/^dongbean-author8-[\w-]{6}$/);fs.rmSync(dir,{recursive:true,maxRetries:5,retryDelay:250});
});
