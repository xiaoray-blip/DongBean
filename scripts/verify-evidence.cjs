"use strict";
// Cross-check the published diagrams directly. A passing title is a witness
// for its documented scenario, not proof of all executions of that edge.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {run} = require("node:test");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root,file),"utf8").replaceAll("\r","");
const lines = file => read("docs/"+file).split("\n");
const table = (file,pattern) => lines(file).filter(row=>pattern.test(row)).map(row=>{
  const cells=row.slice(2,-2).split(" | ");
  assert.equal(cells.length,5,row.slice(0,45));
  return cells;
});

function graph(){
  const nodes=new Set(),edges=new Map();
  for(const row of lines("target-architecture.mmd")){
    if(/^\s*subgraph\b/.test(row))continue;
    for(const [,id] of row.matchAll(/\b([A-Z]+\d*)[[{]/g)){
      assert.ok(!nodes.has(id),"duplicate "+id);
      nodes.add(id);
    }
    const line=row.replace(/\[[^\]]+\]|\{[^}]+\}/g,"").trim();
    if(!/-->|-\.->/.test(line))continue;
    const [,left,type,condition,right]=line.match(/^([A-Z0-9& ]+?)\s*(-->|-\.->)(?:\|([^|]+)\|)?\s*([A-Z0-9& ]+)$/);
    for(const a of left.trim().split(/\s*&\s*/))for(const b of right.trim().split(/\s*&\s*/)){
      const key=a+" → "+b;
      assert.ok(!edges.has(key),"duplicate "+key);
      edges.set(key,[type==="-->"?"实线":"虚线",condition||"—"]);
    }
  }
  assert.deepEqual([nodes.size,edges.size],[212,336],"unexpected architecture revision");
  return {nodes,edges};
}

function index(){
  const graphIndex=graph(),sources=new Map(),targets=new Map(),symbols=new Map();
  const states={nodes:{},edges:{}};
  function witness(script,id,by){
    assert.match(script,/^[\w-]+$/);
    const file="scripts/"+script+".test.cjs";
    if(!sources.has(file)){
      const body=read(file);
      const tests=[];
      for(const m of body.matchAll(/\btest\s*\(\s*["'\x60]([^"'\x60\n]+)["'\x60]\s*,/g)){
        tests.push({name:m[1],line:body.slice(0,m.index).split("\n").length});
      }
      sources.set(file,tests);
    }
    const rows=sources.get(file).filter(by);
    assert.equal(rows.length,1,id+" must name exactly one test in "+file);
    const {line,name}=rows[0];
    assert.equal(sources.get(file).filter(t=>t.name===name).length,1,id+" duplicate title");
    const key=file+"#"+line;
    if(!targets.has(key))targets.set(key,{file,line,name,refs:[]});
    targets.get(key).refs.push(id);
  }
  const tally=(group,s)=>{group[s]=(group[s]||0)+1};
  for(const [id,state,entry,test,note] of table("CODE-MAP.md",/^\| [A-Z]+\d* \|/)){
    assert.ok(graphIndex.nodes.delete(id),id);
    assert.ok(["场景","部分","实验","分立"].includes(state)&&note.length>=8,id);
    const [,file,symbol]=entry.match(/\]\(\.\.\/((?:src|electron)\/[\w./-]+)\) · \x60(\w+)\x60$/);
    assert.ok(!file.includes("..")&&new RegExp("\\b"+symbol+"\\b").test(read(file)),id+" "+symbol);
    const [,script,title]=test.match(/\]\(\.\.\/scripts\/([\w-]+)\.test\.cjs\) · \x60([^\x60]+)\x60$/);
    symbols.set(id,symbol);
    witness(script,id,t=>t.name===title);
    tally(states.nodes,state);
  }
  for(const [id,style,condition,entry,note] of table("EDGE-MAP.md",/^\| [A-Z]+\d* → [A-Z]+\d* \|/)){
    assert.deepEqual(graphIndex.edges.get(id),[style,condition],id);
    graphIndex.edges.delete(id);
    assert.equal(entry,id.split(" → ").map(k=>"\x60"+symbols.get(k)+"\x60").join(" → "),id);
    const [,state,script,at,title]=note.match(/^\*\*(直连|条件|隔离|分立)\*\*.{8,}\[([\w-]+) · L(\d+)\]\(\.\.\/scripts\/\2\.test\.cjs#L\3\) · \x60([^\x60]+)\x60$/);
    witness(script,id,t=>t.line===Number(at)&&t.name===title);
    tally(states.edges,state);
  }
  assert.deepEqual([...graphIndex.nodes,...graphIndex.edges.keys()],[],"missing reference");
  return {sources,targets,states};
}

async function verify({sources,targets}){
  const passed=new Map(),failures=[],skips=[];
  let tests=0;
  const files=[...sources.keys()].sort().map(file=>path.join(root,file));
  const stream=run({files,concurrency:1,isolation:"process",execArgv:[]});
  for await(const {type,data} of stream){
    if(type!=="test:pass"&&type!=="test:fail")continue;
    const file=path.relative(root,data.file||root).split(path.sep).join("/");
    const key=file+"#"+data.line;
    if(type==="test:fail"){
      failures.push(key);
      console.error("FAIL",key,data.name,data.details?.error?.message);
      continue;
    }
    if(data.skip||data.todo){skips.push(key);continue}
    tests++;
    const target=targets.get(key);
    if(!target)continue;
    assert.equal(data.name,target.name,key);
    assert.ok(!passed.has(key),"evidence ran twice "+key);
    passed.set(key,data.name);
  }
  const missing=[...targets.keys()].filter(k=>!passed.has(k));
  console.log(JSON.stringify({files:files.length,tests,witnesses:passed.size,missing:missing.length,
    failures:failures.length,skips:skips.length,covered:[...passed.keys()].reduce((n,k)=>n+targets.get(k).refs.length,0)}));
  assert.deepEqual({failures,skips,missing},{failures:[],skips:[],missing:[]});
}
module.exports={index,verify};
if(require.main===module){
  const data=index();
  console.log(JSON.stringify({files:data.sources.size,witnesses:data.targets.size,states:data.states}));
  assert.ok(process.argv.length===2||process.argv.length===3&&process.argv[2]==="--index");
  if(process.argv[2]!=="--index")verify(data).catch(error=>{console.error(error);process.exitCode=1});
}
