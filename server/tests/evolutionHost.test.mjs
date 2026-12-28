import {test} from "node:test";
import assert from "node:assert/strict";
import {createEvolutionHost} from "../lib/evolutionHost.mjs";

function host(){
  let rows=[],enabled=false,idle=false;
  const token=new AbortController();
  const calls=[];
  const options={
    controller:{capture:()=>token.signal,read:()=>rows,replace:(_,data)=>{rows=data;}},
    enabled:()=>enabled,idle:()=>idle,decision:()=>({g3:true,checks:Object.fromEntries(
      "registration weeks V1 V2 V3 V4 V5".split(" ").map(k=>[k,true]))}),
    metrics:()=>({weeks:[],gap:{hits:0,total:0}}),
    crawl:async job=>{calls.push(job.priority);return {href:"https://docs.example.org/article",title:"Sample",label:"strong_pos"}},
    assess:async site=>({url:site.href,textLen:520,theme:"dev",quality:"A"}),
    anonymous:async ()=>({title:"Article",textLen:520,markdown:Array.from({length:520},(_,i)=>String.fromCodePoint(0x4e00+i)).join("")}),
    publish:site=>{calls.push(site);return true;}
  };
  return {api:()=>createEvolutionHost(options),options,calls,rows:()=>rows,enable(){enabled=true},idle(){idle=true},token};
}
test("G3 and manual switch guard idle-only P4, verified public gap corpus has no invented vote",async()=>{
  const s=host(),api=s.api();
  assert.equal(api.gapHunt("climate maps"),false);
  s.enable();
  assert.equal(api.gapHunt("climate maps"),true);
  assert.equal(await api.runIdle(),false);
  assert.deepEqual(s.calls,[]);
  s.idle();
  assert.equal(await api.runIdle(),true);
  assert.equal(s.calls[0],"P4");
  assert.equal(s.calls[1].origin,"llm");
  assert.equal(s.rows().filter(r=>r.kind==="corpus").length,1);
  assert.doesNotMatch(JSON.stringify(s.rows()),/strong_pos|climate maps|label/);
  assert.equal(api.queries("geology"),true);
  s.token.abort();
  assert.equal(await api.runIdle(),false);
});
test("durable daily quota survives scheduler recreation; failed proof cannot publish",async()=>{
  const s=host();s.enable();s.idle();
  s.options.anonymous=async()=>null;
  for(let i=0;i<20;i++){
    const api=s.api();
    assert.ok(api.gapHunt("coral reefs"));
    assert.equal(await api.runIdle(),false);
  }
  assert.equal(s.api().gapHunt("coral reefs"),false);
  assert.ok(s.calls.every(c=>c==="P4"));
  assert.equal(s.rows().length,1);
});
