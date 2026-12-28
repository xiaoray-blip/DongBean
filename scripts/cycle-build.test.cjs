"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {buildSync}=require("esbuild");
const bundle=buildSync({
  stdin:{resolveDir:require("node:path").resolve(__dirname,"../src/lib"),
    contents:'export {createServiceAgent} from "./serviceAgent";export * from "./service/cycle/research/workflow";'},
  external:["*?worker&inline"],platform:"node",bundle:true,format:"cjs",write:false
});
const mod={exports:{}};
new Function("module","require",bundle.outputFiles[0].text)(mod,require);
const {createServiceAgent,admitRecipe,buildMissing,spacingGap,matchesBuild}=mod.exports;
const admit=()=>admitRecipe("continuity",["trim","unique"]);
const two="冰  美式\n冰 美式\n苏打水",three=" 冰  美式\n冰 美式\n苏打水 ";
const expected="冰 美式\n苏打水";

test("按缺口构建最短方案，版本、许可身份、回放与会话隔离",()=>{
  const signal=new AbortController().signal,root=admit();
  for(const [text,ops] of [[two,["compact","unique"]],[three,["trim","compact","unique"]]]){
    const gap=spacingGap(text);
    const build=buildMissing(root,gap,signal);
    assert.deepEqual(build.program,ops);
    assert.equal(build.revision,2);
    assert.equal(build.scope.source,"local.split");
    assert.ok(build.before<build.checks&&build.checks===5);
    assert.ok(Object.isFrozen(build)&&Object.isFrozen(build.program));
    assert.equal(buildMissing(root,gap,signal),build);
    assert.notEqual(buildMissing(admit(),gap,signal),build);
    assert.equal(buildMissing(structuredClone(root),gap,signal),undefined);
    assert.equal(buildMissing(root,gap,AbortSignal.abort()),undefined);
    assert.equal(buildMissing(admitRecipe("exact",["trim","compact"]),gap,signal),undefined);
    assert.equal(matchesBuild(root,build,text,expected),true);
    assert.equal(matchesBuild(root,build,text,"苏打水\n冰 美式"),false);
    assert.equal(matchesBuild(root,structuredClone(build),text,expected),false);
    assert.equal(matchesBuild(admit(),build,text,expected),false);
    assert.equal(matchesBuild(root,build,text===two?three:two,expected),false);
  }
  assert.equal(buildMissing(root,"host.run",signal),undefined);
  // Distinct gaps and original holdouts cannot grant each other's identities.
  assert.equal(matchesBuild(root,buildMissing(root,"spacing",signal),"甲\n甲","甲"),false);
});

test("单步足够、已有首选可用、疑似表格、超出边界时不构建",()=>{
  for(const text of ["甲\n甲","冰  美式\n苏打水"," 甲 \n甲\n冰  美式\n冰 美式","甲\t乙\n冰 美式",
    "a".repeat(8193)+two,"甲\n".repeat(4096)+two])assert.equal(spacingGap(text),undefined);
});

async function scene(t,text){
  const taskId=randomUUID(),agent=createServiceAgent(),events=[];
  t.after(()=>agent.reset());
  const sample={accepted:4,dismissed:0,failed:0,days:4};
  const profile={persistent:true,paused:false,level:4,research:true,researchSample:sample,actions:{flow:sample}};
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,
    read:async()=>({}),feedback:async req=>{
      events.push(req);
      return {enabled:true,items:[],platform:structuredClone(profile)};
    }};
  const send=(event,args={})=>agent.handle({taskId,action:"platform",event,...args},host);
  const {design}=await send("design",{goal:"按行拆分"});
  const run=(d=design,value=text)=>send("run",{version:d.version,inputs:{[d.fields[0].id]:value}});
  const initial=await run();
  let result;
  for(let i=0;i<25;i++){
    await delay(100);
    result=await run();
    if(result.suggestion?.label.includes("合并连续空格")&&result.suggestion.label.includes("组合整理"))break;
  }
  assert.match(result.suggestion?.label??"",/组合整理.*合并连续空格/);
  assert.deepEqual(result.outputs,initial.outputs);
  const accept=()=>send("next",{version:design.version,suggestionId:result.suggestion.id});
  return {accept,send,run,design,events,profile};
}

for(const [text,actions] of [[two,["compact","unique"]],[three,["trim","compact","unique"]]]){
  test(actions.length+" 个动作经采纳后才能改变新视图，保留原目标并可撤销",async t=>{
    const f=await scene(t,text);
    const {design}=await f.accept();
    assert.deepEqual(design.steps.map(x=>x.op),["split",...actions].map(op=>"local."+op));
    const result=await f.run(design);
    assert.equal(result.outputs[design.steps[0].id],text);
    assert.equal(result.outputs[design.steps.at(-1).id],expected);
    assert.equal(result.cycle.evaluation.goalVersion,f.design.version);
    const back=await f.send("undo",{version:design.version});
    assert.deepEqual(back.design.steps,f.design.steps);
    assert.equal(f.events.filter(x=>x.event==="undo").length,actions.length);
    assert.doesNotMatch(JSON.stringify(f.events),/冰|美式|苏打水/);
  });
}

test("撤权阻止采纳，换材料后不沿用旧组合",async t=>{
  const f=await scene(t,three);
  f.profile.research=false;
  await assert.rejects(f.accept());
  f.profile.research=true;
  const next=await f.run(f.design,"甲\n甲");
  assert.doesNotMatch(next.suggestion?.label??"",/组合整理/);
  await assert.rejects(f.accept());
});
