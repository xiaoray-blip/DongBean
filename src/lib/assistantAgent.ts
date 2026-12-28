/**
 * 小助手智能体客户端（连接模型 API + Harness 自修复网页改造 + 本地零延迟兜底）
 */

import { browsePoolApiBase } from "./browsePoolService";
import { ensureLocalServerReady, getBrowseApiKey, getServerConfigSync } from "./serverConfig";
import { searchBrowsePoolSemantic } from "./homeBrowseSitePool";
import { BROWSE_THEME_ORDER, type BrowseThemeId } from "./homeBrowseThemes";
import { predictThemeWithSmallModel } from "./localSmallModel";
import { normalizeNavigableUrl } from "./safeUrl";
import { shareableMessages } from "./assistantHistory";
import type { HarnessExecResult, HarnessPluginScope } from "./pluginHarness";
export type RichPageContext = {
  url: string;
  title: string;
  description: string;
  headings: string[];
  skeleton: string;
  bodyText?: string;
};

export type AgentSiteSuggestion = {
  title: string;
  href: string;
  blurb?: string;
};

export type AgentAction =
  | {
      type: "transform_page";
      name: string;
      description: string;
      code: string;
      revertCode?: string;
      scope: HarnessPluginScope;
    }
  | {
      type: "toggle_builtin_plugin";
      pluginId: string;
      enable: boolean;
    }
  | { type: "revert_all_plugins" }
  | {
      type: "find_sites";
      query: string;
      theme?: string;
      sites: AgentSiteSuggestion[];
    }
  | {
      type: "open_site";
      title: string;
      href: string;
      blurb?: string;
    }
  | {
      type: "steer_preference";
      likeThemes: string[];
      avoidThemes: string[];
      avoidCurrentHost: boolean;
      bookmarkCurrent: boolean;
    }
  | {
      type: "navigate";
      command: "next" | "prev" | "swap" | "reload" | "home" | "open_external";
    };

export type AgentChatTurn = {
  role: "user" | "assistant";
  content: string;
  localOnly?: boolean;
  memoryUsed?: boolean;
};

export type AgentChatResponse =
  | {
      ok: true;
      reply: string;
      actions: AgentAction[];
      via: "llm" | "local";
      memoryUsed?: boolean;
      localOnly?: boolean;
      needsApiConfig?: boolean;
    }
  | {
      ok: false;
      error: string;
    };

function authHeaders(): Record<string, string> {
  const key = getBrowseApiKey();
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...(key ? { Authorization: `Bearer ${key}` } : {})
  };
}

/** 把底层大模型报错翻译成清晰、可立即行动的中文提示 */
export function formatAssistantLlmError(rawError: string): string {
  const e = (rawError || "").trim();
  if (!e) return "暂时没连上模型服务，请检查「设置 → 模型」中的配置。";
  if (/llm_http_402|insufficient balance|insufficient_quota/i.test(e)) {
    return "模型账户余额不足（402），请到对应模型平台充值，或在「设置 → 模型」更换其他可用的 API Key。";
  }
  if (/llm_http_401|invalid.*api.?key|incorrect api key|unauthorized/i.test(e)) {
    return "API Key 无效或已过期（401），请到「设置 → 模型」重新粘贴正确的 Key。";
  }
  if (/llm_http_403/i.test(e)) {
    return "当前 API Key 无权访问该模型（403），请检查模型名称与账号权限。";
  }
  if (/llm_http_404|model_not_found/i.test(e)) {
    return "接口地址或模型名称不存在（404），请检查 Base URL（通常以 /v1 结尾）和模型名是否拼写正确。";
  }
  if (/llm_http_429|rate.?limit/i.test(e)) {
    return "请求过于频繁或触发限流（429），请稍等几秒再试。";
  }
  if (/llm_http_5\d\d/i.test(e)) {
    return `模型服务商暂时繁忙或异常（${e.slice(0, 60)}），请稍后重试。`;
  }
  if (/llm_timeout|timeout/i.test(e)) {
    return "模型响应超时，请稍后重试，或切换响应更快的模型。";
  }
  if (/llm_network_error|network_error/i.test(e)) {
    return "无法连接到模型接口，请检查本机网络或代理设置。";
  }
  if (/no_server/i.test(e)) {
    return "本机助手服务尚未就绪，请稍等 2 秒重试或重启应用。";
  }
  return `模型调用失败（${e.slice(0, 120)}），请检查「设置 → 模型」配置。`;
}

