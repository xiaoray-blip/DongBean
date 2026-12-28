/**
 * 小助手智能体后端（Model-Powered Agent + DeepSeek Harness Self-Healing Plugin Engine）
 *
 * 复用现有 `llmClient.mjs` 配置（支持 DeepSeek / OpenAI / Qwen / Claude / Ollama 等所有 OpenAI 兼容模型）：
 * - `/api/v1/agent/chat`: 结合当前网页真实内容与结构，理解用户自然语言意图，产出友好回复 + 可执行动作列表（总结网页、改造网页写插件、找网页、调整推荐口味、导航控制）。
 * - `/api/v1/agent/repair-plugin`: Harness 闭环自修复——当生成的网页改造脚本报错或未命中 DOM 时，自动结合真实报错与页面结构修复脚本。
 */

import { callLlmJson, llmConfigured } from "./llmClient.mjs";

const VALID_BUILTIN_IDS = new Set([
  "builtin-clean-reader",
  "builtin-dark-eye",
  "builtin-popup-clear",
  "builtin-widescreen",
  "builtin-big-font",
  "builtin-outline-nav"
]);

const VALID_NAV_COMMANDS = new Set(["next", "prev", "swap", "reload", "home", "open_external"]);

const VALID_SCOPES = new Set(["page", "host", "global"]);

function text(v, max = 400) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** 清洗大模型生成的 JS 代码（去除 markdown 围栏并校验语法可解析） */
export function sanitizeAndValidatePluginCode(raw) {
  if (typeof raw !== "string") return { ok: false, error: "empty_code" };
  let code = raw.trim();
  const fenced = code.match(/```(?:javascript|js)?\s*([\s\S]*?)```/i);
  if (fenced) code = fenced[1].trim();
  code = code.replace(/^```(?:javascript|js)?\s*/i, "").replace(/```\s*$/i, "").trim();
  if (!code || code.length > 16_000) return { ok: false, error: "invalid_length" };
  try {
    // 仅做语法检查，不在服务端执行
    new Function(code);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "invalid_javascript" };
  }
  return { ok: true, code };
}

function normalizeHttpUrl(raw) {
  const s = text(raw, 400);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(s)) return `https://${s}`;
  return "";
}

function normalizeActions(rawActions) {
  if (!Array.isArray(rawActions)) return [];
  const out = [];
  for (const raw of rawActions.slice(0, 4)) {
    if (!raw || typeof raw !== "object") continue;
    const type = text(raw.type, 40);
    if (type === "transform_page") {
      const checked = sanitizeAndValidatePluginCode(raw.code);
      if (!checked.ok) continue;
      let revertCode;
      if (typeof raw.revertCode === "string" && raw.revertCode.trim()) {
        const rev = sanitizeAndValidatePluginCode(raw.revertCode);
        if (rev.ok) revertCode = rev.code;
      }
      const scope = VALID_SCOPES.has(raw.scope) ? raw.scope : "page";
      out.push({
        type: "transform_page",
        name: text(raw.name, 36) || "网页改造",
        description: text(raw.description, 120) || "按你的要求改造了当前页面",
        code: checked.code,
        ...(revertCode ? { revertCode } : {}),
        scope
      });
    } else if (type === "toggle_builtin_plugin") {
      const pluginId = text(raw.pluginId, 60);
      if (!VALID_BUILTIN_IDS.has(pluginId)) continue;
      out.push({
        type: "toggle_builtin_plugin",
        pluginId,
        enable: raw.enable !== false
      });
    } else if (type === "revert_all_plugins") {
      out.push({ type: "revert_all_plugins" });
    } else if (type === "find_sites") {
      const sites = Array.isArray(raw.sites)
        ? raw.sites
            .map((s) => {
              if (!s || typeof s !== "object") return null;
              const href = normalizeHttpUrl(s.href);
              if (!href) return null;
              return {
                title: text(s.title, 60) || href,
                href,
                blurb: text(s.blurb, 140)
              };
            })
            .filter(Boolean)
            .slice(0, 6)
        : [];
      out.push({
        type: "find_sites",
        query: text(raw.query, 80),
        theme: text(raw.theme, 32) || undefined,
        sites
      });
    } else if (type === "open_site") {
      const href = normalizeHttpUrl(raw.href);
      if (!href) continue;
      out.push({
        type: "open_site",
        title: text(raw.title, 60) || href,
        href,
        blurb: text(raw.blurb, 140)
      });
    } else if (type === "steer_preference") {
      const strList = (arr) =>
        Array.isArray(arr) ? arr.filter((x) => typeof x === "string").map((x) => text(x, 32)).filter(Boolean).slice(0, 6) : [];
      out.push({
        type: "steer_preference",
        likeThemes: strList(raw.likeThemes),
        avoidThemes: strList(raw.avoidThemes),
        avoidCurrentHost: Boolean(raw.avoidCurrentHost),
        bookmarkCurrent: Boolean(raw.bookmarkCurrent)
      });
    } else if (type === "navigate") {
      const command = text(raw.command, 24);
      if (!VALID_NAV_COMMANDS.has(command)) continue;
      out.push({ type: "navigate", command });
    }
  }
  return out;
}

