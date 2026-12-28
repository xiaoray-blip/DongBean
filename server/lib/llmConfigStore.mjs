/**
 * 运行时大模型配置：可由应用通过 /api/v1/llm/config 设置，落盘到 BROWSE_DATA_DIR/llm-config.json。
 * 读取优先级：运行时配置 > 环境变量(OPENAI_COMPAT_ 系列 / BROWSE_CRAWL_ 系列) > 内置默认。
 * 厂商无关：只认 OpenAI 兼容 /chat/completions；jsonMode 自适应不支持 response_format 的端点。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data");
let configFilePath = path.join(DEFAULT_DATA_DIR, "llm-config.json");

/** @type {object | null} */
let runtime = null;
let lifetime = new AbortController();
export function legacyModelSignal() { return lifetime.signal; }
function retireLegacy() {
  const previous = lifetime;
  lifetime = new AbortController();
  previous.abort();
}

/** 服务商预设：选了自动填 baseUrl / 默认模型。前端也会引用同一份语义。 */
export const LLM_PROVIDER_PRESETS = {
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o-mini", jsonMode: "auto", needsKey: true },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", jsonMode: "auto", needsKey: true },
  kimi: { label: "Kimi 月之暗面", baseUrl: "https://api.moonshot.cn/v1", defaultModel: "moonshot-v1-8k", jsonMode: "auto", needsKey: true },
  zhipu: { label: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", defaultModel: "glm-4-flash", jsonMode: "auto", needsKey: true },
  qwen: { label: "通义千问", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen-plus", jsonMode: "auto", needsKey: true },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", defaultModel: "", jsonMode: "auto", needsKey: true },
  ollama: { label: "Ollama 本地", baseUrl: "http://127.0.0.1:11434/v1", defaultModel: "llama3.1", jsonMode: "off", needsKey: false },
  azure: { label: "Azure / 自定义头", baseUrl: "", defaultModel: "", jsonMode: "auto", needsKey: true },
  custom: { label: "自定义", baseUrl: "", defaultModel: "", jsonMode: "auto", needsKey: true }
};

const JSON_MODES = new Set(["auto", "json_object", "off"]);
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-4o-mini";
const DEFAULT_QUALITY_MIN = 0.35;

export function configureLlmStore(opts = {}) {
  const dir = opts.dataDir ? path.resolve(opts.dataDir) : DEFAULT_DATA_DIR;
  configFilePath = path.join(dir, "llm-config.json");
  runtime = null;
  retireLegacy();
}

// Only reuse credentials for the same normalized API endpoint, including its path.
export function chatEndpoint(value) {
  try {
    const u = new URL(String(value).trim());
    if (u.username || u.password || /[?#]/.test(u.href)) return "";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))) return "";
    u.pathname = u.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "").replace(/\/+$/, "");
    return u.href.replace(/\/+$/, "");
  } catch { return ""; }
}
export function isLoopbackModel(value) {
  const endpoint = chatEndpoint(value);
  return !!endpoint && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(endpoint).hostname);
}
const envBase = () => process.env.OPENAI_COMPAT_BASE_URL?.trim() || DEFAULT_BASE_URL;

function emptyConfig() {
  return {
    provider: "",
    baseUrl: "",
    apiKey: "",
    model: "",
    jsonMode: "auto",
    temperature: null,
    extraHeaders: {},
    crawlEvalEnabled: null,
    qualityMin: null
  };
}

function load() {
  if (runtime) return runtime;
  runtime = emptyConfig();
  try {
    const raw = fs.readFileSync(configFilePath, "utf8");
    const data = JSON.parse(raw);
    if (data && typeof data === "object") {
      runtime = { ...emptyConfig(), ...data };
      // Legacy settings without an explicit target must be authorized again.
      if (!data.credentialEndpoint) { runtime.apiKey = ""; runtime.extraHeaders = {}; }
      if (!data.extraHeaders || typeof data.extraHeaders !== "object") runtime.extraHeaders = {};
    }
  } catch {
    /* 无文件即空配置，走 env 兜底 */
  }
  return runtime;
}

