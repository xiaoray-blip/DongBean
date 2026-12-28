/**
 * 克制偏好（Restraint）—— 让产品有"性格"：到点会主动劝你停下。
 *
 * 三档硬度：
 *  - soft（柔）：顶部一行小提示，不打断刷动
 *  - mid （中）【默认】：插入一张全屏卡片"今天的我陪你陪到这里就好"，
 *    用户要主动按"再来 5 条"才能继续
 *  - strict（严）：到达阈值后直接锁定一段时间（默认 1 小时），需要等待
 *
 * 双阈值：
 *  - perSessionThreshold：本次"会话"内连续刷多少条触发；默认 20。
 *    会话定义：超过 sessionGapMs 没刷一条就重置计数（默认 15 分钟）。
 *  - dailyCap：今日总条数封顶，触达后无论档位都拦截；默认 60。
 *
 * 持久化：state 走 UserState；当日条数与会话计数走 localStorage 的小键，
 * 避免每条都写一次完整 user。
 */

export type RestraintHardness = "soft" | "mid" | "strict";

export const RESTRAINT_HARDNESS_LABEL: Record<RestraintHardness, string> = {
  soft: "柔（只提醒）",
  mid: "中（劝你停下）",
  strict: "严（锁定一段时间）"
};

export type RestraintPrefs = {
  hardness: RestraintHardness;
  /** 一次"会话"里达到这个条数会触发提醒 */
  perSessionThreshold: number;
  /** 当日总条数封顶（无论档位都拦截） */
  dailyCap: number;
  /** 多久没看新条算"新会话"（毫秒）—— 用于会话计数自动归零 */
  sessionGapMs: number;
  /** 严格档：触达后锁定多少毫秒 */
  strictLockMs: number;
  version: 1;
};

export function defaultRestraintPrefs(): RestraintPrefs {
  return {
    hardness: "mid",
    perSessionThreshold: 20,
    dailyCap: 60,
    sessionGapMs: 15 * 60 * 1000,
    strictLockMs: 60 * 60 * 1000,
    version: 1
  };
}

export function normalizeRestraintPrefs(raw: unknown): RestraintPrefs {
  const def = defaultRestraintPrefs();
  if (!raw || typeof raw !== "object") return def;
  const o = raw as Record<string, unknown>;
  const hardness =
    o.hardness === "soft" || o.hardness === "mid" || o.hardness === "strict"
      ? o.hardness
      : def.hardness;
  const num = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  return {
    hardness,
    perSessionThreshold: num(o.perSessionThreshold, def.perSessionThreshold, 5, 200),
    dailyCap: num(o.dailyCap, def.dailyCap, 10, 500),
    sessionGapMs: num(o.sessionGapMs, def.sessionGapMs, 60_000, 6 * 60 * 60 * 1000),
    strictLockMs: num(o.strictLockMs, def.strictLockMs, 5 * 60 * 1000, 24 * 60 * 60 * 1000),
    version: 1
  };
}

/** ============ 当日 / 会话计数（localStorage 持久化） ============ */

const COUNTER_KEY = "playmate_restraint_counter_v1";

type CounterState = {
  /** 今天的日期 key（YYYY-MM-DD），换天后会清零 */
  day: string;
  /** 今日累计条数 */
  dailyCount: number;
  /** 本次会话累计条数 */
  sessionCount: number;
  /** 上次"消费一条"的时间戳 */
  lastTickAt: number;
  /** 严格档：锁定截止时间戳（0 表示未锁定）*/
  lockedUntil: number;
  /** 已触达"中等档卡片"的本会话标记 —— 避免一直弹 */
  sessionPromptedAt: number;
};

function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function readCounter(): CounterState {
  if (typeof localStorage === "undefined") return freshCounter();
  try {
    const raw = localStorage.getItem(COUNTER_KEY);
    if (!raw) return freshCounter();
    const o = JSON.parse(raw) as Partial<CounterState>;
    if (!o || typeof o !== "object") return freshCounter();
    const today = todayKey();
    if (o.day !== today) return { ...freshCounter(), day: today };
    return {
      day: today,
      dailyCount: typeof o.dailyCount === "number" ? o.dailyCount : 0,
      sessionCount: typeof o.sessionCount === "number" ? o.sessionCount : 0,
      lastTickAt: typeof o.lastTickAt === "number" ? o.lastTickAt : 0,
      lockedUntil: typeof o.lockedUntil === "number" ? o.lockedUntil : 0,
      sessionPromptedAt: typeof o.sessionPromptedAt === "number" ? o.sessionPromptedAt : 0
    };
  } catch {
    return freshCounter();
  }
}