const AGENT_SYSTEM_PROMPT = [
  "你是「咚豆」内置的全能网页小助手，陪伴用户刷网页并帮用户直接干活。",
  "你的说话风格：自然、亲切、简洁、有条理，像一个靠谱的私人助理；不要输出任何晦涩技术术语。",
  "你必须只输出严格 JSON，不要 Markdown 代码块包裹，格式为：",
  '{"reply":"给用户的清晰回复","actions":[...]}',
  "",
  "你可以根据用户需求选择性附带 0~3 个可执行动作（actions）：",
  '1) 改造当前网页（万物皆可插件化）：{"type":"transform_page","name":"简短名称","description":"一句话说明","scope":"page|host|global","code":"在网页上下文执行的JS函数体","revertCode":"可选恢复JS"}',
  "   - 写 code 时优先通过注入 <style> 标签或创建带清晰样式的 DOM 元素完成，方便一键撤销；若隐藏元素，请给元素加 data-dongbean-mod 标记并在 revertCode 还原。",
  "   - 优先参考 pageContext.skeleton / headings / url 写出高命中率的多备选选择器（如 article, main, .content 等组合），最后 return 一句简短中文结果。",
  "   - 严禁发起外网请求或读取 cookie/localStorage 隐私数据。",
  '2) 开关内置快捷改造：{"type":"toggle_builtin_plugin","pluginId":"builtin-dark-eye|builtin-clean-reader|builtin-popup-clear|builtin-widescreen|builtin-big-font|builtin-outline-nav","enable":true}',
  '3) 恢复网页原样：{"type":"revert_all_plugins"}',
  '4) 找网页 / 推荐网站：{"type":"find_sites","query":"检索关键词","theme":"可选主题id(如dev/ai/video/music/learn/tool/design/news/science/food/travel/read/game/finance)","sites":[{"title":"站点名","href":"https://...","blurb":"推荐理由"}]}',
  "   - 推荐的 sites 必须是真实可访问的知名官网 https URL，不要编造不存在的域名。",
  '5) 直接打开某个网站：{"type":"open_site","title":"站点名","href":"https://...","blurb":"简介"}',
  '6) 调整以后推什么：{"type":"steer_preference","likeThemes":["..."],"avoidThemes":["..."],"avoidCurrentHost":false,"bookmarkCurrent":false}',
  '7) 切换/控制网页：{"type":"navigate","command":"next|prev|swap|reload|home|open_external"}',
  "",
  "如果用户只是让你总结当前网页、翻译、提炼要点或回答页面内容问题，直接基于 pageContext.bodyText / headings / title 在 reply 里给出高质量、分点清晰的回答，actions 可为空数组。"
].join("\n");

const REPAIR_SYSTEM_PROMPT = [
  "你是网页改造插件的自动修复引擎（Harness Self-Heal）。",
  "上一次在目标网页执行插件脚本时出现了异常或没有命中页面元素（DOM 无变化）。",
  "请根据报错信息、用户原始需求和当前网页真实 DOM 骨架，输出修复后的可靠 JS 代码。",
  '只输出严格 JSON：{"code":"修复后的JS函数体","revertCode":"可选恢复JS","note":"一句话修复说明"}',
  "规则：",
  "- 不要包含 markdown 围栏",
  "- 给出更稳健的备选选择器或样式规则，确保在目标页面上真实生效",
  "- 严禁外网请求或读取 cookie/storage",
  "- 最后 return 一句简短中文结果"
].join("\n");

