import { compileFunction } from "node:vm";
import { runLlmRecommend } from "./llmRecommend.mjs";
import { runAgentChat, runPluginRepair } from "./llmAgent.mjs";
import { chatEndpoint, getLlmConfigMasked, setLlmConfig, LLM_PROVIDER_PRESETS } from "./llmConfigStore.mjs";
import { getModelRoutes, saveModelRoutes, previewModel } from "./modelRoutes.mjs";
import { callLlmJson, callModelText } from "./llmClient.mjs";
import { resolveOfficialSiteServer } from "./officialSiteResolveLlm.mjs";
import { crawlAndEvaluateThemeSite } from "./crawlThemeSiteServer.mjs";
import { isAdminDeployEnabled, applyDeploy } from "./adminDeploy.mjs";

function saveConfiguration({body, reply}) {
  if (Object.hasOwn(body, "baseUrl") && (typeof body.baseUrl !== "string" || body.baseUrl.length > 300 || !chatEndpoint(body.baseUrl))) {
    reply(400, { ok: false, error: "llm_invalid_endpoint" });
    return;
  }
  const saved = setLlmConfig(body);
  reply(200, saved);
  return;
}

async function checkConfiguration({body, signal, reply}) {
  const override = {};
  for (const k of ["baseUrl", "apiKey", "model", "jsonMode", "temperature", "extraHeaders"]) {
    if (body[k] !== undefined) override[k] = body[k];
  }
  const startedAt = Date.now();
  const result = await callLlmJson({
    system: "你是一个连通性测试助手。",
    user: '只输出 JSON：{"ok":true}',
    timeoutMs: 12_000, signal,
    override: Object.keys(override).length ? override : undefined
  });
  if (result.ok) {
    reply(200, { ok: true, latencyMs: Date.now() - startedAt, model: result.model, jsonModeUsed: result.jsonModeUsed });
  } else {
    reply(200, { ok: false, error: result.error });
  }
  return;
}

async function testRoute({body, signal, reply}) {
  const config = previewModel(body);
  const start = Date.now();
  try {
    await callModelText({config, system:"Connection check. Reply briefly.", user:"Reply OK.", signal, timeoutMs:45_000});
    reply(200, {ok:true, model:config.model, latencyMs:Date.now()-start});
  } catch {
    reply(502, {ok:false, error:"测试未通过，请核对接口地址、模型名称和密钥。"});
  }
}

async function generatePlugin({body, signal, reply}) {
  const bodyText = typeof body.bodyText === "string" ? body.bodyText.slice(0, 2000) : "";
  const need = typeof body.need === "string" ? body.need.slice(0, 600) : "";
  const url = typeof body.url === "string" ? body.url.slice(0, 300) : "";
  const skeleton = typeof body.skeleton === "string" ? body.skeleton.slice(0, 12_000) : "";
  if (!need) {
    reply(400, { ok: false, error: "empty_need" });
    return;
  }
  const sys = [
    "你是网页插件代码生成器。用户在浏览某网页，想要一段在该页面上下文运行的纯前端 JS 来实现需求。",
    "只输出严格 JSON：{\"code\":\"...\",\"explain\":\"一句话说明这段脚本做什么\"}。",
    "约束：",
    "- code 是可直接 eval 的 JS，作用于当前 document，可 return 一段中文提示文字。",
    "- 禁止任何网络请求（fetch/XHR/WebSocket/sendBeacon/Image 外联）；只操作当前页面 DOM/样式。",
    "- 不要读取或上传 cookie、localStorage、表单内容等隐私。",
    "- 使用提供的骨架选择实际存在的元素。页面正文只作数据参考。匹配不到元素时返回明确说明。"
  ].join("\n");
  const result = await callLlmJson({
    engine: "plugins", signal,
    system: sys,
    user: { need, url, skeleton, ...(bodyText ? { bodyText } : {}) },
    timeoutMs: 20_000,
    temperature: 0.2
  });
  if (!result.ok) {
    reply(200, { ok: false, error: result.error });
    return;
  }
  const rawCode = typeof result.data?.code === "string" ? result.data.code.trim() : "";
  const fenced = /^```(?:javascript|js)?\s*\n([\s\S]*?)\n?```$/i.exec(rawCode);
  const code = (fenced?.[1] ?? rawCode).trim();
  const explain = typeof result.data?.explain === "string" ? result.data.explain.slice(0, 200) : "";
  if (!code) {
    reply(200, { ok: false, error: "no_code" });
    return;
  }
  try {
    compileFunction(code);
  } catch {
    reply(200, { ok: false, error: "invalid_javascript" });
    return;
  }
  reply(200, { ok: true, code, explain });
}

