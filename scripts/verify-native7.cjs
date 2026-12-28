"use strict";
// Offline verification using three new synthetic programs. No desktop, file
// grants or persistent profile are used. The compiler's temporary executable
// is run only after both builds match. No project is published.
const path=require("node:path"),assert=require("node:assert/strict");
const root=path.resolve(process.argv[2]||"release/engine");
const {describeNative,buildNative,runNative}=require(path.join(root,"nativeBuildV7.cjs"));
const {synthesize}=require(path.join(root,"synthesisV6.cjs"));
function learn(pairs){
  const tests=pairs.map(([input,expected])=>({input,expected}));
  return {v:1,version:1,name:"示范换算",stateful:false,steps:synthesize(tests).steps,tests};
}
async function main(){
  const status=describeNative();
  assert(status.available,status.reason);
  const affine=learn([["0.120","120"],["0.75","750"],["1.25","1250"]]);
  const median=learn([["1,9,3","3"],["5,4,9","5"],["6,8,1,9","7"]]);
  const timing={v:1,version:1,name:"实验耗时中位数",stateful:false,
    steps:[{kind:"js",code:"return input.split(',').map(v=>Number(v)*1000).join(',');"},...median.steps],
    tests:[{input:"0.01,0.03,0.02",expected:"20"},{input:"0.5,0.25",expected:"375"}]};
  const app={v:1,version:1,name:"本次记录",stateful:true,
    steps:[{kind:"append"},{kind:"clean"},{kind:"unique"},{kind:"sort"}],
    tests:[{input:"a",state:"b",expected:"a\nb",expectedState:"b\na"}]};
  console.log(JSON.stringify(status));
  for(const [tool,trials,inputs,expected] of [
    [affine,[{input:"1e307",expected:"输入无效"}],["0.043","0.003","1x"],["43","3","输入无效"]],
    [timing,[{input:"0.1,0.2,0.16",expected:"160"}],["0.093,0.101,0.088","0.008,0.002"],["93","5"]],
    [app,[],[{input:" 🍬 ",state:"乙\n甲\n乙"},{input:"abc"}],["乙\n甲\n🍬","abc"]]
  ]){
    const result=await buildNative(tool,undefined,{trials,inputs});
    assert.equal(result.fingerprint,status.fingerprint);
    assert.equal(result.passed,tool.tests.length+trials.length);
    assert.deepEqual(result.outputs,expected);
    assert(result.nativeSteps>=1);
    if(tool.stateful)assert.deepEqual(result.states,["乙\n甲\n乙\n 🍬 ","abc"]);
    if(tool===timing){
      assert.equal(result.guestSteps,1);
      const rerun=await runNative(tool,"0.021,0.024,0.091");
      assert.equal(rerun.text,"24");assert.equal(rerun.sha256,result.sha256);
    }
    const {passed,checks,bytes,sha256,nativeSteps,guestSteps,outputs}=result;
    console.log(JSON.stringify({tool:tool.name,passed,checks,bytes,sha256,nativeSteps,guestSteps,outputs}));
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