// Page content and conversation history are separate single-message choices.
function sharedPage(page: RichPageContext, allowed: boolean): RichPageContext {
  if (!allowed) return {url:"",title:"",description:"",headings:[],skeleton:""};
  let origin = "";
  try {
    const parsed = new URL(page.url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") origin = parsed.origin;
  } catch { /* Do not forward unresolved addresses. */ }
  return { url: origin, title: page.title, description: page.description,
    headings: page.headings, skeleton: page.skeleton, bodyText: page.bodyText };
}

/** 请求模型小助手；未配模型时优雅走本地能力兜底，确保基础功能开箱即用 */
export async function sendAssistantMessage(input: {
  message: string;
  history: AgentChatTurn[];
  pageContext: RichPageContext;
  activePlugins: string[];
  mode?: "auto" | "companion" | "creator" | "explorer";
  customStyle?: string;
  privateMode?: boolean;
  sharePage?: boolean;
  shareHistory?: boolean;
  signal?: AbortSignal;
}): Promise<AgentChatResponse> {
  const server = getServerConfigSync();
  const remote = !input.privateMode && server.serverMode === "remote" && server.remoteBaseUrl;
  const local = typeof window === "undefined" || remote ? undefined : window.dongBeanEngine;
  const history = !input.privateMode && input.shareHistory ? shareableMessages(input.history) : [];
  const fallback = () => {
    const answer = runLocalFallbackAssistant(input.message, input.pageContext);
    return answer.ok ? {...answer, localOnly: true} : answer;
  };
  if (local) {
    const shortcut=fallback();
    if (shortcut.ok && shortcut.actions.length && !shortcut.needsApiConfig) return shortcut;
    input.signal?.throwIfAborted();
    const stop=()=>{void local.dispatch({op:"stop"}).catch(()=>{})};
    input.signal?.addEventListener("abort",stop,{once:true});
    try {
      const usePage=input.sharePage===true || input.privateMode===true;
      const excerpt=usePage?(input.pageContext.bodyText||input.pageContext.description||"").slice(0,3200):"";
      const response=await local.dispatch({op:"ask",surface:"webAssistant",private:input.privateMode === true,text:input.message.slice(0,4000),
        history:history.slice(-6).map(t=>({role:t.role,content:t.content.slice(0,650)})),
        excerpt}) as {response:string;memoryUsed?:boolean;localOnly?:boolean;used?:unknown;via?:string};
      input.signal?.throwIfAborted();
      const localOnly=input.privateMode || !!excerpt || response.localOnly || response.memoryUsed ||
        response.via==="calculation" || response.via==="correction" || response.via==="software" ||
        (response.used !== undefined && (!Array.isArray(response.used) || response.used.length > 0));
      return {ok:true,via:"local",reply:response.response,actions:[],...(localOnly?{localOnly:true}:{}),
        ...(response.memoryUsed?{memoryUsed:true}:{})};
    }catch(e){
      input.signal?.throwIfAborted();
      return {ok:false,error:e instanceof Error?e.message:"本机助手暂不可用。"};
    }finally{input.signal?.removeEventListener("abort",stop)}
  }
  if (input.privateMode) return fallback();
  if (!browsePoolApiBase()) {
    await ensureLocalServerReady();
  }
  const base = browsePoolApiBase();
  if (base) {
    try {
      const res = await fetch(`${base}/api/v1/agent/chat`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          message: input.message,
          mode: input.mode ?? "auto",
          customStyle: input.customStyle ?? "",
          history: history.slice(-8).map(({role,content})=>({role,content})),
          pageContext: sharedPage(input.pageContext, input.sharePage === true),
          activePlugins: input.sharePage ? input.activePlugins : []
        }),
        signal: input.signal, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer"
      });
      const data = (await res.json()) as {
        ok?: boolean;
        reply?: string;
        actions?: AgentAction[];
        error?: string;
      };
      if (data.ok && typeof data.reply === "string") {
        return {
          ok: true,
          reply: data.reply,
          actions: Array.isArray(data.actions) ? data.actions : [],
          via: "llm",
          ...(input.sharePage ? {localOnly:true} : {})
        };
      }
      if (data.error && data.error !== "llm_not_configured") {
        return { ok: false, error: data.error };
      }
    } catch {
      /* 降级到本地能力 */
    }
  }
  return fallback();
}

