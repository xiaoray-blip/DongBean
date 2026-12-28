/** Server-side chat transport. A route is resolved once per inference, including retries. */

import { getEffectiveLlmConfig, chatEndpoint, isLoopbackModel, legacyModelSignal } from "./llmConfigStore.mjs";
import { runLocalJson } from "./adapterSwitch.mjs";
import { resolveModel, modelRouteSignal } from "./modelRoutes.mjs";
import { fitWebInput, usesWebMemory } from "./webMemory.mjs";

let builtin;
export function registerBuiltin(fn) {
  if (fn != null && typeof fn !== "function") throw new TypeError("Invalid builtin inference handler");
  builtin = fn ?? undefined;
}

function available(config) {
  return Boolean(config?.usable && (!config.builtin || builtin));
}

// A settings change can arrive while a request is awaiting a provider. Do not
// retry with revoked credentials or return an earlier model's late answer.
function currentRoute(engine, snapshot) {
  const current = resolveModel(engine);
  return available(current) && current.revision === snapshot.revision &&
    current.profileId === snapshot.profileId && current.model === snapshot.model &&
    current.baseUrl === snapshot.baseUrl && current.apiKey === snapshot.apiKey &&
    current.provider === snapshot.provider && current.temperature === snapshot.temperature &&
    current.jsonMode === snapshot.jsonMode && current.vision === snapshot.vision &&
    JSON.stringify(current.extraHeaders) === JSON.stringify(snapshot.extraHeaders);
}

async function sendManaged(engine, cfg, body, timeoutMs, signal) {
  const changed = { ok: false, error: "llm_route_changed" };
  if (!currentRoute(engine, cfg)) return changed;
  const owners = [modelRouteSignal()];
  if (cfg.profileId === "legacy") owners.push(legacyModelSignal());
  const active = AbortSignal.any(signal ? [...owners, signal] : owners);
  try {
    const response = await (cfg.builtin
      ? postBuiltin(cfg, body, timeoutMs, active, engine)
      : postChat(cfg, body, timeoutMs, active));
    return !active.aborted && currentRoute(engine, cfg) ? response : changed;
  } catch (error) {
    if (owners.some(owner => owner.aborted)) return changed;
    throw error;
  }
}

export function llmConfigured(engine) {
  return available(engine === undefined ? getEffectiveLlmConfig() : resolveModel(engine));
}

export function normalizeChatBaseUrl(raw) {
  let s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return "";
  s = s.replace(/\/+$/, "");
  s = s.replace(/\/chat\/completions$/i, "");
  return s.replace(/\/+$/, "");
}

function extractUpstreamErrorDetail(rawText) {
  const s = typeof rawText === "string" ? rawText.trim() : "";
  if (!s) return "";
  try {
    const j = JSON.parse(s);
    const msg =
      j?.error?.message ||
      (typeof j?.error === "string" ? j.error : "") ||
      j?.message ||
      j?.detail ||
      "";
    if (typeof msg === "string" && msg.trim()) return msg.trim().slice(0, 180);
  } catch {
    /* plain text body */
  }
  return s.replace(/\s+/g, " ").slice(0, 140);
}

