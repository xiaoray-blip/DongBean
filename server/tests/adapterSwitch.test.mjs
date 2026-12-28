import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdapterSwitch } from "../lib/adapterSwitch.mjs";
import { callLlmJson } from "../lib/llmClient.mjs";

const base = "base-7b";
const endpoint = "http://127.0.0.1:11434/v1";
const candidate = { candidateId:"local-one", sha256:"1".repeat(64) };
const another = { candidateId:"local-two", sha256:"2".repeat(64) };
const checks = Object.fromEntries("registration weeks V1 V2 V3 V4 V5 holdout rotation candidate bootstrap general format interleave entropy"
  .split(" ").map(name => [name,true]));
function fixture(overrides={}) {
  const owner = new AbortController();
  const session = { signal:owner.signal, granted:true, enabled:true, g3:true, privateMode:false };
  const reports = new Map([candidate,another].map(item => [item.candidateId, {
    ...item,g3:true,g4:true,holdout:200,checks:{...checks}
  }]));
  const calls = [], probes = [];
  const opts = {
    endpoint,base,preloaded:[{...candidate},{...another}],
    authorize:()=>session,gate:id=>reports.get(id),
    probe:async req=>{probes.push(req);return {...req,preloaded:true};},
    chat:async req=>{
      calls.push(req);
      return {model:req.model,sha256:req.sha256,choices:[{message:{content:'{"value":7}'}}]};
    },
    ...overrides
  };
  const control = createAdapterSwitch(opts);
  const ask = extra => callLlmJson({adapterSwitch:control,system:"local",user:"hello",...extra});
  return {control,ask,opts,calls,probes,owner,session,reports};
}

test("explicit in-process transport uses only the selected preloaded model and never edits the base", async () => {
  const {control,ask,opts,calls} = fixture();
  assert.equal(control.current(),base);
  assert.equal((await ask()).model,base);
  opts.preloaded[0].candidateId="swapped";
  assert.equal(await control.activate(candidate.candidateId),true);
  assert.equal(control.current(),candidate.candidateId);
  const reply = await ask();
  assert.equal(reply.model,candidate.candidateId);
  assert.deepEqual(reply.data,{value:7});
  assert.equal(calls[1].endpoint,endpoint);
  assert.equal(calls[1].base,base);
  assert.equal(calls[1].model,candidate.candidateId);
  assert.equal("apiKey" in calls[1] || "headers" in calls[1],false);
  assert.equal(await control.activate(another.candidateId),true);
  control.rollback();
  assert.equal(control.current(),base);
  assert.equal((await ask()).model,base);
  assert.equal(opts.base,base);
});

test("no remote, implicit download, path, config override or fake switch can reach a transport", async () => {
  for (const url of ["https://api.example/v1","http://127.0.0.1.example:80/v1","http://127.0.0.1@host.example/v1",
    "http://localhost:11434/v1","http://0.0.0.0:1234/v1","http://127.0.0.1:99999/v1",
    "http://127.0.0.1:11434/v1?to=remote","http://127.0.0.1:11434/path/../v1"]) {
    const {control,ask,calls,probes} = fixture({endpoint:url});
    assert.equal(await control.activate(candidate.candidateId),false,url);
    assert.equal((await ask()).ok,false);
    assert.equal(calls.length+probes.length,0);
  }
  const {control,ask,calls,probes}=fixture();
  for(const id of ["../download","repo/weights","unregistered",base]) assert.equal(await control.activate(id),false);
  for(const extra of [{model:"another"},{override:{baseUrl:"https://remote.example"}},{adapterSwitch:{}},{adapterSwitch:null}]) {
    assert.equal((await ask(extra)).ok,false);
  }
  assert.equal(calls.length+probes.length,0);
});

test("authorization, G3, G4 and the exact candidate digest are checked again on use", async () => {
  for (const denied of [{granted:false},{g3:false},{enabled:false},{privateMode:true},{signal:undefined}]) {
    const {control,ask,session,probes}=fixture();
    Object.assign(session,denied);
    assert.equal(await control.activate(candidate.candidateId),false);
    assert.equal((await ask()).ok,false);
    assert.equal(probes.length,0);
  }
  for (const denied of [{g3:false},{g4:false},{candidateId:"other"},{holdout:199},{sha256:another.sha256},
    {checks:{...checks,interleave:false}},{checks:{...checks,bootstrap:false}},{checks:{}}]) {
    const {control,reports,probes}=fixture();
    Object.assign(reports.get(candidate.candidateId),denied);
    assert.equal(await control.activate(candidate.candidateId),false);
    assert.equal(probes.length,0);
  }
  const {control,reports}=fixture();
  assert.ok(await control.activate(candidate.candidateId));
  reports.get(candidate.candidateId).g4=false;
  assert.equal(control.current(),base);
});

