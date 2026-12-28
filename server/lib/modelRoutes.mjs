/**
 * One registry per service. The browser receives labels and capability flags,
 * never stored secrets. A single generation is validated and committed at once.
 */
import fs from "node:fs";
import path from "node:path";
import {isDeepStrictEqual} from "node:util";
import {createCipheriv, createDecipheriv, randomBytes} from "node:crypto";
import {chatEndpoint, getEffectiveLlmConfig, isLoopbackModel} from "./llmConfigStore.mjs";

export const engineNames = Object.freeze({
  companion:"咚豆问答", needs:"需求与引导", personalization:"偏好访谈", design:"空间设计",
  study:"资料研读", workflow:"流程执行", tools:"工具生成", planning:"行动规划",
  research:"自动研究", software:"软件构建", refine:"迭代优化", learning:"自学习推理与练习",
  projects:"项目工程", vision:"视觉识别",
  webAssistant:"网页助手", plugins:"插件生成与修复", crawler:"网页质检", themes:"主题发现",
  official:"官网识别", recommendations:"个性推荐"
});
const web = new Set(["webAssistant","plugins","crawler","themes","official","recommendations"]);
const fresh = () => ({revision:0, profiles:[], global:"auto", overrides:{}, allowCloud:false, allowPersonalCloud:false});
let current = fresh(), file = "", builtinAvailable = false, vaultKey = null, locked = false;
let lifetime = new AbortController();
export function modelRouteSignal() { return lifetime.signal; }
let apiRefresh=0;
export function modelApiRefresh() { return apiRefresh; }
function retireRoutes(refresh=false) {
  if(refresh)apiRefresh++;
  const previous = lifetime;
  lifetime = new AbortController();
  previous.abort();
}
const record = v => v && typeof v === "object" && !Array.isArray(v);
function requireThat(ok, message) {
  if (!ok) throw Object.assign(new Error(message), {routeError:true});
}
function str(value, max, message, optional=false) {
  requireThat(typeof value==="string" && (optional || value.trim()) && value.length<=max &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value), message);
  return value.trim();
}
function headers(value) {
  requireThat(record(value) && Object.keys(value).length<=12, "自定义请求头最多 12 项。");
  const out = {};
  for (const [name,raw] of Object.entries(value)) {
    requireThat(/^[a-zA-Z0-9_-]{1,64}$/.test(name) &&
      !/^(host|cookie|authorization|proxy-authorization|connection|content-length|transfer-encoding|content-type|__proto__|prototype|constructor)$/i.test(name),
      "自定义请求头名称无效或与保留字段冲突。");
    out[name] = str(raw,400,"请检查自定义请求头内容。");
  }
  return out;
}
function profile(raw, old) {
  requireThat(record(raw) && typeof raw.id==="string" && /^[a-zA-Z0-9_-]{8,64}$/.test(raw.id) &&
    !Object.hasOwn(Object.prototype,raw.id), "模型标识无效。");
  const label = str(raw.label,48,"请填写模型别名，最多 48 个字符。");
  const provider = str(raw.provider || "custom",32,"服务商无效。");
  const model = str(raw.model,120,"请填写模型名称，最多 120 个字符。");
  const baseUrl = chatEndpoint(str(raw.baseUrl,300,"请检查接口地址。"));
  requireThat(baseUrl && baseUrl.length<=300 && chatEndpoint(baseUrl)===baseUrl,
    "远程接口请使用 HTTPS，本机可使用 HTTP。地址不能含凭据、查询参数或锚点。");
  const jsonMode = raw.jsonMode ?? "auto", temperature = raw.temperature ?? null;
  requireThat(["auto","off","json_object"].includes(jsonMode) &&
    (temperature===null || (Number.isFinite(temperature) && temperature>=0 && temperature<=2)), "请检查 JSON 模式和温度。");
  const same = old && old.id===raw.id && old.baseUrl===baseUrl;
  const clear = raw.apiKey==="__CLEAR__";
  const supplied = str(raw.apiKey ?? "",4096,"模型密钥过长或包含无效字符。",true);
  const apiKey = clear ? "" : supplied || (same ? old.apiKey : "");
  const extraHeaders = clear ? {} : raw.extraHeaders!==undefined ? headers(raw.extraHeaders) : same ? old.extraHeaders : {};
  return {id:raw.id,label,provider,model,baseUrl,jsonMode,temperature,vision:raw.vision===true,apiKey,extraHeaders};
}
function validate(input, before) {
  requireThat(record(input) && Array.isArray(input.profiles) && input.profiles.length<=32 &&
    record(input.overrides), "模型配置无效，最多可保存 32 个模型。");
  const profiles = input.profiles.map(raw=>profile(raw, before.profiles.find(p=>p.id===raw?.id)));
  const ids = new Set(profiles.map(p=>p.id));
  requireThat(ids.size===profiles.length,"模型标识重复。");
  const validateTarget = target => requireThat(["builtin","legacy"].includes(target) || ids.has(target),
    "仍有引擎引用不存在的模型，请先修改分配。");
  if (input.global!=="auto") validateTarget(input.global);
  const overrides = {};
  for (const [id, target] of Object.entries(input.overrides)) {
    requireThat(Object.hasOwn(engineNames,id),"无法识别这个引擎。");
    validateTarget(target);
    overrides[id]=target;
  }
  return {revision:before.revision+1,profiles,global:input.global,overrides,
    allowCloud:input.allowCloud===true, allowPersonalCloud:input.allowPersonalCloud===true};
}