/** 每次提交修复前单独确认。只发送需求、脚本、报错以及获准的结构，不发送网页正文和地址。 */
export async function requestPluginRepair(input: {
  need: string;
  code: string;
  error: string;
  pageContext: RichPageContext;
  privateMode?: boolean;
  approved?: boolean;
  signal?: AbortSignal;
}): Promise<{ ok: true; code: string; revertCode?: string; note?: string } | { ok: false; error: string }> {
  const base = browsePoolApiBase();
  if (input.privateMode || input.approved !== true || input.signal?.aborted) return {ok:false, error:"repair_not_approved"};
  if (!base) return { ok: false, error: "no_server" };
  try {
    const res = await fetch(`${base}/api/v1/agent/repair-plugin`, {
      method: "POST",
      headers: authHeaders(),
      signal: input.signal, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
      body: JSON.stringify({need:input.need, code:input.code, error:input.error,
        pageContext:{skeleton:input.pageContext.skeleton}})
    });
    const data = (await res.json()) as { ok?: boolean; code?: string; revertCode?: string; note?: string; error?: string };
    if (data.ok && typeof data.code === "string") {
      return { ok: true, code: data.code, revertCode: data.revertCode, note: data.note };
    }
    return { ok: false, error: data.error || "repair_failed" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "network_error" };
  }
}

/**
 * 最多尝试修复两次，每轮都需要用户确认。未授权时返回首次执行的结果。
 */
export async function executeTransformWithSelfHeal(input: {
  pluginId: string;
  need: string;
  initialCode: string;
  initialRevertCode?: string;
  pageContext: RichPageContext;
  run: (pluginId: string, code: string) => Promise<HarnessExecResult>;
  maxRepairs?: number;
  privateMode?: boolean;
  confirmRepair?: () => boolean;
  signal?: AbortSignal;
}): Promise<{ result: HarnessExecResult; finalCode: string; finalRevertCode?: string; repaired: boolean }> {
  let code = input.initialCode;
  let revertCode = input.initialRevertCode;
  let repaired = false;
  const maxRepairs = Math.max(0, Math.min(2, input.maxRepairs ?? 2));

  let result = await input.run(input.pluginId, code);
  for (let attempt = 0; attempt < maxRepairs; attempt++) {
    const succeeded = result.ok && (result.changed || Boolean(result.message));
    if (succeeded || input.privateMode || input.signal?.aborted || !browsePoolApiBase() ||
        input.confirmRepair?.() !== true) break;
    const repair = await requestPluginRepair({
      approved: true, privateMode: input.privateMode, signal: input.signal,
      need: input.need,
      code,
      error: result.error || "脚本执行后未检测到页面变化，请换用更准确的选择器或样式规则",
      pageContext: input.pageContext
    });
    if (!repair.ok || input.signal?.aborted) break;
    code = repair.code;
    if (repair.revertCode) revertCode = repair.revertCode;
    repaired = true;
    result = await input.run(input.pluginId, code);
  }

  return { result, finalCode: code, finalRevertCode: revertCode, repaired };
}

