"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const root=resolve(__dirname,"../src/lib/service");
const source=buildSync({stdin:{resolveDir:root,contents:[
  'export {TaskCycle} from "./cycle/decision";',
  'export {ResearchProgram,claimStudy} from "./cycle/lab/program";',
  'export {qualifyData} from "./cycle/research/filter";',
  'export {inspectList,inspect} from "./cycle/lab/algorithms";',
  'export {propose,replay} from "./cycle/lab/trials";',
  'export {runListTool} from "./listTool";'
].join("\n")},platform:"node",bundle:true,format:"cjs",write:false,external:["*?worker&inline"]});
const mod={exports:{}};
new Function("module","require",source.outputFiles[0].text)(mod,require);
const {TaskCycle,ResearchProgram,claimStudy,qualifyData,inspectList,inspect,propose,replay,runListTool}=mod.exports;
const example=" w   11\nw 11\nw 3",ready=()=>false;
const sample=days=>({accepted:days,dismissed:0,failed:0,days});
function fixture(){
  const jobs=new Map(),scheduler={cancel:key=>jobs.delete(key),load:()=>0,
    defer(key,priority,run){assert.equal(priority,4);jobs.set(key,run);return true}};
  const drain=(prefix="lab:")=>{
    for(let i=0;i<22;i++){
      const key=[...jobs.keys()].find(k=>k.startsWith(prefix));
      if(!key)return;
      const run=jobs.get(key);jobs.delete(key);run(new AbortController().signal);
    }
    assert.fail("调度没有结束");
  };
  const cycle=new TaskCycle(randomUUID(),scheduler);
  const context={sample:sample(4),version:3,goalVersion:2,origin:"load",execution:"verified",
    expectedViews:1,deliveredViews:1,elapsedMs:12,firstMs:160,finishMs:850,available:18,load:0};
  const study=(changes={})=>{
    const c={...context,...changes};
    cycle.lab.start("continuity",false,()=>true,c);drain();
    const report=cycle.lab.status();
    const offer=cycle.beginRun(c.version,c.goalVersion);
    assert.ok(offer);
    const profile={persistent:true,research:true,paused:false,level:4,researchSample:c.sample,actions:{flow:c.sample}};
    cycle.learn(profile,ready,offer);
    return {report,live:cycle.runtime()};
  };
  return {cycle,context,study,scheduler,drain};
}
const tool=live=>live.tool(example,()=>true,ready);
function isolated({report,live},area){
  assert.equal(report.findings.filter(x=>x.engine===area&&x.verdict==="isolated").length,1);
  assert.ok(!report.verified.includes(area));
  assert.equal(report.revisions[area],undefined);
  assert.equal(live.inventory().revisions[area],undefined);
  assert.ok(live.inventory().revisions.RE8>0);
  assert.doesNotMatch(JSON.stringify(report),/compact|policy|\.split|w 11|w 3|versionKey|nodes|grid/);
}
test("Q7 同一工具实测失配后连续两轮不能换号重发，不重复计票，撤权使旧调用失效",()=>{
  const f=fixture(),first=f.study();
  const check=tool(first.live);
  assert.deepEqual(check.steps,["trim","compact","unique","sort"]);
  assert.equal(check.matches("wrong"),false);
  assert.equal(tool(first.live),undefined);
  const second=f.study();isolated(second,"RE3");
  assert.equal(second.report.priority[0],"RE9");
  assert.equal(second.report.factors.filter(x=>x==="live-failure").length,1);
  assert.equal(tool(second.live),undefined);
  const third=f.study();isolated(third,"RE3");
  assert.ok(!third.report.factors.includes("live-failure"));
  assert.ok(!third.report.factors.includes("verification-gap"));
  f.cycle.stopResearch();
  assert.equal(third.live.inventory(),undefined);
  assert.equal(check.matches("w 3\nw 11"),false);
  assert.equal(tool(f.study().live).matches("w 3\nw 11"),true);
});
test("Q7 隔离不跨任务、目标版、方案版、证据窗口，旧检测不能污染新的有效版本",()=>{
  for(const change of [{version:4},{goalVersion:3},{sample:sample(5)}]){
    const f=fixture(),first=f.study();
    const check=tool(first.live);
    assert.equal(check.matches("wrong"),false);
    const next=f.study(change);
    assert.equal(check.matches("wrong"),false);
    assert.ok(!next.report.factors.includes("live-failure"));
    assert.equal(tool(next.live).matches("w 3\nw 11"),true);
    assert.equal(tool(fixture().study().live).matches("w 3\nw 11"),true);
  }
});
test("Q7 前台退出的工作流和排序不能经后台重新组合，其他有效方法照常使用",()=>{
  for(const area of ["RE4","RE7"]){
    const f=fixture(),{live}=f.study();
    assert.ok(f.cycle.workflow());
    assert.equal(f.cycle.report().researchVersion,1);
    live.withdraw(area);
    f.drain("research:");
    const expected=area==="RE7"?{version:0,checks:5}:{version:1,checks:0};
    const observe=()=>({version:f.cycle.report().researchVersion,checks:f.cycle.report().workflowChecks});
    assert.deepEqual(observe(),expected);
    const next=f.study();isolated(next,area);
    f.drain("research:");
    assert.deepEqual(observe(),expected);
    assert.equal(tool(next.live).matches("w 3\nw 11"),true);
  }
});
test("Q7 只有当前有效交接的精确版本才能隔离，普通抢占期间保持，到期不保留",()=>{
  const {scheduler,context,drain}=fixture(),owner={};
  let day="first";
  const lab=new ResearchProgram(scheduler,"lab:scope",()=>0,()=>day,owner);
  const receive=()=>{
    lab.start("continuity",false,()=>true,context);drain();
    const report=lab.status();
    const offer=lab.take(context.version,context.goalVersion);
    lab.interrupt(offer);
    const transfer=claimStudy(offer,owner,qualifyData(true,context.sample).key,"continuity",day);
    return {report,...transfer};
  };
  const a=receive();
  for(const engine of ["RE2","RE6"]){
    const version=a.report.revisions[engine];
    a.record({engine,version:version+1,result:"failed"});
    a.record({engine,version,result:"failed",text:"discard"});
    a.record({engine,version,result:"matched"});
  }
  const b=receive();
  assert.ok(b.report.revisions.RE2&&b.report.revisions.RE6);
  a.record({engine:"RE3",version:a.report.revisions.RE3,result:"failed"});
  for(const engine of ["RE2","RE6"])b.record({engine,version:b.report.revisions[engine],result:"failed"});
  lab.interrupt();
  const next=receive();
  assert.ok(next.report.revisions.RE3);
  for(const engine of ["RE2","RE6"])assert.equal(next.report.revisions[engine],undefined);
  day="next";
  const fresh=receive();
  assert.ok(fresh.report.revisions.RE2&&fresh.report.revisions.RE6);
});
test("P10 只有具有不同搜索空间或题组的方向才可重试，RE5 和 RE9 以真实扫描量或调用量对照",t=>{
  const signal=new AbortController().signal;
  for(const engine of ["RE4","RE5","RE7","RE9"])
    assert.equal(propose(engine,"continuity",1,signal,false),undefined);
  for(const engine of ["RE5","RE9"]){
    const found=propose(engine,"continuity",0,signal,false);
    assert.equal(found.candidate,1);
    const score=replay(engine,"continuity",found.candidate,signal,false);
    assert.ok(score.after>0&&score.after<=score.total);
    t.diagnostic(engine+" "+JSON.stringify({saved:score.after,baseline:score.total}));
  }
  for(const reuse of [false,true])for(const order of [0,1])for(let n=0;n<8;n++)
    assert.equal(inspect(order,bit=>!!(n&bit),reuse).ok,n===7);
});
test("RE5 只在同一次受限试算共享同一份归一化，RE9 未命中提前退出且不增加扫描",()=>{
  const run=(text,order,reuse)=>{
    let count=0,n=0;
    const result=inspectList(text,text.split("\n"),order,reuse,rows=>{
      count+=rows.length;return [...new Set(rows)];
    },()=>{n++;return runListTool(text,["trim","compact","unique","sort"]).result.output},ready);
    assert.equal(result.calls,n);assert.equal(result.visits,count);
    return result;
  };
  for(const text of [example," x  1\nx 1\nx 2"," a  2\na 2","a\nb\nb"," x  7\ny\nz"]){
    for(const reuse of [false,true]){
      const a=run(text,undefined,reuse),b=run(text,1,reuse);
      assert.equal(a.output,b.output);assert.ok(b.visits<=a.visits&&b.calls<=a.calls);
    }
  }
  assert.equal(run(example,undefined,false).visits,6);
  assert.equal(run(example,undefined,true).visits,3);
  assert.equal(run("z\nz\na",1,false).calls,0);
  const {live}=fixture().study(),original=live.unique.bind(live);
  let visits=0;
  live.unique=rows=>{visits+=rows.length;return original(rows)};
  assert.equal(live.tool(example,()=>false,ready),undefined);
  assert.equal(visits,0);
  for(let i=1;i<4;i++){
    assert.equal(tool(live).matches("w 3\nw 11"),true);
    assert.equal(visits,3*i);
  }
});
test("研究面板用双语区分隔离、缺少许可和新的失败",()=>{
  const {renderToStaticMarkup}=require("react-dom/server"),react=require("react");
  const f=fixture(),{live}=f.study();
  assert.equal(tool(live).matches("wrong"),false);
  const {report}=f.study();
  const bundle=buildSync({stdin:{resolveDir:resolve(__dirname,"../src/platform/generated"),contents:[
    'export {ResearchPanel} from "./ResearchPanel";',
    'export {setAppLocale} from "../../lib/appLocale";'
  ].join("\n")},platform:"node",format:"cjs",bundle:true,write:false,jsx:"automatic",
    external:["react","*?worker&inline"],define:{"import.meta.env":"{}"}});
  // Supply the actual host report as the component's initial state.
  const m={exports:{}};
  new Function("module","require",bundle.outputFiles[0].text)(m,id=>id==="react"?
    {...react,useState:initial=>react.useState(initial===undefined?report:initial)}:require(id));
  const {ResearchPanel,setAppLocale}=m.exports;
  const render=()=>renderToStaticMarkup(react.createElement(ResearchPanel,{
    taskId:"module",version:3,runId:"review",hidden:false
  }));
  assert.match(render(),/同方案复核失配，已隔离/);
  assert.match(render(),/未授权/);
  setAppLocale("en-US",{persistedFromUser:true});
  try{assert.match(render(),/Isolated after a failed live check/);assert.match(render(),/Permission required/)}
  finally{setAppLocale("zh-CN",{persistedFromUser:true})}
});

