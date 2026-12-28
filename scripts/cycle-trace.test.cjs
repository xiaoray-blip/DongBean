"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,"..");
function read(file){
  const full=path.resolve(root,"docs",file);
  assert.ok(full.startsWith(root+path.sep),file);
  return fs.readFileSync(full,"utf8").replaceAll("\r","");
}
const design=read("target-architecture.mmd");
const nodes=Array.from(design.replace(/^\s*subgraph\b.*$/gm,"").matchAll(/\b([A-Z]+\d*)[[{]/g),match=>match[1]).sort();
const table=(file,pattern)=>read(file).split("\n").filter(s=>pattern.test(s))
  .map(s=>s.slice(2,-2).split(" | "));
const rows=table("CODE-MAP.md",/^\| [A-Z]+\d*(?:、[A-Z]+\d*)* \|/);
const link=cell=>cell.match(/\]\(([^)]+)\) · \x60([^\x60]+)\x60$/)?.slice(1);
const ids=s=>s.split("、");

test("节点表将每个图中编号唯一绑定到真实代码入口，测试标题可定位",()=>{
  assert.deepEqual(rows.flatMap(row=>ids(row[0])).sort(),nodes);
  const issues=[],counts=new Map();
  for(const [key,state,source,evidence,scope] of rows){
    assert.ok(scope?.length,key);
    assert.ok(["场景","部分","实验","分立"].includes(state),state);
    counts.set(state,(counts.get(state)??0)+ids(key).length);
    const [file,anchor]=link(source);
    assert.match(file,/^\.\.\/(?:src|electron)\//);
    if(!new RegExp("\\b"+anchor+"\\b").test(read(file)))issues.push(key+" "+anchor);
    if(evidence==="无单项用例"){assert.equal(state,"部分");continue}
    const [tests,title]=link(evidence);
    assert.match(tests,/^\.\.\/scripts\/[\w-]+\.test\.cjs$/);
    const actual=Array.from(read(tests).matchAll(/\btest\s*\(\s*["'\x60]([^"'\x60\n]+)/g),m=>m[1]);
    if(actual.filter(s=>s===title).length!==1)issues.push(key+" "+title);
  }
  assert.deepEqual(issues,[]);
  for(const [state,count] of counts)assert.ok(read("CODE-MAP.md").includes("| "+state+" | "+count+" |"));
});

test("连线表保留逐边方向、实虚线、条件和两端代码符号，包括并列分支",()=>{
  const symbols=new Map(rows.flatMap(([key,,source])=>ids(key).map(id=>[id,link(source)[1]])));
  const expected=[];
  for(const line of design.split("\n")){
    const bare=line.replace(/\[[^\]]+\]|\{[^}]+\}/g,"").trim();
    if(!/-->|-\.->/.test(bare))continue;
    const [,from,arrow,condition,to]=bare.match(/^([A-Z0-9& ]+?)\s*(-->|-\.->)(?:\|([^|]+)\|)?\s*([A-Z0-9& ]+)$/);
    for(const a of from.trim().split(/\s*&\s*/))for(const b of to.trim().split(/\s*&\s*/)){
      expected.push([a+" → "+b,arrow==="-->"?"实线":"虚线",condition||"—",
        "\x60"+symbols.get(a)+"\x60 → \x60"+symbols.get(b)+"\x60"].join("|"));
    }
  }
  const indexed=table("EDGE-MAP.md",/^\| [A-Z]+\d* → [A-Z]+\d* \|/);
  assert.equal(expected.length,336);
  assert.deepEqual(indexed.map(row=>row.slice(0,4).join("|")).sort(),expected.sort());
  for(const row of indexed){
    assert.equal(row.length,5);
    assert.ok(row[4].length>=8&&!row[4].includes("查端点"),row[0]);
  }
});

test("架构证据索引完整，连线的测试标题与起始行必须指向同一条用例",()=>{
  const {index}=require("./verify-evidence.cjs");
  const {targets,states}=index();
  const references=[...targets.values()].flatMap(t=>t.refs);
  assert.equal(references.length,548);
  assert.equal(new Set(references).size,548);
  assert.equal(states.nodes.分立??0,0);
  assert.equal(states.edges.分立??0,0);
});
