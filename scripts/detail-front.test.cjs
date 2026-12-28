"use strict";
// The pure rendering contracts take only discrete fields. Run without loading
// an Electron profile or any browser storage.
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const bundle=buildSync({stdin:{contents:[
  'export * from "./lib/serviceDetails";',
  'export * from "./platform/serviceDesk/layoutState";',
  'export {compareTables,comparisonFile} from "./lib/serviceDesk";',
  'export {validateDesk} from "./lib/deskContinuity";'
].join("\n"),resolveDir:path.join(__dirname,"../src")},format:"cjs",platform:"node",write:false,bundle:true,define:{"import.meta.env":"{}"}});
const fixture={exports:{}};
new Function("module","exports","require",bundle.outputFiles[0].text)(fixture,fixture.exports,require);
const {defaultsFor,readingLayout,tableOrder,interactionPulse,compareTables,comparisonFile,orderComparison,validateDesk}=fixture.exports;

test("a preference projection carries only dimensions for this service",()=>{
  const sample={width:"wide",hints:"hidden",order:"difference",view:"changes",rules:["trim","sort"],free:"discard"};
  assert.deepEqual(defaultsFor("study",sample),{width:"wide",hints:"hidden"});
  assert.deepEqual(defaultsFor("compare",sample),{order:"difference",view:"changes"});
  assert.deepEqual(defaultsFor("create",sample),{rules:["trim","sort"]});
  assert.deepEqual(defaultsFor("create",{rules:["unknown"]}),{});
  assert.deepEqual(readingLayout({width:"unknown",hints:1}),{width:"standard",hints:"shown"});
  assert.equal(tableOrder(null),"original");
});

test("visible row order matches CSV export and preserves the original result",()=>{
  const source=compareTables("item,value\nb,0\na,1\nc,2","item,value\nb,0\na,2\nc,1");
  const rows=out=>out.rows.map(r=>r.name);
  const sorted=orderComparison(source,"difference");
  assert.deepEqual(rows(sorted),["a","c","b"]);
  assert.deepEqual(rows(orderComparison(source,"name")),["a","b","c"]);
  assert.deepEqual(rows(source),["b","a","c"]);
  assert.equal(orderComparison(source,"original"),source);
  const lines=comparisonFile(sorted,true).trim().split(/\r?\n/);
  assert.equal(lines.length,3);
  assert.ok(lines[1].includes("a"));
  assert.ok(lines[2].includes("c"));
});

test("foreground pulse rate is bounded; idle time alone produces no events",()=>{
  const pulse=interactionPulse();
  assert.equal(pulse(1),true);
  assert.equal(pulse(2),false);
  assert.equal(pulse(5000),false);
  assert.equal(pulse(5001),true);
  assert.equal(pulse(NaN),false);
  assert.equal(pulse(60000),true);
  assert.equal(pulse(60001),false);
});

test("old checkpoints remain valid, explicit layout and order survive restoring",()=>{
  const reading={mode:"study",paragraphs:["test"],index:0,shortened:false,notes:"",cards:[],word:""};
  const table={mode:"compare",values:["a","b"],sample:false,filter:true,calculated:true};
  for(const original of [reading,table,{...reading,layout:{width:"narrow",hints:"hidden"}},{...table,order:"name"}]){
    assert.deepEqual(validateDesk(original),original);
  }
  assert.deepEqual(validateDesk({...reading,layout:{width:"unexpected",free:"discard"}}).layout,
    {width:"standard",hints:"shown"});
});

test("late methods apply only to untouched fields and returning to the original value removes actions",()=>{
  const state=fixture.exports.selection({order:"original",view:"all"});
  state.adjust({order:"difference"});
  assert.deepEqual(state.start({order:"name",view:"changes"}),{order:"difference",view:"changes"});
  state.adjust({view:"all"});
  state.adjust({order:"name"});
  state.adjust({order:"difference"});
  assert.deepEqual(state.previous,{order:"original"});
  state.adjust({order:"original"});
  assert.equal(state.changed,undefined);
  state.adjust({view:"changes"});
  assert.equal(state.previous,undefined);
  state.adjust({view:"all"});
  assert.equal(state.start({order:"name",view:"changes"}).view,"all");
});
test("only the difference between submitted and displayed choices is reconciled after verification",()=>{
  const state=fixture.exports.selection({width:"standard",hints:"shown"});
  state.adjust({width:"wide"});
  state.start({width:"narrow",hints:"hidden"});
  assert.deepEqual(state.submit(),{baselineChoices:{width:"standard",hints:"hidden"},choices:{width:"wide",hints:"hidden"}});
  state.adjust({width:"narrow"});
  state.adjust({hints:"shown"});
  assert.deepEqual(state.takePending(),{width:"narrow",hints:"shown"});
  assert.equal(state.takePending(),undefined);
  state.adjust({width:"wide"});
  assert.deepEqual(state.previous,{width:"standard"});
  state.adjust({width:"standard"});
  assert.equal(state.previous,undefined);
});
test("only the requested layout dimensions of an accepted goal are extracted",()=>{
  const {requestedLayout}=fixture.exports;
  assert.deepEqual(requestedLayout("study","这次用窄栏阅读资料，收起侧栏"),{width:"narrow",hints:"hidden"});
  assert.deepEqual(requestedLayout("compare","对比表格，按项目名称排序，显示全部"),{view:"all",order:"name"});
  assert.deepEqual(requestedLayout("compare","这次不隐藏相同项"),{view:"all"});
  assert.deepEqual(requestedLayout("study","窄栏还是宽栏阅读？"),{});
});