test("RE4 提名前不读留出验收，独立验收失败保留开发得分并送回一次验证缺口",async()=>{
  const trace={checks:0};
  const source=await require("esbuild").build({
    stdin:{resolveDir:root,contents:[
      'export {ResearchProgram} from "./cycle/lab/program";',
      'export {propose} from "./cycle/lab/trials";',
      'export {discover} from "./cycle/research/workflow";'
    ].join("\n")},platform:"node",bundle:true,format:"cjs",write:false,external:["*?worker&inline"],
    plugins:[{name:"deny-holdout",setup(api){
      api.onLoad({filter:/[\\/]research[\\/]workflow\.ts$/},args=>{
        const src=require("node:fs").readFileSync(args.path,"utf8");
        const marker=/export function admitRecipe\([^\n]+\)\{/;
        assert.match(src,marker);
        return {loader:"ts",contents:src.replace(marker,"$& trace.checks++; return;")};
      });
    }}]
  });
  const m={exports:{}};
  new Function("module","require","trace",source.outputFiles[0].text)(m,require,trace);
  const signal=new AbortController().signal;
  const proposed=m.exports.propose("RE4","continuity",0,signal,false);
  assert.ok(proposed.after>proposed.before);
  assert.deepEqual(proposed.candidate,["trim","unique"]);
  assert.equal(trace.checks,0);
  assert.equal(m.exports.discover("continuity",signal).approved,undefined);
  assert.equal(trace.checks,1);
  const {context,scheduler,drain}=fixture(),lab=new m.exports.ResearchProgram(scheduler,"lab:holdout");
  lab.start("continuity",false,()=>true,context);drain();
  const report=lab.status(),finding=report.findings.find(x=>x.engine==="RE4");
  assert.equal(finding.verdict,"declined");
  assert.ok(finding.dev.after>finding.dev.before);
  assert.equal(finding.test,undefined);
  assert.ok(!report.verified.includes("RE4"));
  assert.equal(report.findings.filter(x=>x.engine==="RE4").length,1);
  const next=lab.start("continuity",false,()=>true,context);
  assert.equal(next.factors.filter(x=>x==="verification-gap").length,1);
});
