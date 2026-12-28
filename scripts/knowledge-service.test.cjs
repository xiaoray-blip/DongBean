const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const mergeCorpus=async(...args)=>(await import("../server/lib/corpusGate.mjs")).mergeCorpus(...args);
const {createKnowledgeService}=require("../electron/knowledge.cjs");
const lib=path.resolve(__dirname,"../server/lib");

async function fixture(options={}){
  let owner,rows=[];
  const controller={
    capture(){return owner?.signal??null},
    read(signal){assert.equal(signal,owner.signal);return rows;},
    replace(signal,next){assert.equal(signal,owner.signal);rows=next;}
  };
  const service=createKnowledgeService({lib,controller,...options});
  const candidate={url:"https://docs.example.org/articles/intro",label:"pos",theme:"dev",quality:"A",textLen:535};
  const article={title:"Offline article",textLen:535,markdown:"The astronomy catalogue lists the orbital periods of asteroids. "+
    Array.from({length:500},(_,i)=>String.fromCodePoint(0x4e00+i)).join("")};
  rows=await mergeCorpus([],candidate,article);
  assert.equal(rows.length,1);
  return {service,rows:()=>rows,grant(){owner=new AbortController()},revoke(){owner.abort();owner=null},
    clear(){owner.abort();owner=new AbortController();rows=[];}};
}

test("gated local retrieval returns only bounded evidence with a public source and no prompt log",async()=>{
  const f=await fixture();
  assert.equal(await f.service("query","orbital periods of asteroids"),null);
  f.grant();
  const before=JSON.stringify(f.rows());
  assert.equal(await f.service("available"),true);
  const hits=await f.service("query","orbital periods of asteroids");
  assert.equal(hits.length,1);
  assert.equal(hits[0].url,"https://docs.example.org/articles/intro");
  assert.match(hits[0].text,/asteroids/);
  assert.deepEqual(Object.keys(hits[0]).sort(),["id","score","text","title","url"]);
  assert.deepEqual(await f.service("query","unrelatedzeitgeist"),[]);
  assert.equal(JSON.stringify(f.rows()),before);
  f.revoke();
  assert.equal(await f.service("monthly"),null);
});

test("only explicit edits to monthly questions persist and deletion removes all evidence",async()=>{
  const f=await fixture(); f.grant();
  const proposed=await f.service("monthly");
  assert.equal(proposed.length,1);
  assert.equal(f.rows().length,1);
  const report=await f.service("report");
  assert.equal(report.total,0);
  const id=proposed[0].id;
  const question="Which catalogue lists the orbital periods of asteroids?";
  assert.equal(await f.service("confirm",{id:"invented",question}),null);
  assert.equal(await f.service("confirm",{id,question:"My address is private@example.org"}),null);
  assert.equal(f.rows().length,1);
  assert.equal(await f.service("confirm",{id,question:"???!"}),null);
  assert.equal(f.rows().length,1);
  const result=await f.service("confirm",{id,question});
  assert.equal(result.total,1);
  assert.equal(result.recall,1);
  assert.equal(f.rows().length,2);
  assert.deepEqual(f.rows()[1].hosts,["docs.example.org"]);
  assert.equal((await f.service("report")).hits,1);
  assert.deepEqual(await f.service("monthly"),[]);
  assert.equal(await f.service("confirm",{id,question}),null);
  f.clear();
  assert.deepEqual(await f.service("query","asteroids"),[]);
  assert.equal((await f.service("report")).total,0);
});

test("late answers cannot survive permission loss, and a forged request cannot write",async()=>{
  let release;
  const f=await fixture({request:()=>new Promise(done=>{release=done})});
  f.grant();
  assert.equal(await f.service("query","x".repeat(301)),null);
  assert.equal(await f.service("query",{}),null);
  assert.equal(await f.service("replace","anything"),null);
  const work=f.service("query","astronomy");
  f.revoke();
  release({result:[{title:"stale"}]});
  assert.equal(await work,null);
  assert.equal(f.rows().length,1);
});

test("expired answers waiting for cleanup do not block new confirmations",async()=>{
  const f=await fixture();f.grant();
  const month=new Date().toISOString().slice(0,7);
  const stale=structuredClone(f.rows()[0]);
  stale.data.fetchedAt-=100*86400000;
  stale.data.ttlAt-=100*86400000;
  stale.data.url="https://docs.example.org/articles/old";
  stale.id="corpus-"+require("node:crypto").createHash("sha256").update(stale.data.url).digest("hex");
  f.rows().push(stale,{id:"old",kind:"eval",hosts:stale.hosts,data:{
    type:"knowledge",month,confirmed:true,corpusId:stale.id,question:"Previous question"
  }});
  const [{id}]=await f.service("monthly");
  assert.deepEqual(await f.service("confirm",{id,question:"orbital periods"}),{total:1,hits:1,recall:1});
});

test("concurrent confirmations can only commit one copy of a question",async()=>{
  const f=await fixture();f.grant();
  const [{id}]=await f.service("monthly");
  const confirm=()=>f.service("confirm",{id,question:"asteroids"});
  const answers=await Promise.all([confirm(),confirm()]);
  assert.equal(answers.filter(Boolean).length,1);
  assert.equal(f.rows().filter(r=>r.kind==="eval").length,1);
});
