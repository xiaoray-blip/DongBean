/**
 * 小助手模式与个性化偏好（本机持久化）
 */

export type AssistantMode = "auto" | "companion" | "creator" | "explorer";

export type AssistantPrefs = {
  mode: AssistantMode;
  autoApplyPlugins: boolean;
  customStyle: string;
  sendKey?: "enter" | "ctrl_enter";
  version: 1;
};

export type AssistantModeMeta = {
  id: AssistantMode;
  icon: string;
  label: string;
  shortLabel: string;
  description: string;
  placeholder: string;
};

export const ASSISTANT_MODES: AssistantModeMeta[] = [
  {
    id: "auto",
    icon: "⚡",
    label: "全能模式",
    shortLabel: "全能",
    description: "智能识别意图：总结网页、改造界面、找宝藏站样样行",
    placeholder: "告诉我你想做什么：总结当前页、改造页面、找同类好站…"
  },
  {
    id: "companion",
    icon: "🧭",
    label: "伴读模式",
    shortLabel: "伴读",
    description: "专注提炼要点、长文总结、翻译与围绕页面深度问答",
    placeholder: "问我关于这个网页的任何问题，或让我提炼核心要点…"
  },
  {
    id: "creator",
    icon: "🧩",
    label: "创造改造",
    shortLabel: "改造",
    description: "万物皆可插件化：优先通过实时插件改造网页样式与功能",
    placeholder: "说出你想怎么改造这个网页：去广告、换配色、加工具、重排版…"
  },
  {
    id: "explorer",
    icon: "🔭",
    label: "探索发现",
    shortLabel: "发现",
    description: "围绕你的兴趣挖掘全网新鲜好站，一键加入下一刷",
    placeholder: "告诉我你想刷点什么新鲜有趣的网站…"
  }
];

const STORAGE_KEY = "playmate-assistant-prefs-v1";

export function defaultAssistantPrefs(): AssistantPrefs {
  return {
    mode: "auto",
    autoApplyPlugins: true,
    customStyle: "",
    sendKey: "enter",
    version: 1
  };
}

export function loadAssistantPrefs(): AssistantPrefs {
  if (typeof localStorage === "undefined") return defaultAssistantPrefs();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultAssistantPrefs();
    const parsed = JSON.parse(raw) as Partial<AssistantPrefs>;
    const validModes: AssistantMode[] = ["auto", "companion", "creator", "explorer"];
    const mode = validModes.includes(parsed.mode as AssistantMode) ? (parsed.mode as AssistantMode) : "auto";
    return {
      mode,
      autoApplyPlugins: parsed.autoApplyPlugins !== false,
      customStyle: typeof parsed.customStyle === "string" ? parsed.customStyle.slice(0, 200) : "",
      sendKey: parsed.sendKey === "ctrl_enter" ? "ctrl_enter" : "enter",
      version: 1
    };
  } catch {
    return defaultAssistantPrefs();
  }
}

export function saveAssistantPrefs(prefs: AssistantPrefs): AssistantPrefs {
  const clean: AssistantPrefs = {
    mode: prefs.mode,
    autoApplyPlugins: Boolean(prefs.autoApplyPlugins),
    customStyle: (prefs.customStyle || "").trim().slice(0, 200),
    sendKey: prefs.sendKey === "ctrl_enter" ? "ctrl_enter" : "enter",
    version: 1
  };
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch {
      /* ignore */
    }
  }
  return clean;
}

export function getAssistantModeMeta(mode: AssistantMode): AssistantModeMeta {
  return ASSISTANT_MODES.find((m) => m.id === mode) ?? ASSISTANT_MODES[0]!;
}
