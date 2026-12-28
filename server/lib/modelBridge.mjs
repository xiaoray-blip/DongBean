// Dedicated, private parent/child messages. No HTTP endpoint can invoke a desktop operation.
import {createHmac,randomBytes,randomUUID} from "node:crypto";
import {engineNames,resolveModel,configureModelRoutes,modelRouteSignal,modelApiRefresh} from "./modelRoutes.mjs";
import {legacyModelSignal} from "./llmConfigStore.mjs";
import {callModelText,registerBuiltin} from "./llmClient.mjs";

// Per-process opaque binding, including legacy settings not covered by the
// registry revision. No credentials or fingerprint cross the renderer API.
const generationKey=randomBytes(32);
const versions=new Map();
function versionOf(engine,config){
  const stamp=createHmac("sha256",generationKey).update(JSON.stringify([
    engine,config.profileId,config.model,config.baseUrl,config.provider,config.temperature,config.jsonMode,
    config.apiKey,config.extraHeaders,config.vision,config.timeoutMs,config.cloud,config.builtin,
    config.usable,config.reason,config.builtin?null:modelApiRefresh()
  ])).digest("hex");
  const prior=versions.get(engine);
  if(prior?.stamp===stamp)return prior.id;
  const id=randomUUID();
  versions.set(engine,{id,stamp});
  return id;
}

// Observe each committed edit, including A -> B -> A between two inspections.
// At most one opaque stamp per engine stays here. Unrelated assignments leave
// local caches intact. Grants and in-flight requests still bind the full revision.
function watch(read){
  read().addEventListener("abort",()=>{
    watch(read);
    for(const engine of versions.keys()){
      try{
        const config=resolveModel(engine);
        if(read===legacyModelSignal&&config.profileId==="legacy")versions.delete(engine);
        else versionOf(engine,config);
      }catch{versions.delete(engine)}
    }
  },{once:true});
}
watch(modelRouteSignal);
watch(legacyModelSignal);

function describe(engine) {
  const config=resolveModel(engine);
  const {revision,profileId,model,baseUrl,cloud,builtin,usable,reason}=config;
  const assessmentId=versionOf(engine,config);
  const generation=createHmac("sha256",generationKey).update(JSON.stringify([
    engine,revision,assessmentId,versions.get(engine).stamp
  ])).digest("hex");
  return {revision,profileId,model,baseUrl,cloud,builtin,usable,reason,generation,assessmentId,label:engineNames[engine]};
}
function failure(err) {
  const code=String(err?.message||"");
  const http=/^llm_http_(\d{3})$/.exec(code);
  if (http) return "模型服务返回 HTTP "+http[1]+"，请检查接口、密钥与模型名称。";
  return ({llm_timeout:"模型调用超时。",llm_vision_unsupported:"所选模型不支持图像。",
    llm_network_error:"无法连接模型服务。",llm_empty_response:"模型没有返回内容。"})[code] || "模型调用未完成，请核对模型分配或重新测试。";
}
export function connectDesktop(dataDir, pipe=process) {
  const active=new Map(), native=new Map();
  let ready=false;
  const send=message=>{
    if (!pipe.connected) return false;
    try { pipe.send(message,()=>{}); return true; } catch { return false; }
  };
  const reply=(id,result)=>send({type:"model:result",id,...result});
  function builtin({system,user,signal},engine) {
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const id=randomUUID();
      function cancel(){
        send({type:"model:cancel-native",id});
        settle(null);
      }
      function settle(text){
        native.delete(id);
        signal.removeEventListener("abort",cancel);
        if (typeof text==="string" && text.trim()) resolve(text);
        else reject(Error("llm_builtin_unavailable"));
      }
      native.set(id,settle);
      signal.addEventListener("abort",cancel,{once:true});
      if (!send({type:"model:native",id,system,user,engine})) settle(null);
    });
  }
  function message(m) {
    if (!m || !pipe.connected) return;
    if (m.type==="model:init" && !ready) {
      versions.clear();
      const vaultKey=typeof m.key==="string" && /^[0-9a-f]{64}$/.test(m.key) ? Buffer.from(m.key,"hex") : null;
      configureModelRoutes({dataDir,builtinAvailable:true,vaultKey,requireVault:true});
      registerBuiltin(builtin);
      ready=true;
      send({type:"model:ready"});
      return;
    }
    if (!ready || typeof m.id!=="string") return;
    if (m.type==="model:native-result") { native.get(m.id)?.(m.text); return; }
    if (m.type==="model:cancel") { active.get(m.id)?.abort(); return; }
    if (!Object.hasOwn(engineNames,m.engine)) return;
    if (m.type==="model:inspect") {
      reply(m.id,{route:describe(m.engine)});
      return;
    }
    if (m.type!=="model:run" || active.has(m.id)) return;
    const config=resolveModel(m.engine);
    if (config.builtin || !config.usable || JSON.stringify(describe(m.engine))!==m.confirmed) {
      reply(m.id,{error:"模型配置已改变，请重新发起请求。"});
      return;
    }
    const controller=new AbortController();
    active.set(m.id,controller);
    callModelText({config,engine:m.engine,system:m.system,user:m.user,imageUrl:m.imageUrl,signal:controller.signal})
      .then(text=>reply(m.id,{text}), err=>reply(m.id,{error:failure(err)}))
      .finally(()=>active.delete(m.id));
  }
  pipe.on("message",message);
  send({type:"model:hello"});
  pipe.once("disconnect",()=>{
    versions.clear();
    pipe.off("message",message);
    for (const job of active.values()) job.abort();
    for (const settle of native.values()) settle(null);
    registerBuiltin(null);
    configureModelRoutes({dataDir,requireVault:true});
  });
}