test("probe faults retain the prior generation, and inference faults roll back without a remote retry", async () => {
  let step="ok";
  const {control,ask}=fixture({
    probe:async req=>step==="ok"?{...req,preloaded:true}:{...req,sha256:"0".repeat(64),preloaded:true},
    chat:async()=>{throw Error("raw model details");}
  });
  assert.ok(await control.activate(candidate.candidateId));
  step="wrong";
  assert.equal(await control.activate(another.candidateId),false);
  assert.equal(control.current(),candidate.candidateId);
  const reply=await ask();
  assert.equal(reply.ok,false);
  assert.doesNotMatch(JSON.stringify(reply),/raw model details/);
  assert.equal(control.current(),base);
});

test("timeout, rollback, changed gate and consent abort suppress delayed probe completions", async () => {
  for (const step of ["timeout","rollback","gate","abort"]) {
    let release;
    const {control,owner,reports}=fixture({
      timeoutMs:step==="timeout"?20:1000,
      probe:req=>new Promise(resolve=>{release=()=>resolve({...req,preloaded:true});})
    });
    const before=performance.now();
    const work=control.activate(candidate.candidateId);
    await Promise.resolve();
    if(step==="rollback") control.rollback();
    if(step==="abort") owner.abort();
    if(step==="gate"){reports.get(candidate.candidateId).g4=false;release();}
    assert.equal(await work,false,step);
    assert.ok(performance.now()-before<900);
    release();
    await Promise.resolve();
    assert.equal(control.current(),base);
  }
});

test("an old generation cannot disclose an in-flight model reply after rollback or consent loss", async () => {
  for(const step of ["rollback","abort"]) {
    let release;
    const {control,ask,owner}=fixture({chat:()=>new Promise(resolve=>{release=resolve;})});
    assert.ok(await control.activate(candidate.candidateId));
    const result=ask();
    await Promise.resolve();
    if(step==="abort")owner.abort();else control.rollback();
    release({choices:[{message:{content:'{"late":"secret"}'}}]});
    const reply=await result;
    assert.equal(reply.ok,false);
    assert.doesNotMatch(JSON.stringify(reply),/secret/);
    assert.equal(control.current(),base);
  }
});

test("a newer activation owns the slot, and a misrouted reply is not accepted",async()=>{
  let release;
  const {control,ask}=fixture({
    probe:req=>req.candidateId===candidate.candidateId
      ? new Promise(resolve=>{release=()=>resolve({...req,preloaded:true});})
      : {...req,preloaded:true},
    chat:async()=>({model:"unexpected",choices:[{message:{content:'{"secret":true}'}}]})
  });
  const older=control.activate(candidate.candidateId);
  assert.equal(await control.activate(another.candidateId),true);
  release();
  assert.equal(await older,false);
  assert.equal(control.current(),another.candidateId);
  const reply=await ask();
  assert.equal(reply.ok,false);
  assert.doesNotMatch(JSON.stringify(reply),/secret/);
  assert.equal(control.current(),base);
});

test("without an explicit switch the original OpenAI-compatible retry order is unchanged",async t=>{
  const {configureLlmStore}=await import("../lib/llmConfigStore.mjs");
  const fs=await import("node:fs"),path=await import("node:path"),os=await import("node:os");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"db-llm-fixture-"));
  configureLlmStore({dataDir:dir});
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const seen=[];
  const saved=globalThis.fetch;
  t.after(()=>{globalThis.fetch=saved;});
  globalThis.fetch=async (url,init)=>{
    assert.equal(url,endpoint+"/chat/completions");
    seen.push(JSON.parse(init.body));
    return seen.length<3 ? {ok:false,status:400,text:async()=>"unsupported"} :
      {ok:true,status:200,json:async()=>({choices:[{message:{content:'{"value":4}'}}]})};
  };
  const result=await callLlmJson({system:"test",user:"fixture",override:{baseUrl:endpoint,model:"default",apiKey:"__CLEAR__"}});
  assert.deepEqual(result.data,{value:4});
  assert.equal(result.model,"default");
  assert.equal(seen.length,3);
  assert.ok(seen[0].response_format && !seen[1].response_format);
  assert.equal(seen[1].temperature,0.2);
  assert.equal(seen[2].temperature,undefined);
  assert.equal((await fixture().ask()).ok,true);
  assert.equal(seen.length,3,"local adapters do not fall back to fetch");
});