function extractMessageContent(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

// Bound decoded transport bytes. A partial JSON document is never accepted.
// A reader may ignore AbortSignal, or its cancellation promise may stall.
const maxProviderBytes = 16 * 1024 * 1024;
function discard(reader) {
  try { Promise.resolve(reader?.cancel()).catch(() => {}); } catch { /* already closed */ }
}
export async function fetchWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  init.signal?.throwIfAborted();
  init.signal?.addEventListener("abort", cancel, { once: true });
  const deadline = performance.now() + timeoutMs;
  const timeout = setTimeout(cancel, timeoutMs);
  let reader, stop;
  const stopped = new Promise((_, reject) => {
    stop = () => {
      reject(controller.signal.reason);
      discard(reader);
      reader = undefined;
    };
    controller.signal.addEventListener("abort", stop, { once: true });
  });
  function check() {
    if (performance.now() >= deadline) cancel();
    controller.signal.throwIfAborted();
  }
  async function text(response) {
    if (!response.body) {
      // Existing in-memory transports may supply only json() / text().
      const body = response.ok ? JSON.stringify(await response.json()) : await response.text();
      if (Buffer.byteLength(body) > maxProviderBytes) throw Error("llm_response_too_large");
      return body;
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0, body = "";
    for (;;) {
      check();
      const { done, value } = await reader.read();
      check();
      if (done) {
        reader.releaseLock();
        reader = undefined;
        return body + decoder.decode();
      }
      bytes += value.byteLength;
      if (bytes > maxProviderBytes) throw Error("llm_response_too_large");
      body += decoder.decode(value, { stream: true });
    }
  }
  async function transfer() {
    const response = await fetch(url, { ...init, signal: controller.signal, redirect: "error" });
    if (controller.signal.aborted || performance.now() >= deadline) discard(response.body);
    check();
    if (!response.ok) {
      let errorDetail = "";
      try {
        const bodyText = await text(response);
        errorDetail = extractUpstreamErrorDetail(bodyText);
      } catch (error) {
        check();
        if (error?.message === "llm_response_too_large") throw error;
      }
      return { ok: false, status: response.status, payload: null, errorDetail };
    }
    const payload = JSON.parse(await text(response));
    return { ok: true, status: response.status, payload, errorDetail: "" };
  }
  try {
    const result = await Promise.race([transfer(), stopped]);
    check();
    return result;
  } finally {
    clearTimeout(timeout);
    init.signal?.removeEventListener("abort", cancel);
    controller.signal.removeEventListener("abort", stop);
    discard(reader);
  }
}

/** 宽松解析模型返回的 JSON：先直解，失败再截取首个 {...} 块。 */
export function parseJsonContent(content) {
  const raw = typeof content === "string" ? content.trim().slice(0, 20_000) : "";
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function buildHeaders(cfg) {
  const headers = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  for (const [k, v] of Object.entries(cfg.extraHeaders || {})) {
    if (k && !/^(host|cookie|proxy-authorization|connection|content-length|transfer-encoding)$/i.test(k.trim()) && typeof v === "string") headers[k] = v;
  }
  return headers;
}

async function postChat(cfg, body, timeoutMs, signal) {
  const base = chatEndpoint(cfg.baseUrl);
  if (!base) return { ok: false, error: "llm_invalid_endpoint" };
  return fetchWithTimeout(
    `${base}/chat/completions`,
    { method: "POST", signal, headers: buildHeaders(cfg), body: JSON.stringify(body) },
    timeoutMs
  );
}

// Only a scoped, authenticated web inference can identify its engine to the
// native runtime. Tests, background work and other callers get no such grant.
async function postBuiltin(_cfg, body, timeoutMs, signal, engine) {
  if (!builtin) return { ok: false, error: "llm_builtin_unavailable" };
  const deadline = new AbortController();
  const active = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  const timer = setTimeout(() => deadline.abort(), timeoutMs);
  let aborted;
  try {
    active.throwIfAborted();
    const stopped = new Promise((_, reject) => {
      aborted = () => reject(active.reason);
      active.addEventListener("abort", aborted, { once: true });
    });
    const eligible = usesWebMemory(engine);
    const user = body.messages[1].content;
    const task = builtin({
      system: body.messages[0].content,
      user: eligible ? fitWebInput(user) : user,
      signal: active
    }, eligible ? engine : undefined);
    const text = await Promise.race([task, stopped]);
    active.throwIfAborted();
    if (typeof text !== "string" || !text.trim()) return { ok: false, error: "llm_empty_response" };
    return { ok: true, payload: { choices: [{ message: { content: text } }] } };
  } catch {
    return { ok: false, error: signal?.aborted ? "llm_cancelled" : active.aborted ? "llm_timeout" : "llm_builtin_unavailable" };
  } finally {
    clearTimeout(timer);
    if (aborted) active.removeEventListener("abort", aborted);
  }
}

function unavailable(config) {
  if (config?.builtin && !builtin) return "llm_builtin_unavailable";
  return "llm_not_configured";
}

// Plain text deliberately bypasses JSON mode, including for profiles configured for
// structured responses. "config" is an internal, fully resolved test profile only.
export async function callModelText({ engine, system, user, imageUrl, signal, config, timeoutMs = 120_000 }) {
  signal?.throwIfAborted();
  const cfg = config ?? resolveModel(engine);
  if (!available(cfg)) throw Error(unavailable(cfg));
  if (!cfg.builtin && !cfg.model?.trim()) throw Error("llm_invalid_model");
  const text = typeof user === "string" ? user : JSON.stringify(user ?? {});
  let content = text;
  if (imageUrl !== undefined) {
    if (!cfg.vision) throw Error("llm_vision_unsupported");
    if (cfg.builtin) throw Error("llm_builtin_vision_requires_desktop");
    if (typeof imageUrl !== "string" || imageUrl.length > 8_000_000 ||
        !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(imageUrl)) throw Error("llm_invalid_image");
    content = [{ type: "text", text }, { type: "image_url", image_url: { url: imageUrl } }];
  }
  const messages = [
    { role: "system", content: String(system ?? "") },
    { role: "user", content }
  ];
  const body = { model: cfg.model, messages, ...(Number.isFinite(cfg.temperature) ? {temperature:cfg.temperature} : {}) };
  const limit = Math.max(1, Math.min(210_000, Number(timeoutMs) || 120_000));
  // A settings-page connection check uses an explicit preview, never the
  // active chat route. Retire a pending preview on registry replacement too.
  const preview = engine === undefined ? modelRouteSignal() : undefined;
  let result;
  try {
    result = preview
      ? await (cfg.builtin ? postBuiltin : postChat)(cfg, body, limit, signal ? AbortSignal.any([signal, preview]) : preview)
      : await sendManaged(engine, cfg, body, limit, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (preview?.aborted) throw Error("llm_route_changed");
    if (error?.message === "llm_response_too_large") throw error;
    throw Error(error?.name === "AbortError" ? "llm_timeout" : "llm_network_error");
  }
  signal?.throwIfAborted();
  if (preview?.aborted) throw Error("llm_route_changed");
  if (!result.ok) throw Error(result.error || "llm_http_" + result.status);
  const answer = extractMessageContent(result.payload).trim();
  if (!answer) throw Error("llm_empty_response");
  return answer;
}

/**
 * 通用「要 JSON」的一次性调用。返回 { ok, data, jsonModeUsed } 或 { ok:false, error }。
 * jsonMode: "auto"(默认, 先带 response_format 失败自动去掉重试) | "json_object" | "off"。
 * opts.override 可临时覆盖 {baseUrl,apiKey,model,jsonMode,temperature,extraHeaders}（用于"测试后保存"）。
 * opts.allowPlainTextFallback 为 true 时，若模型返回非 JSON 纯文本，不报错而是返回 { ok:true, data:null, rawContent, fallbackText:true }。
 * opts.adapterSwitch 为显式注入的本机预加载模型句柄。此分支不读取网络配置、不回落到云端。
 * @param {{ engine?: string, system: string, user: unknown, adapterSwitch?: object, timeoutMs?: number, temperature?: number, model?: string, jsonMode?: string, override?: object, allowPlainTextFallback?: boolean, signal?: AbortSignal }} opts
 */
export async function callLlmJson(opts) {
  if (Object.hasOwn(opts, "adapterSwitch")) {
    return runLocalJson(opts, (model, signal, send) =>
      requestJson({ ...opts, signal }, { model, usable: true, jsonMode: "auto" }, send));
  }
  if (opts.engine !== undefined) {
    // Never mix a managed route with temporary credentials from the legacy test form.
    if (opts.override !== undefined || opts.model !== undefined) return { ok: false, error: "llm_invalid_override" };
    const cfg = resolveModel(opts.engine);
    if (!available(cfg)) return { ok: false, error: unavailable(cfg) };
    return requestJson(opts, cfg, sendManaged.bind(null, opts.engine));
  }
  const base = getEffectiveLlmConfig();
  const cfg = opts.override ? { ...base, ...normalizeOverride(opts.override, base) } : base;
  const owner = legacyModelSignal();
  const signal = opts.signal ? AbortSignal.any([opts.signal, owner]) : owner;
  const response = await requestJson({ ...opts, signal }, cfg, postChat);
  return owner.aborted ? { ok: false, error: "llm_route_changed" } : response;
}

async function requestJson(opts, cfg, send) {
  if (!cfg.usable) return { ok: false, error: "llm_not_configured" };

  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || 12_000);
  const temperature = cfg.source==="profile" && Number.isFinite(cfg.temperature) ? cfg.temperature :
    Number.isFinite(Number(opts.temperature))
      ? Number(opts.temperature)
      : typeof cfg.temperature === "number"
        ? cfg.temperature
        : 0.2;
  const model = opts.model?.trim() || cfg.model;
  const jsonMode = cfg.builtin ? "off" : opts.jsonMode || cfg.jsonMode || "auto";

  const messages = [
    { role: "system", content: String(opts.system || "") },
    { role: "user", content: typeof opts.user === "string" ? opts.user : JSON.stringify(opts.user ?? {}) }
  ];
  const baseBody = { model, temperature, messages };
  const wantJsonFormat = jsonMode === "json_object" || jsonMode === "auto";

  let res;
  let usedFormat = wantJsonFormat;
  const deadline = performance.now() + timeoutMs;
  const attempt = body => {
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) throw new DOMException("Timed out", "AbortError");
    return send(cfg, body, remaining, opts.signal);
  };
  try {
    res = await attempt(wantJsonFormat ? { ...baseBody, response_format: { type: "json_object" } } : baseBody);
    // auto 模式：端点不支持 response_format（多以 400/422 返回）时，去掉重试一次
    if (!res.ok && jsonMode === "auto" && (res.status === 400 || res.status === 422)) {
      usedFormat = false;
      res = await attempt(baseBody);
    }
    // 推理模型（如 deepseek-reasoner / o1 / o3）可能拒绝 temperature 参数，再去掉 temperature 重试一次
    if (!res.ok && (res.status === 400 || res.status === 422)) {
      usedFormat = false;
      res = await attempt({ model, messages });
    }
  } catch (e) {
    if (opts.signal?.aborted) return { ok: false, error: "llm_cancelled" };
    if (e?.message === "llm_response_too_large") return { ok: false, error: e.message };
    return { ok: false, error: e?.name === "AbortError" ? "llm_timeout" : "llm_network_error" };
  }
  if (opts.signal?.aborted) return { ok: false, error: "llm_cancelled" };
  if (!res.ok) {
    if (res.error) return { ok: false, error: res.error };
    // Do not echo provider error bodies to managed routes (can contain inputs or secrets).
    const detail = opts.engine === undefined && res.errorDetail ? `: ${res.errorDetail}` : "";
    return { ok: false, error: `llm_http_${res.status}${detail}` };
  }

  const rawContent = extractMessageContent(res.payload).trim();
  const parsed = parseJsonContent(rawContent);
  if (!parsed) {
    if (opts.allowPlainTextFallback && rawContent) {
      return {
        ok: true,
        data: null,
        rawContent,
        fallbackText: true,
        jsonModeUsed: usedFormat ? "json_object" : "off",
        model
      };
    }
    return { ok: false, error: "llm_invalid_json" };
  }
  return { ok: true, data: parsed, rawContent, jsonModeUsed: usedFormat ? "json_object" : "off", model };
}

function normalizeOverride(o, base) {
  const out = {};
  if (Object.hasOwn(o, "baseUrl")) out.baseUrl = chatEndpoint(o.baseUrl);
  const endpoint = chatEndpoint(out.baseUrl ?? base.baseUrl);
  if (!endpoint || endpoint !== chatEndpoint(base.baseUrl)) {
    out.apiKey = "";
    out.extraHeaders = {};
  }
  if (typeof o.model === "string" && o.model.trim()) out.model = o.model.trim();
  if (typeof o.jsonMode === "string") out.jsonMode = o.jsonMode;
  if (typeof o.temperature === "number") out.temperature = o.temperature;
  if (o.extraHeaders && typeof o.extraHeaders === "object") out.extraHeaders = o.extraHeaders;
  // apiKey："__CLEAR__"=不带 key 测试；同一接口省略=沿用已存 key；有值=用临时 key
  if (o.apiKey === "__CLEAR__") { out.apiKey = ""; out.extraHeaders = {}; }
  else if (typeof o.apiKey === "string" && o.apiKey.trim()) out.apiKey = o.apiKey.trim();
  const apiKey = "apiKey" in out ? out.apiKey : base.apiKey;
  const baseUrl = out.baseUrl ?? base.baseUrl;
  out.usable = !!endpoint && (Boolean(apiKey) || isLoopbackModel(baseUrl));
  return out;
}