export async function runAgentChat(body, opts = {}) {
  if (!llmConfigured("webAssistant")) {
    return { ok: false, error: "llm_not_configured" };
  }
  const message = text(body?.message, 1200);
  if (!message) return { ok: false, error: "empty_message" };

  const history = Array.isArray(body?.history)
    ? body.history
        .filter((m) => m && typeof m === "object" && (m.role === "user" || m.role === "assistant"))
        .slice(-8)
        .map((m) => ({ role: m.role, content: text(m.content, 600) }))
    : [];

  const mode = text(body?.mode, 24) || "auto";
  const wantsPageTransform =
    mode === "creator" ||
    /改造|插件|样式|css|隐藏|去掉|删除|屏蔽|广告|弹窗|护眼|暗黑|深色|字体|变宽|布局|主题|高亮|目录|按钮|脚本|美化|精简/i.test(message);

  const pc = body?.pageContext && typeof body.pageContext === "object" ? body.pageContext : {};
  const pageContext = {
    url: text(pc.url, 500),
    title: text(pc.title, 180),
    description: text(pc.description, 300),
    headings: Array.isArray(pc.headings) ? pc.headings.map((h) => text(h, 120)).filter(Boolean).slice(0, 16) : [],
    ...(wantsPageTransform ? { skeleton: text(pc.skeleton, 8000) } : {}),
    bodyText: text(pc.bodyText, 3600)
  };

  const activePlugins = Array.isArray(body?.activePlugins)
    ? body.activePlugins.map((p) => text(p, 60)).filter(Boolean).slice(0, 12)
    : [];

  const customStyle = text(body?.customStyle, 220);
  const modeDirectives = {
    auto: "当前为【全能模式】：自然理解意图，自动选择总结、改造网页、找网站或浏览控制。",
    companion: "当前为【伴读模式】：优先用清晰分点总结、提炼重点、翻译或深入解答当前网页内容，除非明确要求否则少改页面结构。",
    creator: "当前为【创造改造模式】：优先发挥创造力，通过 transform_page 或内置插件把当前网页改造成更美、更好用、更贴合用户需求的专属形态。",
    explorer: "当前为【探索发现模式】：优先结合当前网页与用户兴趣，用 find_sites 推荐 3~6 个新鲜、高质感、可直接体验的优质网站。"
  };
  const systemPrompt = [
    AGENT_SYSTEM_PROMPT,
    "",
    modeDirectives[mode] || modeDirectives.auto,
    customStyle ? `用户额外风格偏好：${customStyle}` : ""
  ]
    .filter(Boolean)
    .join("\n");

  const result = await callLlmJson({
    engine: "webAssistant",
    signal: opts.signal,
    system: systemPrompt,
    user: {
      message,
      mode,
      history,
      pageContext,
      activePlugins
    },
    timeoutMs: 45_000,
    allowPlainTextFallback: true,
    temperature: mode === "creator" || mode === "explorer" ? 0.45 : 0.3
  });

  if (!result.ok) {
    return { ok: false, error: result.error || "llm_failed" };
  }

  if (result.fallbackText && typeof result.rawContent === "string" && result.rawContent.trim()) {
    return {
      ok: true,
      reply: text(result.rawContent, 2400),
      actions: [],
      model: result.model
    };
  }

  const data = result.data && typeof result.data === "object" ? result.data : {};
  const reply = text(data.reply, 2400) || text(result.rawContent, 2400) || "已经为你处理好了。";
  const actions = normalizeActions(data.actions);
  return { ok: true, reply, actions, model: result.model };
}

export async function runPluginRepair(body, opts = {}) {
  if (!llmConfigured("plugins")) {
    return { ok: false, error: "llm_not_configured" };
  }
  const need = text(body?.need, 600);
  const previousCode = text(body?.code, 10_000);
  const error = text(body?.error, 400);
  const pc = body?.pageContext && typeof body.pageContext === "object" ? body.pageContext : {};

  const result = await callLlmJson({
    engine: "plugins",
    signal: opts.signal,
    system: REPAIR_SYSTEM_PROMPT,
    user: {
      need,
      previousCode,
      error: error || "脚本已执行但未检测到页面 DOM 变化（选择器可能未命中）",
      pageContext: {
        url: text(pc.url, 500),
        title: text(pc.title, 180),
        headings: Array.isArray(pc.headings) ? pc.headings.slice(0, 12) : [],
        skeleton: text(pc.skeleton, 9000)
      }
    },
    timeoutMs: 18_000,
    temperature: 0.2
  });

  if (!result.ok) return { ok: false, error: result.error || "llm_failed" };
  const data = result.data && typeof result.data === "object" ? result.data : {};
  const checked = sanitizeAndValidatePluginCode(data.code);
  if (!checked.ok) return { ok: false, error: checked.error };
  let revertCode;
  if (typeof data.revertCode === "string" && data.revertCode.trim()) {
    const rev = sanitizeAndValidatePluginCode(data.revertCode);
    if (rev.ok) revertCode = rev.code;
  }
  return {
    ok: true,
    code: checked.code,
    ...(revertCode ? { revertCode } : {}),
    note: text(data.note, 160)
  };
}