function persist() {
  try {
    fs.mkdirSync(path.dirname(configFilePath), { recursive: true });
    const tmp = `${configFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(runtime, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, configFilePath);
    try {
      fs.chmodSync(configFilePath, 0o600);
    } catch {
      /* Windows 等不支持 chmod，忽略 */
    }
  } catch {
    /* 写失败不影响运行（仅内存生效） */
  }
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, Number(n)));
}

function envNumber(name) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) ? n : null;
}

/** 合并 运行时 > env > 默认，得到实际生效配置（含明文 apiKey，仅服务端内部使用）。 */
export function getEffectiveLlmConfig() {
  const r = load();
  const baseUrl =
    (r.baseUrl || process.env.OPENAI_COMPAT_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/$/, "");
  const endpoint = chatEndpoint(baseUrl);
  const own = endpoint && r.credentialEndpoint === endpoint;
  const envKey = !r.disableEnvKey && endpoint && endpoint === chatEndpoint(envBase()) ? process.env.OPENAI_COMPAT_API_KEY?.trim() : "";
  const apiKey = (own && r.apiKey) || envKey || "";
  const model = r.model || process.env.OPENAI_COMPAT_MODEL?.trim() || DEFAULT_MODEL;
  const jsonMode = JSON_MODES.has(r.jsonMode) ? r.jsonMode : "auto";
  const temperature = typeof r.temperature === "number" && Number.isFinite(r.temperature) ? r.temperature : null;
  const extraHeaders = own && r.extraHeaders && typeof r.extraHeaders === "object" ? r.extraHeaders : {};
  // 爬虫质检默认 ON：避免无主题站污染池子。用户可显式 false 关掉省 token。
  const crawlEvalEnabled =
    typeof r.crawlEvalEnabled === "boolean"
      ? r.crawlEvalEnabled
      : process.env.BROWSE_CRAWL_LLM_EVAL === "0"
        ? false
        : true;
  const qualityMin =
    typeof r.qualityMin === "number"
      ? clamp(r.qualityMin, 0, 1)
      : (() => {
          const v = envNumber("BROWSE_CRAWL_QUALITY_MIN");
          return v === null ? DEFAULT_QUALITY_MIN : clamp(v, 0, 1);
        })();

  // 本地端点（Ollama 等）可无 key；其余以 apiKey 是否存在判断"已配置"。
  const isLocal = isLoopbackModel(baseUrl);
  const source = own && r.apiKey ? "runtime" : envKey ? "env" : "none";

  return {
    provider: r.provider || "",
    baseUrl,
    apiKey,
    model,
    jsonMode,
    temperature,
    extraHeaders,
    crawlEvalEnabled,
    qualityMin,
    isLocal,
    source,
    usable: !!endpoint && (Boolean(apiKey) || isLocal)
  };
}

function maskKey(k) {
  if (!k) return "";
  if (k.length <= 8) return `…${k.slice(-2)}`;
  return `${k.slice(0, 3)}…${k.slice(-4)}`;
}

/** 给 GET /llm/config 用：绝不回传明文 key。 */
export function getLlmConfigMasked() {
  const c = getEffectiveLlmConfig();
  return {
    ok: true,
    configured: c.usable,
    source: c.source,
    provider: c.provider,
    baseUrl: c.baseUrl,
    model: c.model,
    apiKeyMasked: maskKey(c.apiKey),
    jsonMode: c.jsonMode,
    temperature: c.temperature,
    hasExtraHeaders: Object.keys(c.extraHeaders).length > 0,
    crawlEvalEnabled: c.crawlEvalEnabled,
    qualityMin: c.qualityMin
  };
}

function sanitizeHeaders(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  for (const [k, v] of Object.entries(input).slice(0, 12)) {
    const key = String(k).trim().slice(0, 64);
    if (key && typeof v === "string") out[key] = v.slice(0, 400);
  }
  return out;
}

/**
 * 应用一组补丁并落盘。apiKey 规则：同一地址留空/省略=保持不变；"__CLEAR__"=清除。
 * @param {object} patch
 */
export function setLlmConfig(patch = {}) {
  const r = load();
  const prevEndpoint = chatEndpoint(r.baseUrl || envBase());
  if (typeof patch.provider === "string") r.provider = patch.provider.trim().slice(0, 32);
  if (typeof patch.baseUrl === "string") r.baseUrl = patch.baseUrl.trim();
  const nextEndpoint = chatEndpoint(r.baseUrl || envBase());
  if (!nextEndpoint || prevEndpoint !== nextEndpoint || r.credentialEndpoint !== nextEndpoint) {
    r.apiKey = ""; r.extraHeaders = {};
  }
  r.credentialEndpoint = nextEndpoint;
  if (typeof patch.model === "string") r.model = patch.model.trim().slice(0, 120);
  if (typeof patch.jsonMode === "string" && JSON_MODES.has(patch.jsonMode)) r.jsonMode = patch.jsonMode;

  if (patch.temperature === null) r.temperature = null;
  else if (typeof patch.temperature === "number" && Number.isFinite(patch.temperature)) {
    r.temperature = clamp(patch.temperature, 0, 2);
  }

  if (patch.extraHeaders !== undefined) r.extraHeaders = sanitizeHeaders(patch.extraHeaders);
  if (typeof patch.crawlEvalEnabled === "boolean") r.crawlEvalEnabled = patch.crawlEvalEnabled;
  if (typeof patch.qualityMin === "number" && Number.isFinite(patch.qualityMin)) {
    r.qualityMin = clamp(patch.qualityMin, 0, 1);
  }

  if (patch.apiKey === "__CLEAR__") { r.apiKey = ""; r.extraHeaders = {}; r.disableEnvKey = true; }
  else if (nextEndpoint && typeof patch.apiKey === "string" && patch.apiKey.trim()) r.apiKey = patch.apiKey.trim();
  // 同一接口可复用本地设置，不为无效目标存储凭据。
  if (!nextEndpoint) { r.apiKey = ""; r.extraHeaders = {}; }

  runtime = r;
  retireLegacy();
  persist();
  return getLlmConfigMasked();
}