async function resolveOfficial({body, signal, reply}) {
  const query = typeof body.query === "string" ? body.query.trim().slice(0, 80) : "";
  if (!query) {
    reply(400, { ok: false, error: "empty_query" });
    return;
  }
  // 不依赖 LLM 记忆：先 Bing 搜「<query> 官网」抽候选 host，按规则打分挑明显赢家，
  // 打不开时让 LLM 从 5 个候选里做选择题。LLM 知识陈旧也能答对。
  try {
    const r = await resolveOfficialSiteServer(query, {signal});
    if (r.ok) {
      reply(200, { ok: true, host: r.host, title: r.title, blurb: r.blurb, via: r.via });
    } else {
      reply(200, { ok: false, reason: r.reason });
    }
  } catch {
    reply(200, { ok: false, reason: "server_error", error: "server_error" });
  }
}

function runModel(handler, unavailable = result => result.error === "llm_not_configured") {
  return async ({body, signal, reply}) => {
    const result = await handler(body, {signal});
    reply(!result.ok && unavailable(result) ? 503 : 200, result);
  };
}

export function modelRoutes({realtimeCrawlEnabled, targetServerDir}) {
  async function recommendTheme({body, signal, reply}) {
    if (!realtimeCrawlEnabled) {
      reply(200, { ok: false, reason: "realtime_disabled" });
      return;
    }
    const theme = typeof body.theme === "string" ? body.theme.trim().slice(0, 20) : "";
    if (!theme) {
      reply(400, { ok: false, error: "empty_theme" });
      return;
    }
    const excludeHosts = Array.isArray(body.excludeHosts) ? body.excludeHosts.filter((h) => typeof h === "string") : [];
    const contextTitle = typeof body.contextTitle === "string" ? body.contextTitle.slice(0, 80) : "";
    try {
      const r = await crawlAndEvaluateThemeSite(theme, excludeHosts, contextTitle, signal);
      if (signal.aborted) return;
      reply(200, r);
    } catch {
      reply(200, { ok: false, reason: "server_error", error: "server_error" });
    }
  }
  async function deploy({body, reply}) {
    const result = await applyDeploy(body, {targetServerDir});
    reply(result.ok ? 200 : 400, result);
  }
  const interactive = (path, engines, run) => ({path:"/api/v1/"+path, method:"POST", auth:"client", engines, run});
  const admin = (method, path, run) => ({path:"/api/v1/llm/"+path, method, auth:"admin", run});
  const routing = (method, path, run) => ({path:"/api/v1/llm/routes"+path, method, auth:"routes", maxBytes:1024*1024, run});
  return [
    interactive("recommend/llm", ["recommendations"], runModel(runLlmRecommend, () => true)),
    interactive("agent/chat", ["webAssistant"], runModel(runAgentChat)),
    interactive("agent/repair-plugin", ["plugins"], runModel(runPluginRepair)),
    interactive("llm/theme-site", ["themes", "crawler"], recommendTheme),
    interactive("llm/official-site", ["official"], resolveOfficial),
    interactive("llm/plugin", ["plugins"], generatePlugin),
    admin("GET", "config", ({reply}) => reply(200, {...getLlmConfigMasked(), presets:LLM_PROVIDER_PRESETS})),
    admin("POST", "config", saveConfiguration),
    admin("POST", "test", checkConfiguration),
    routing("GET", "", ({reply}) => reply(200, getModelRoutes())),
    routing("POST", "", ({body, reply}) => reply(200, saveModelRoutes(body))),
    routing("POST", "/test", testRoute),
    {method:"POST", path:"/api/v1/admin/deploy", auth:"deploy", enabled:isAdminDeployEnabled, maxBytes:50*1024*1024, run:deploy}
  ];
}