/** 结合本地站点池补充推荐结果（去重，保证总能给出真实可打开的好站） */
export function enrichSuggestedSites(
  llmSites: AgentSiteSuggestion[],
  query: string,
  theme?: string
): AgentSiteSuggestion[] {
  const validTheme = theme && (BROWSE_THEME_ORDER as string[]).includes(theme) ? (theme as BrowseThemeId) : undefined;
  const localHits = searchBrowsePoolSemantic(query, validTheme, 6).map((s) => ({
    title: s.title,
    href: s.href,
    blurb: s.blurb
  }));
  const seen = new Set<string>();
  const out: AgentSiteSuggestion[] = [];
  for (const item of [...llmSites, ...localHits]) {
    try {
      const host = new URL(item.href).hostname.replace(/^www\./, "").toLowerCase();
      if (seen.has(host)) continue;
      seen.add(host);
      out.push(item);
      if (out.length >= 6) break;
    } catch {
      /* ignore */
    }
  }
  return out;
}

/** 未配置模型 API 时的本地兜底能力：支持内置网页改造、快速导航、本地找站与简单页面速览 */
function runLocalFallbackAssistant(message: string, pageContext: RichPageContext): AgentChatResponse {
  const m = message.trim();
  const lower = m.toLowerCase();

  if (/恢复原样|撤销|还原|关闭.*插件/.test(m)) {
    return { ok: true, via: "local", reply: "已帮你恢复当前网页原样。", actions: [{ type: "revert_all_plugins" }] };
  }
  if (/暗黑|黑夜|护眼|深色|dark/i.test(m)) {
    return {
      ok: true,
      via: "local",
      reply: "已为你切换暗黑护眼模式，随时可以一键撤销。",
      actions: [{ type: "toggle_builtin_plugin", pluginId: "builtin-dark-eye", enable: true }]
    };
  }
  if (/阅读模式|净化|清爽|去侧边/.test(m)) {
    return {
      ok: true,
      via: "local",
      reply: "已开启沉浸阅读模式，让正文更干净聚焦。",
      actions: [{ type: "toggle_builtin_plugin", pluginId: "builtin-clean-reader", enable: true }]
    };
  }
  if (/去广告|去弹窗|弹窗|遮罩|解锁滚动/.test(m)) {
    return {
      ok: true,
      via: "local",
      reply: "已清理页面上的遮罩弹窗并解锁自由滚动。",
      actions: [{ type: "toggle_builtin_plugin", pluginId: "builtin-popup-clear", enable: true }]
    };
  }
  if (/宽屏|全宽|变宽/.test(m)) {
    return {
      ok: true,
      via: "local",
      reply: "已帮你放宽页面正文区域，视野更舒展。",
      actions: [{ type: "toggle_builtin_plugin", pluginId: "builtin-widescreen", enable: true }]
    };
  }
  if (/大字|放大字体|字太小/.test(m)) {
    return {
      ok: true,
      via: "local",
      reply: "已为你放大正文字号与行距。",
      actions: [{ type: "toggle_builtin_plugin", pluginId: "builtin-big-font", enable: true }]
    };
  }
  if (/目录|大纲|导航/.test(m)) {
    return {
      ok: true,
      via: "local",
      reply: "已提取当前页的标题目录，点击即可快速跳转。",
      actions: [{ type: "toggle_builtin_plugin", pluginId: "builtin-outline-nav", enable: true }]
    };
  }
  if (/下一个|下一页|换一个|下一条/.test(m)) {
    return { ok: true, via: "local", reply: "好的，这就切到下一页。", actions: [{ type: "navigate", command: "next" }] };
  }
  if (/上一个|上一页|回去/.test(m)) {
    return { ok: true, via: "local", reply: "好的，回到刚刚看过的网页。", actions: [{ type: "navigate", command: "prev" }] };
  }
  if (/换同类|换一换/.test(m)) {
    return { ok: true, via: "local", reply: "这就为你换一个同类好站。", actions: [{ type: "navigate", command: "swap" }] };
  }
  if (/收藏/.test(m)) {
    return {
      ok: true,
      via: "local",
      reply: "已经帮你收藏当前网页。",
      actions: [{ type: "steer_preference", likeThemes: [], avoidThemes: [], avoidCurrentHost: false, bookmarkCurrent: true }]
    };
  }
  if (/总结|摘要|讲了什么|概括|核心|要点/.test(m)) {
    const lines = [
      `📄 **${pageContext.title || "当前网页"}**`,
      pageContext.description ? `\n${pageContext.description}` : "",
      pageContext.headings.length
        ? `\n主要章节：\n${pageContext.headings.slice(0, 6).map((h) => `· ${h}`).join("\n")}`
        : "",
      pageContext.bodyText
        ? `\n正文节选：${pageContext.bodyText.slice(0, 260)}…`
        : ""
    ].filter(Boolean);
    return {
      ok: true,
      via: "local",
      needsApiConfig: true,
      reply:
        lines.join("\n") +
        "\n\n（接入你的模型 API 后，我可以为你做深度总结、自由问答和任意定制网页改造）",
      actions: []
    };
  }
  // 直接打开网址或知名网站（如“打开 bilibili.com”、“帮我打开知乎”）
  const urlMatch = m.match(/(?:https?:\/\/[^\s]+|[a-z0-9-]+(?:\.[a-z0-9-]+)+\b(?:\/[^\s]*)?)/i);
  if (urlMatch && /打开|进入|访问|跳转|去|open|go/i.test(m)) {
    const normalized = normalizeNavigableUrl(urlMatch[0]);
    if (normalized) {
      return {
        ok: true,
        via: "local",
        reply: `正在主页面为你打开 ${normalized}。`,
        actions: [{ type: "open_site", title: urlMatch[0], href: normalized }]
      };
    }
  }
  if (/^(?:帮我)?(?:打开|进入|去|访问)\s*(.+)$/.test(m)) {
    const kw = m.replace(/^(?:帮我)?(?:打开|进入|去|访问)\s*/, "").trim();
    const predicted = predictThemeWithSmallModel({ title: kw }, 1)[0]?.theme;
    const hits = enrichSuggestedSites([], kw, predicted);
    if (hits.length > 0) {
      return {
        ok: true,
        via: "local",
        reply: `正在为你打开 **${hits[0]!.title}**，也顺手附上几个相关站点：`,
        actions: [
          { type: "open_site", title: hits[0]!.title, href: hits[0]!.href, blurb: hits[0]!.blurb },
          { type: "find_sites", query: kw, theme: predicted, sites: hits }
        ]
      };
    }
  }
  if (/找|推荐|搜|想看|网站|网页|同类/.test(m) || lower.includes("find")) {
    const predicted = predictThemeWithSmallModel({ title: m }, 1)[0]?.theme;
    const sites = enrichSuggestedSites([], m, predicted);
    if (sites.length > 0) {
      return {
        ok: true,
        via: "local",
        reply: `为你挑了 ${sites.length} 个相关站点，点一下就能直接打开看：`,
        actions: [{ type: "find_sites", query: m, theme: predicted, sites }]
      };
    }
  }

  return {
    ok: true,
    via: "local",
    needsApiConfig: true,
    reply:
      "我可以帮你暗黑护眼、沉浸阅读、去弹窗、生成目录、收藏或直接找站。\n\n如果想让我深度总结网页、自由聊天或按你的想法任意写插件改造页面，点下方「接入模型」填上你的 DeepSeek / OpenAI API Key 就能立刻解锁。",
    actions: []
  };
}