function writeCounter(c: CounterState) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(COUNTER_KEY, JSON.stringify(c));
  } catch {
    /* localStorage 满了就放弃 —— 不能因为统计写不进去就阻塞产品 */
  }
}

function freshCounter(): CounterState {
  return {
    day: todayKey(),
    dailyCount: 0,
    sessionCount: 0,
    lastTickAt: 0,
    lockedUntil: 0,
    sessionPromptedAt: 0
  };
}

/** 一次"消费一条 slide"的事件结果 —— 上层据此决定弹什么、是否阻断 */
export type RestraintEventResult = {
  /** 当前会话条数（已包含本次） */
  sessionCount: number;
  /** 当日条数（已包含本次）*/
  dailyCount: number;
  /** 是否撞到了 dailyCap —— 任何档位都应阻断 */
  hitDailyCap: boolean;
  /** 是否撞到了会话阈值且尚未在本会话提示过 —— 上层据此弹中等档卡片 */
  triggerSessionPrompt: boolean;
  /** 严格档：是否处于锁定 */
  locked: boolean;
  /** 锁定截止时间（仅当 locked 为 true 时有效）*/
  lockedUntil: number;
};

/** 克制 UI 层应执行的动作（由硬度决定） */
export type RestraintUxEffect = {
  blockAdvance: boolean;
  showSoftHint: boolean;
  showMidCard: boolean;
  strictLockedUntil: number;
};

/**
 * 克制偏好（已去阻断）：保留类型与存储兼容，确保浏览体验全程无打断、不锁屏、不封顶。
 */
export function resolveRestraintUx(
  _prefs: RestraintPrefs,
  _result: RestraintEventResult
): RestraintUxEffect {
  return {
    blockAdvance: false,
    showSoftHint: false,
    showMidCard: false,
    strictLockedUntil: 0
  };
}

/**
 * 仅做轻量计数，不触发任何封顶拦截、弹窗或锁定。
 */
export function tickRestraint(prefs: RestraintPrefs, now = Date.now()): RestraintEventResult {
  const c = readCounter();
  const today = todayKey(new Date(now));
  if (c.day !== today) {
    c.day = today;
    c.dailyCount = 0;
    c.sessionCount = 0;
    c.sessionPromptedAt = 0;
    c.lockedUntil = 0;
  }
  if (c.lastTickAt && now - c.lastTickAt > prefs.sessionGapMs) {
    c.sessionCount = 0;
    c.sessionPromptedAt = 0;
  }

  c.lastTickAt = now;
  c.sessionCount += 1;
  c.dailyCount += 1;
  c.lockedUntil = 0;

  writeCounter(c);

  return {
    sessionCount: c.sessionCount,
    dailyCount: c.dailyCount,
    hitDailyCap: false,
    triggerSessionPrompt: false,
    locked: false,
    lockedUntil: 0
  };
}

/** 读快照（不增量、不副作用）—— 用于「咚豆画像」等展示场景 */
export function peekRestraint(): CounterState {
  return readCounter();
}

/** 用户主动点"再来 X 条"时，把"本会话已提示"标记清空一次，让阈值能再次触发 */
export function snoozeRestraintPrompt(extraTolerance = 5) {
  const c = readCounter();
  c.sessionPromptedAt = 0;
  // 把会话阈值往后推：把当前 sessionCount 倒退 extraTolerance 条
  c.sessionCount = Math.max(0, c.sessionCount - extraTolerance);
  writeCounter(c);
}

/** 用户主动点"今天到此为止"时，把当日条数撑到 cap，触发后续 hitDailyCap */
export function endTodayRestraint(prefs: RestraintPrefs) {
  const c = readCounter();
  c.dailyCount = prefs.dailyCap + 1;
  writeCounter(c);
}

/** 严格档锁定提前结束（让用户能"申诉"一下；用与不用看产品取向，这里先暴露 API） */
export function unlockRestraint() {
  const c = readCounter();
  c.lockedUntil = 0;
  writeCounter(c);
}
