/**
 * 摸鱼模式（Moyu）—— DongBean 独有的克制场景：
 *  - 用户主动设"摸 X 分钟"（默认 15，每日上限 30）
 *  - 进入后：feed 只出娱乐主题；Web 版顶部倒计时，桌面版静默计时（开始时提示「开始」）；到点弹卡片"摸够了，回去战斗吧"
 *  - 全程支持"老板键"（默认 ESC）：一秒切到伪装页（代码编辑器/Excel 截图）
 *
 * 这是"主动克制"的代表性场景——和被动的"连续刷 20 条提醒"不同，
 * 摸鱼模式让用户先承认"我要摸一会儿"，然后产品配合他在这段时间里恰当地结束。
 *
 * 数据：
 *  - `MoyuPrefs`（静态配置：默认时长、每日上限、老板键键位、伪装图）→ UserState
 *  - 当日已摸毫秒数 → localStorage 单独键，跨天自动重置
 *  - 当前会话进度（剩余时长、是否暂停）→ 只在内存，不持久化
 */

import type { BrowseThemeId } from "./homeBrowseThemes";

/** 摸鱼模式默认允许的主题——纯娱乐 */
export const MOYU_THEMES: ReadonlySet<BrowseThemeId> = new Set<BrowseThemeId>([
  "funny",
  "dance",
  "livestream",
  "wallpaper",
  "anime",
  "gossip",
  "pet",
  "game",
  "video",
  "music"
]);

export type MoyuPrefs = {
  /** 单次摸鱼默认时长（毫秒）—— 用户可在启动时改 */
  defaultDurationMs: number;
  /** 每日摸鱼总时长上限（毫秒）—— 到此自动拒绝再启动 */
  dailyMaxMs: number;
  /** 老板键键位（KeyboardEvent.key）。默认 ESC */
  bossKey: string;
  /**
   * 自定义伪装图（dataURL，base64 或 https）；空时用内置 SVG。
   * 存 dataURL 是因为：本地图片需立即生效、不能依赖 file:// 协议。
   */
  disguiseImageDataUrl: string;
  /** 哪个伪装预设（用户没上传自己的图时） */
  builtinDisguise: BuiltinDisguiseId;
  version: 1;
};

export type BuiltinDisguiseId = "vscode" | "excel" | "terminal" | "blank";

export const BUILTIN_DISGUISE_LABEL: Record<BuiltinDisguiseId, string> = {
  vscode: "代码编辑器",
  excel: "电子表格",
  terminal: "终端窗口",
  blank: "纯白页面"
};

export function defaultMoyuPrefs(): MoyuPrefs {
  return {
    defaultDurationMs: 15 * 60 * 1000,
    dailyMaxMs: 30 * 60 * 1000,
    bossKey: "Escape",
    disguiseImageDataUrl: "",
    builtinDisguise: "vscode",
    version: 1
  };
}

export function normalizeMoyuPrefs(raw: unknown): MoyuPrefs {
  const def = defaultMoyuPrefs();
  if (!raw || typeof raw !== "object") return def;
  const o = raw as Record<string, unknown>;
  const num = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  const builtin: BuiltinDisguiseId =
    o.builtinDisguise === "vscode" ||
    o.builtinDisguise === "excel" ||
    o.builtinDisguise === "terminal" ||
    o.builtinDisguise === "blank"
      ? o.builtinDisguise
      : def.builtinDisguise;
  return {
    defaultDurationMs: num(o.defaultDurationMs, def.defaultDurationMs, 60_000, 60 * 60 * 1000),
    dailyMaxMs: num(o.dailyMaxMs, def.dailyMaxMs, 5 * 60 * 1000, 4 * 60 * 60 * 1000),
    bossKey: typeof o.bossKey === "string" && o.bossKey.length > 0 ? o.bossKey : def.bossKey,
    disguiseImageDataUrl:
      typeof o.disguiseImageDataUrl === "string" ? o.disguiseImageDataUrl : "",
    builtinDisguise: builtin,
    version: 1
  };
}

/** ============ 当日累计（localStorage） ============ */

const COUNTER_KEY = "playmate_moyu_counter_v1";

type MoyuCounter = {
  /** YYYY-MM-DD（本地时区）*/
  day: string;
  /** 今日已摸的毫秒数 */
  spentMs: number;
};

function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function readCounter(): MoyuCounter {
  if (typeof localStorage === "undefined") return { day: todayKey(), spentMs: 0 };
  try {
    const raw = localStorage.getItem(COUNTER_KEY);
    if (!raw) return { day: todayKey(), spentMs: 0 };
    const o = JSON.parse(raw) as Partial<MoyuCounter>;
    const today = todayKey();
    if (o.day !== today) return { day: today, spentMs: 0 };
    return {
      day: today,
      spentMs: typeof o.spentMs === "number" && Number.isFinite(o.spentMs) ? Math.max(0, o.spentMs) : 0
    };
  } catch {
    return { day: todayKey(), spentMs: 0 };
  }
}

function writeCounter(c: MoyuCounter) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(COUNTER_KEY, JSON.stringify(c));
  } catch {
    /* ignore */
  }
}

/** 读今日累计毫秒 */
export function getMoyuSpentToday(): number {
  return readCounter().spentMs;
}

/** 累加：用于摸鱼会话结束 / 暂停时把这段写入磁盘 */
export function addMoyuSpent(ms: number) {
  if (ms <= 0) return;
  const c = readCounter();
  c.spentMs += ms;
  writeCounter(c);
}

/** 今天还能摸多少 */
export function getMoyuRemainingToday(prefs: MoyuPrefs): number {
  return Math.max(0, prefs.dailyMaxMs - getMoyuSpentToday());
}
