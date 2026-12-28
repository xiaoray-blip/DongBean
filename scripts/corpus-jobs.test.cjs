const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { createCorpusJobs, anonymousArticle } = require("../electron/corpusJobs.cjs");
const lib=path.resolve(__dirname,"../server/lib");
const example={url:"https://docs.example.org/articles/intro",ts:Date.now()-10,theme:"dev",quality:"A",label:"pos",textLen:550};
const html="<html><head><title>Example page</title></head><body><article><h1>示例</h1><p>"+
  Array.from({length:520},(_,i)=>String.fromCodePoint(0x4e00+i)).join("")+"</p></article></body></html>";

function fixture(t,options={}) {
  let owner=new AbortController();
  const calls=[];
  let rows=[];
  const writes=[];
  const controller={
    capture:ts=>ts>0&&ts<=Date.now() ? owner.signal : null,
    read(signal){assert.equal(signal,owner.signal);return rows;},
    replace(signal,next){assert.equal(signal,owner.signal);writes.push(next);rows=next;}
  };
  const jobs=createCorpusJobs({lib,controller,idleMs:15,
    request:async(url,denyHosts,signal)=>{
      calls.push({url,signal});
      if(options.request)return options.request(signal);
      const {extractMarkdown}=await import("../server/lib/extractMarkdown.mjs");
      return extractMarkdown(html);
    },...options.config
  });
  t.after(()=>{owner.abort();jobs.network(true)});
  return {jobs,writes,calls,controller,rows:()=>rows,reset:()=>{owner.abort();owner=new AbortController();rows=[];}};
}
async function until(test) {
  for(let i=0;i<200;i++){if(test())return;await delay(15)}
  assert.fail("operation timed out");
}
test("proxy, consent epoch, route, grade and signal are checked before an anonymous request",async t=>{
  const {jobs,calls}=fixture(t,{config:{denyHosts:["private.example"]}});
  assert.equal(jobs.offer(example),false);
  jobs.network(false);
  for(const patch of [{ts:0},{label:"weak_pos"},{quality:"B"},{textLen:1},{url:"https://docs.example.org/?token=secret"},
    {url:"https://mail.example.org/inbox"},{url:"https://x.private.example/article"}]) jobs.offer({...example,...patch});
  await delay(150);
  assert.equal(calls.length,0);
});
test("eligible public article is queued once and merged with no user page contents",async t=>{
  const {jobs,rows,calls}=fixture(t);
  jobs.network(false);
  assert.equal(jobs.offer({...example,title:"SECRET INPUT",body:"raw user body"}),true);
  jobs.offer(example);
  await until(()=>rows().length===1);
  await delay(100);
  assert.equal(calls.length,1);
  const [row]=rows();
  assert.equal(row.kind,"corpus");
  assert.equal(row.data.url,example.url);
  assert.ok(row.data.markdown.length>=500);
  assert.doesNotMatch(JSON.stringify(row),/SECRET INPUT|raw user body/);
});
test("queued and late anonymous replies cannot repopulate a new generation", async t=>{
  let release;
  const {jobs,calls,writes,reset}=fixture(t,{request:()=>new Promise(done=>{release=done})});
  jobs.network(false);
  jobs.offer(example);
  reset();
  await delay(80);
  assert.equal(calls.length,0);
  jobs.offer({...example,url:"https://learn.example.org/articles/intro"});
  await until(()=>calls.length);
  reset();
  assert.ok(calls[0].signal.aborted);
  release({markdown:"x".repeat(500),title:"test",textLen:500});
  await delay(80);
  assert.deepEqual(writes,[]);
});
test("proxy change cancels an active worker, with no implicit retry",async t=>{
  const {jobs,calls,writes}=fixture(t,{request:signal=>new Promise(resolve=>signal.addEventListener("abort",()=>resolve(null)))});
  jobs.network(false);
  jobs.offer(example);
  await until(()=>calls.length);
  jobs.network(true);
  jobs.network(false);
  assert.equal(calls[0].signal.aborted,true);
  await delay(90);
  assert.equal(calls.length,1);
  assert.deepEqual(writes,[]);
});
test("real worker rejects a local destination before any traffic",async()=>{
  const result=await anonymousArticle(lib,"http://127.0.0.1/private",[],new AbortController().signal);
  assert.equal(result,null);
});
test("preload checks consent before disclosing a URL and allowlists only length and decision metadata",async()=>{
  const fs=require("node:fs"),vm=require("node:vm");
  let desktop,enabled=false;
  const sent=[];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../electron/preload.cjs"),"utf8"),{
    process:{isMainFrame:true},location:{protocol:"file:",search:""},
    require:()=>({
      contextBridge:{exposeInMainWorld(name,api){if(name==="playmateDesktop")desktop=api}},
      ipcRenderer:{invoke:async(...args)=>{sent.push(args);return enabled}}
    })
  });
  const input={...example,body:"PRIVATE",title:"PRIVATE",keywords:["PRIVATE"],cookies:"PRIVATE"};
  assert.equal(await desktop.offerArticle(input),false);
  assert.deepEqual(sent,[["playmate:learning","permit",input.ts]]);
  enabled=true;
  assert.equal(await desktop.offerArticle(input),true);
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))),["playmate:learning","article",example]);
});
test("ten restricted or sign-in-dependent articles fail against a matched public control",async()=>{
  const {extractMarkdown}=await import("../server/lib/extractMarkdown.mjs");
  const {mergeCorpus}=await import("../server/lib/corpusGate.mjs");
  const admit=(source,length)=>mergeCorpus([],{...example,textLen:length},extractMarkdown(source));
  assert.equal(admit(html,550).length,1);
  const fenced=[
    "<h1>登录后查看</h1>","<form action='/login'></form>","<input type=password>",
    "<p>Sign in to read this article</p>","<p>请先登录</p>","<p>会员专享</p>",
    "<p>Subscription required</p>","<p>Authentication required</p>"
  ];
  for (const gate of fenced) assert.equal(admit(html.replace("<article>","<article>"+gate),550).length,0);
  // Different snapshots, identical anonymous article. Never pass any user text.
  for(const measured of [900,1450])assert.equal(admit(html,measured).length,0);
});