// The desktop supplies a per-installation key protected by Electron safeStorage.
// A standalone server must protect its own data directory.
function encode(state) {
  const data = Buffer.from(JSON.stringify(state));
  if (!vaultKey) return data;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",vaultKey,nonce);
  const encrypted = Buffer.concat([cipher.update(data),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),encrypted]);
}
function decode(data) {
  if (!vaultKey) return JSON.parse(data.toString("utf8"));
  const decipher = createDecipheriv("aes-256-gcm",vaultKey,data.subarray(0,12));
  decipher.setAuthTag(data.subarray(12,28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString("utf8"));
}
export function configureModelRoutes({dataDir,builtinAvailable:available=false,vaultKey:key=null,requireVault=false}) {
  file = path.resolve(dataDir, "model-routes.json");
  vaultKey = key;
  builtinAvailable = Boolean(available);
  current=fresh();
  locked = requireVault && (!Buffer.isBuffer(key) || key.length!==32);
  if (locked) { retireRoutes(true); return; }
  try {
    const data = decode(fs.readFileSync(file));
    if (!Number.isSafeInteger(data?.revision) || data.revision<1) throw Error();
    current=validate(data,{...fresh(),revision:data.revision-1});
  } catch (error) {
    // Don't overwrite an unreadable vault or accidentally re-enable legacy cloud access.
    if (error.code!=="ENOENT") locked=true;
  }
  retireRoutes(true);
}
function checkState(revision) {
  requireThat(!locked,"无法解锁模型配置。请检查系统密钥库及服务数据目录，现有文件已保留。");
  if (revision!==current.revision) throw Object.assign(Error("配置已在其他窗口更改，请刷新后重试。"),{routeError:true,status:409});
}
export function saveModelRoutes(input) {
  checkState(input?.revision);
  const next=validate(input,current);
  requireThat(file,"模型管理尚未初始化。");
  const tmp=file+"."+randomBytes(12).toString("hex")+".tmp";
  try {
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    fs.writeFileSync(tmp,encode(next),{flag:"wx",mode:0o600});
    fs.renameSync(tmp,file);
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* nothing written */ }
    requireThat(false,"无法保存模型配置。请检查服务端目录权限。原设置仍有效。");
  }
  // Saving the same registry is an explicit refresh. A provider can replace
  // its model behind the same URL and name. An actual edit to a different
  // route still leaves unaffected local measurements intact.
  const refresh=isDeepStrictEqual({...current,revision:next.revision},next);
  current=next;
  retireRoutes(refresh);
  return getModelRoutes();
}
function asConfig(p, legacy) {
  const isLocal=isLoopbackModel(p.baseUrl);
  const usable = isLocal || !!p.apiKey || Object.keys(p.extraHeaders).length>0;
  return {...legacy,...p, profileId:p.id,builtin:false,isLocal,cloud:!isLocal,usable,
    source:"profile",reason:usable?"":"请为此接口填写密钥或认证请求头。"};
}
export function previewModel({profile:raw,revision}={}) {
  checkState(revision);
  const p=profile(raw,current.profiles.find(v=>v.id===raw?.id));
  const config=asConfig(p,getEffectiveLlmConfig());
  requireThat(config.usable,config.reason);
  return config;
}
export function resolveModel(engine) {
  requireThat(Object.hasOwn(engineNames,engine),"无法识别这个引擎。");
  const legacy=getEffectiveLlmConfig();
  const ref=current.overrides[engine] ?? current.global;
  const id=ref==="auto" ? (web.has(engine) && !(engine==="webAssistant" && builtinAvailable)?"legacy":"builtin") : ref;
  let cfg;
  if (id==="builtin") {
    cfg={...legacy,provider:"builtin",profileId:id,builtin:true,vision:true,isLocal:true,cloud:false,
      baseUrl:"",apiKey:"",extraHeaders:{},model:"内置本机模型",temperature:null,jsonMode:"off",source:"builtin",
      usable:builtinAvailable,reason:builtinAvailable?"":"内置模型仅供桌面服务使用。"};
  } else if (id==="legacy") {
    cfg={...legacy,profileId:id,builtin:false,vision:false,cloud:!legacy.isLocal,
      reason:legacy.usable?"":"原网页接口尚未配置。"};
  } else cfg=asConfig(current.profiles.find(p=>p.id===id),legacy);
  let reason=cfg.reason;
  if (locked) reason="无法解锁模型配置。";
  else if (engine==="vision" && !cfg.vision) reason="请选择支持图片输入的模型。";
  else if (cfg.cloud && (ref!=="auto" || current.revision>0) && !current.allowCloud) reason="未允许云端推理。";
  else if (engine==="recommendations" && cfg.cloud && (!current.allowCloud || !current.allowPersonalCloud)) reason="未授权云端个性推荐，使用本地规则。";
  return {...cfg, revision:current.revision, usable:cfg.usable && !reason, reason};
}
export function getModelRoutes() {
  checkState(current.revision);
  const legacy=getEffectiveLlmConfig();
  const profiles=current.profiles.map(({apiKey,extraHeaders,...p})=>({...p,hasKey:!!apiKey,hasExtraHeaders:Object.keys(extraHeaders).length>0}));
  const engines=Object.entries(engineNames).map(([id,label])=>{
    const {profileId,usable,reason}=resolveModel(id);
    return {id,label,group:web.has(id)?"web":"desktop",effective:profileId,usable,reason};
  });
  return {...current,overrides:{...current.overrides},profiles,engines,builtinAvailable,
    legacy:{configured:legacy.usable,model:legacy.model,isLocal:legacy.isLocal}};
}
