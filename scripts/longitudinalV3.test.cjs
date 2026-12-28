"use strict";
// Each phase runs in a new Node process. Only the simulated clock and synthetic
// capability visits vary. Compilation, IPC-free dispatch and persistence are real.
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const root=fs.realpathSync.native(os.tmpdir());
function verifyTemp(folder){
  const real=fs.realpathSync.native(folder);
  assert.equal(path.dirname(real),root);
  assert.match(path.basename(real),/^dongbean-longitudinal-[A-Za-z0-9_-]{6}$/);
  assert.equal(path.resolve(folder),real);
  assert.equal(fs.lstatSync(real).isSymbolicLink(),false);
  return real;
}
const t=(day,minute=0)=>new Date(2025,0,6+day,9,minute,0).getTime();
const daily=["study","code","lab"];
async function phase(folder,part){
  const dir=verifyTemp(folder);
  const {openEngine}=require(path.join(dir,"engine","engine.cjs"));
  const vault={directory:path.join(dir,"vault"),password:"local-synthetic-test-908"};
  let now=t(part===0?0:part===1?45:part===2?90:91);
  const eng=openEngine({clock:()=>now,vault});
  const run=(op,fields={})=>eng.dispatch({op,...fields});
  const confirm=async(op,fields)=>{
    const preview=await run(op,fields);
    assert.equal(typeof preview.token,"string",op);
    await run("confirm",{token:preview.token});
    return preview.preview;
  };
  try{
    const current=await run("status");
    if(part===0){
      assert.equal(current.learn,false);
      assert.equal((await run("visit",{app:"play"})).recorded,false);
      await confirm("settings",{learn:true,level:3});
      await assert.rejects(run("visit",{app:"https://example.org/private"}));
      await assert.rejects(run("rate",{app:"play",private:true,positive:true}));
    }
    if(part===1){
      assert.equal(current.learn,true);
      assert.equal(current.prediction.days,45);
      assert.deepEqual(current.sequence,daily);
    }
    if(part<2){
      for(let day=part*45;day<(part+1)*45;day++){
        for(const [index,app] of daily.entries()){
          now=t(day,index*8);
          await run("visit",{app});
        }
        now=t(day,22);
        assert.equal((await run("visit",{app:"play",private:true})).recorded,false);
      }
      const status=await run("status");
      assert.equal(status.prediction.days,(part+1)*45);
      assert.deepEqual(status.prediction.sequence,daily);
      assert.ok(!status.prediction.ranked.some(v=>v.id==="play"));
      for(const id of daily)assert.ok(status.recommendedShortcuts.includes(id));
      if(part===1){
        const flow=await confirm("plan",{name:"实验记录练习"});
        assert.deepEqual(flow.steps.map(s=>s.app.id),daily);
        await confirm("rate",{app:"code",positive:false});
        assert.deepEqual((await run("status")).prediction.muted,["code"]);
        await run("undo");
        assert.deepEqual((await run("status")).prediction.muted,[]);
        await run("redo");
        assert.deepEqual((await run("status")).prediction.muted,["code"]);
      }
    }else if(part===2){
      assert.equal(current.prediction.days,90);
      assert.deepEqual(current.prediction.muted,["code"]);
      assert.ok(!current.recommendedShortcuts.includes("code"));
      assert.ok(!current.sequence.includes("code"));
      assert.equal(current.plans[0].next.app.id,"study");
      await confirm("rate",{app:"code",positive:true});
      assert.equal((await run("status")).prediction.ranked[0].id,"code");
      await confirm("settings",{level:0});
      const quiet=await run("status");
      assert.equal(quiet.prediction,undefined);
      assert.deepEqual(quiet.sequence,[]);
      assert.deepEqual(quiet.recommendedShortcuts,[]);
      await confirm("settings",{learn:false,level:3});
      assert.equal((await run("visit",{app:"study"})).recorded,false);
    }else if(part===3){
      assert.equal(current.learn,false);
      await confirm("settings",{learn:true});
      assert.equal((await run("status")).prediction.days,90);
      await confirm("eraseHabits");
      await assert.rejects(run("undo"));
    }else if(part===4){
      assert.equal(current.learn,false);
      await confirm("settings",{learn:true});
      const erased=await run("status");
      assert.equal(erased.prediction?.days??0,0);
      assert.deepEqual(erased.sequence,[]);
      assert.deepEqual(erased.frequent,[]);
      assert.equal(erased.plans[0].name,"实验记录练习");
      // No explicit visit events in this second routine. Use the actual
      // resource, experiment and composition services, and request a private hint.
      for(let d=92;d<99;d++){
        now=t(d);
        await confirm("resource",{name:"合成数据",text:"1,5;2,8;3,11"});
        now=t(d,8);
        const fit=await run("bench",{input:{kind:"fit",data:"1,5;2,8;3,11",x:4}});
        assert.equal(fit.prediction.y,14);
        now=t(d,16);
        const piece=await run("compose",{text:"圆 320 200 100 #123456\n旋律 D4 F#4 A4 -"});
        assert.ok(piece.svg&&piece.midiBase64);
        now=t(d,21);
        await run("play",{moves:[1,2],action:"hint",private:true});
      }
      now=t(99);
      const automatic=await run("status");
      assert.equal(automatic.prediction.days,7);
      assert.deepEqual(automatic.prediction.sequence,["study","physics","studio"]);
      assert.ok(!automatic.prediction.ranked.some(v=>v.id==="play"));
    }
  }finally{await eng.close()}
}
if(process.argv[2]==="--longitudinal-test-phase"){
  phase(process.argv[3],Number(process.argv[4])).catch(e=>{console.error(e);process.exitCode=1});
}else{
  const {test}=require("node:test");
  const {spawnSync}=require("node:child_process");
  const {compile}=require("./compile-engine.cjs");
  test("模拟 90 天学习，五次实际进程启动验证推荐、负反馈、静默、停用与擦除",async()=>{
    const folder=verifyTemp(fs.mkdtempSync(path.join(root,"dongbean-longitudinal-")));
    try{
      fs.mkdirSync(path.join(folder,"vault"));
      await compile(path.join(folder,"engine"));
      const env={...process.env};
      delete env.NODE_TEST_CONTEXT;
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.NODE_OPTIONS;
      for(let n=0;n<5;n++){
        const r=spawnSync(process.execPath,[__filename,"--longitudinal-test-phase",folder,String(n)],{
          env,encoding:"utf8",windowsHide:true,timeout:90000
        });
        if(r.error)throw r.error;
        assert.equal(r.status,0,"阶段 "+n+"\n"+r.stderr.slice(-1800));
      }
    }finally{
      fs.rmSync(verifyTemp(folder),{recursive:true,force:true,maxRetries:6,retryDelay:100});
    }
  });
}
