"use strict";
// The checked-in design uses a small Mermaid subset. Fail on a syntax change
// instead of silently dropping an edge. This is a documentation check only.
const assert=require("node:assert/strict");
const {test}=require("node:test");
const fs=require("node:fs");
const path=require("node:path");
const docs=path.join(__dirname,"../docs");
const read=file=>fs.readFileSync(path.join(docs,file),"utf8");
const audit=read("ARCHITECTURE-AUDIT.md");

test("目标图的每个节点及每条跨系统连线都能在审查表里找到",()=>{
  const nodes=new Map(),groups=new Set(),edges=[];
  let scope;
  for(const row of read("target-architecture.mmd").split(/\r?\n/)){
    const line=row.trim();
    if(line.startsWith("subgraph ")){
      scope=line.split(" ")[1].split("[")[0];
      groups.add(scope);continue;
    }
    if(line==="end"){scope=undefined;continue}
    if(!line||/^(flowchart|classDef|class|style|%%)\s/.test(line))continue;
    for(const match of line.matchAll(/\b([A-Z]+\d*)[[{]/g)){
      assert.ok(!nodes.has(match[1]),"duplicate node "+match[1]);
      nodes.set(match[1],scope);
    }
    const parts=line.replace(/\|[^|]+\||\[[^\]]+\]|\{[^}]+\}/g,"").split(/\s*(?:-->|-\.->)\s*/);
    assert.ok(parts.length<=2,line);
    const ends=parts.map(part=>part.trim().split(/\s*&\s*/));
    for(const id of ends.flat())assert.match(id,/^[A-Z]+\d*$/);
    if(ends.length===2)for(const start of ends[0])for(const end of ends[1])edges.push([start,end]);
  }
  const [body,links]=audit.split("## 跨系统箭头索引");
  assert.deepEqual([groups.size,nodes.size,edges.length],[15,212,336]);
  for(const group of groups)assert.ok(body.includes(group),group);
  for(const node of nodes.keys())assert.match(body,new RegExp("\\b"+node+"\\b"));
  let count=0;
  for(const [a,b] of edges){
    assert.ok(nodes.has(a)&&nodes.has(b),a+" "+b);
    if(nodes.get(a)!==nodes.get(b))count++;
    else if(a!=="MODEL"||b!=="SYS")continue;
    assert.ok(links.includes("| "+a+" → "+b+" |"),a+" "+b);
  }
  assert.equal(count,82);
});

test("架构审查、时序和验收记录中的本地链接指向仓库内的真实文件",()=>{
  for(const file of ["ARCHITECTURE-AUDIT.md","TIME-LOGIC.md","SERVICE-CYCLE.md","SERVICE-ACCEPTANCE.md",
    "INITIAL-REVIEW.md","ALIGNMENT.md","CODE-MAP.md","EDGE-MAP.md","RESEARCH-ENGINES.md",
    "RESEARCH-RETURN.md","WORKFLOW-BUILD.md","PREVIEW-COMPETITION.md","ADAPTIVE.md"]){
    for(const [,target] of read(file).matchAll(/\]\(([^()]+)\)/g)){
      const full=path.resolve(docs,target.split("#")[0]);
      assert.ok(full.startsWith(path.dirname(docs)+path.sep)&&fs.statSync(full).isFile(),file+" "+target);
    }
  }
});
