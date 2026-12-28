import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {randomBytes} from "node:crypto";
import {configureLlmStore,setLlmConfig} from "../lib/llmConfigStore.mjs";
import {configureModelRoutes,saveModelRoutes,getModelRoutes,resolveModel,previewModel} from "../lib/modelRoutes.mjs";

const local={id:"local-text",label:"Demo A",baseUrl:"http://127.0.0.1:11434/v1",model:"local"};
const cloud={id:"cloud-demo",label:"Demo B",baseUrl:"https://mock.example.invalid/v1",model:"demo-b",
  vision:true,apiKey:"synthetic-value",extraHeaders:{"X-Client":"synthetic-header"}};
function fixture(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),"models-test-"));
  const vaultKey=randomBytes(32);
  const options={dataDir,builtinAvailable:true,vaultKey,requireVault:true};
  configureLlmStore({dataDir});
  configureModelRoutes(options);
  t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
  const input={profiles:[local,cloud],global:local.id,overrides:{},revision:0};
  return {input,options,file:path.join(dataDir,"model-routes.json")};
}
test("Defaults preserve local desktop behavior and configured legacy web processing",t=>{
  const {input}=fixture(t);
  setLlmConfig(cloud);
  assert.equal(getModelRoutes().engines.length,20);
  for(const name of ["companion","needs","webAssistant","vision"])assert.ok(resolveModel(name).builtin);
  assert.equal(resolveModel("crawler").model,cloud.model);
  assert.equal(resolveModel("recommendations").usable,false);
  saveModelRoutes({...input,global:"auto",allowCloud:false});
  assert.equal(resolveModel("crawler").usable,false);
});
test("Global changes keep overrides. Removing the override makes the next call inherit",t=>{
  const {input}=fixture(t);
  const one=saveModelRoutes({...input,overrides:{study:cloud.id,needs:"builtin"},allowCloud:true});
  assert.equal(resolveModel("companion").model,local.model);
  assert.equal(resolveModel("vision").usable,false);
  assert.equal(resolveModel("study").model,cloud.model);
  const two=saveModelRoutes({...one,global:cloud.id});
  assert.equal(resolveModel("vision").usable,true);
  assert.equal(resolveModel("needs").builtin,true);
  assert.equal(resolveModel("recommendations").usable,false);
  saveModelRoutes({...two,overrides:{},allowPersonalCloud:true});
  assert.ok(getModelRoutes().engines.every(e=>e.usable&&e.effective===cloud.id));
});
test("Credentials are scoped by profile and endpoint. Test proposals never mutate the registry",t=>{
  const {input}=fixture(t);
  const view=saveModelRoutes(input);
  assert.doesNotMatch(JSON.stringify(view),/synthetic-/);
  const alt={...view.profiles[1],baseUrl:cloud.baseUrl+"/new"};
  assert.throws(()=>previewModel({revision:1,profile:alt}),/密钥/);
  const preview=previewModel({revision:1,profile:{...alt,apiKey:"second"}});
  assert.deepEqual(preview.extraHeaders,{});
  assert.equal(preview.apiKey,"second");
  assert.deepEqual(getModelRoutes(),view);
  assert.equal(previewModel({revision:1,profile:{...view.profiles[1],model:"new"}}).apiKey,cloud.apiKey);
  const updated=saveModelRoutes({...view,profiles:[local,alt],global:alt.id,allowCloud:true});
  assert.equal(updated.profiles[1].hasKey,false);
  assert.equal(updated.profiles[1].hasExtraHeaders,false);
  assert.equal(resolveModel("companion").usable,false);
});
test("Reject malformed profiles, stale versions, unknown engines and dangling overrides atomically",t=>{
  const {input}=fixture(t);
  const first=saveModelRoutes({...input,overrides:{study:cloud.id}});
  const invalid=[input,{...first,profiles:[local]},{...first,profiles:[local,local]},
    {...first,global:"missing"},{...first,overrides:{other:"builtin"}},
    ...["https://user@example.invalid","http://fake.invalid","file:///test","https://example.invalid?test=token"].map(baseUrl=>
      ({...first,profiles:[{...local,baseUrl},cloud]})),
    {...first,profiles:[{...local,extraHeaders:{Host:"fake"}},cloud]}];
  for(const bad of invalid) assert.throws(()=>saveModelRoutes(bad));
  assert.deepEqual(getModelRoutes(),first);
});
test("Protected settings survive restart and fail closed with the wrong key",t=>{
  const {input,options,file}=fixture(t);
  const view=saveModelRoutes({...input,global:cloud.id,allowCloud:true});
  const bytes=fs.readFileSync(file);
  assert.equal(bytes.includes(cloud.apiKey),false);
  configureModelRoutes({...options,vaultKey:randomBytes(32)});
  assert.throws(()=>getModelRoutes(),/解锁/);
  assert.throws(()=>saveModelRoutes(input),/解锁/);
  assert.equal(resolveModel("companion").usable,false);
  assert.deepEqual(fs.readFileSync(file),bytes);
  configureModelRoutes(options);
  assert.deepEqual(getModelRoutes(),view);
  assert.equal(resolveModel("companion").apiKey,cloud.apiKey);
  saveModelRoutes({...view,profiles:[local,{...view.profiles[1],apiKey:"__CLEAR__"}]});
  configureModelRoutes(options);
  assert.equal(resolveModel("companion").apiKey,"");
  assert.deepEqual(resolveModel("companion").extraHeaders,{});
});
