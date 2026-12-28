import type { BrowseThemeId } from "./homeBrowseThemes";
import { learnBrowseFeedback, normalizeBrowsePrediction, type BrowseFeedback, type BrowsePrediction } from "./browsePrediction";

export type HomeBrowseReaction = "like" | "dislike" | "block" | "skip" | "glance" | "linger";

/** 隐式（无感）信号：滑动/停留/页内交互自动产生，权重远低于显式反馈 */
export const IMPLICIT_HOME_BROWSE_REACTIONS: ReadonlySet<HomeBrowseReaction> = new Set([
  "glance",
  "linger"
]);

export function isImplicitHomeBrowseReaction(reaction: HomeBrowseReaction): boolean {
  return IMPLICIT_HOME_BROWSE_REACTIONS.has(reaction);
}

export type HomeBrowsePrefs = {
  /** theme -> affinity；0.5 为中性，越大越常出现 */
  themeAffinity: Partial<Record<BrowseThemeId, number>>;
  /** host -> affinity；用于站点级别微调 */
  hostAffinity: Record<string, number>;
  /** host -> blockedAt(ms)；屏蔽后不再推荐 */
  hostBlockedAt: Record<string, number>;
  /** host -> lastAt(ms)；用于轻量去重/疲劳（可选） */
  hostLastAt: Record<string, number>;
  /** host -> cooldownUntil(ms)；不推/屏蔽后的硬性冷却窗口，此前绝不再出现 */
  hostCooldownUntil: Record<string, number>;
  /** 有界的近期主题和细分词反馈计数，兼容旧版偏好。 */
  prediction?: BrowsePrediction;
  version: 1;
};

const MIN_AFF = 0.08;
const MAX_AFF = 1.35;
const DEFAULT_AFF = 0.5;
/** 不推后冷却 30 分钟；屏蔽后冷却很久（实际靠 hostBlockedAt 永久排除，这里给个上限值兜底） */
const DISLIKE_COOLDOWN_MS = 30 * 60 * 1000;
const BLOCK_COOLDOWN_MS = 365 * 24 * 60 * 60 * 1000;

function clampAff(v: number): number {
  return Math.min(MAX_AFF, Math.max(MIN_AFF, v));
}

export function defaultHomeBrowsePrefs(): HomeBrowsePrefs {
  return {
    themeAffinity: {},
    hostAffinity: Object.create(null) as Record<string, number>,
    hostBlockedAt: Object.create(null) as Record<string, number>,
    hostLastAt: Object.create(null) as Record<string, number>,
    hostCooldownUntil: Object.create(null) as Record<string, number>,
    version: 1
  };
}

export function getThemeAffinity(p: HomeBrowsePrefs, theme: BrowseThemeId): number {
  return clampAff(p.themeAffinity[theme] ?? DEFAULT_AFF);
}

export function getHostAffinity(p: HomeBrowsePrefs, host: string): number {
  return clampAff(p.hostAffinity[host] ?? DEFAULT_AFF);
}

export function isHostBlocked(p: HomeBrowsePrefs, host: string): boolean {
  return typeof p.hostBlockedAt[host] === "number" && Number.isFinite(p.hostBlockedAt[host]);
}

/** 是否处于不推/屏蔽冷却中（选品时直接排除） */
export function isHostOnCooldown(p: HomeBrowsePrefs, host: string, now = Date.now()): boolean {
  const until = p.hostCooldownUntil?.[host];
  return typeof until === "number" && Number.isFinite(until) && until > now;
}

function bumpTheme(p: HomeBrowsePrefs, theme: BrowseThemeId, delta: number): void {
  const cur = p.themeAffinity[theme] ?? DEFAULT_AFF;
  p.themeAffinity[theme] = clampAff(cur + delta);
}

function bumpHost(p: HomeBrowsePrefs, host: string, delta: number): void {
  const cur = p.hostAffinity[host] ?? DEFAULT_AFF;
  p.hostAffinity[host] = clampAff(cur + delta);
}

export function recordHomeBrowseReaction(
  prefs: HomeBrowsePrefs,
  input: BrowseFeedback,
  reaction: HomeBrowseReaction,
  dwellMs: number,
  now = Date.now()
): HomeBrowsePrefs {
  if (input.implicit && (isHostBlocked(prefs, input.host) || isHostOnCooldown(prefs, input.host, now))) return prefs;
  const next: HomeBrowsePrefs = {
    ...prefs,
    themeAffinity: { ...(prefs.themeAffinity ?? {}) },
    hostAffinity: { ...(prefs.hostAffinity ?? Object.create(null)) },
    hostBlockedAt: { ...(prefs.hostBlockedAt ?? Object.create(null)) },
    hostLastAt: { ...(prefs.hostLastAt ?? Object.create(null)) },
    hostCooldownUntil: { ...(prefs.hostCooldownUntil ?? Object.create(null)) },
    version: 1
  };

  const host = input.host;
  const theme = input.theme;
  // The "dislike and close" action writes a dislike followed by a block. Learn it only once.
  const alreadyDisliked = reaction === "block" && isHostOnCooldown(prefs, host, now);
  next.hostLastAt[host] = now;
  if (!alreadyDisliked) next.prediction = learnBrowseFeedback(prefs.prediction, input, reaction, dwellMs, now);

  // dwell 作为“置信度”：停留越久，反馈越可信；但不要让它过度放大
  const dwell01 = Math.min(1, Math.max(0, dwellMs / 30_000));
  const w = (0.55 + dwell01 * 0.55) * (input.implicit && !input.bookmarked ? 0.55 : 1);

  if (reaction === "like") {
    // 显式点赞给予更强正反馈，确保该主题与同类好站占比迅速拉高
    bumpTheme(next, theme, 0.24 * w);
    bumpHost(next, host, 0.16 * w);
    // 取消屏蔽：用户主动喜欢，视为误屏蔽
    delete next.hostBlockedAt[host];
    delete next.hostCooldownUntil[host];
  } else if (reaction === "dislike") {
    bumpTheme(next, theme, -0.15 * w);
    bumpHost(next, host, -0.10 * w);
    // 硬性冷却：30 分钟内不再出现该站
    next.hostCooldownUntil[host] = now + DISLIKE_COOLDOWN_MS;
  } else if (reaction === "skip") {
    bumpTheme(next, theme, -0.04 * w);
  } else if (reaction === "glance") {
    // 无感负信号：一眼划走，弱化主题/站点
    // Quick scrolling alone must not permanently suppress an entire subject.
    if (dwellMs >= 1000 && getThemeAffinity(next, theme) > 0.32) bumpTheme(next, theme, -0.025 * w);
    bumpHost(next, host, -0.015 * w);
  } else if (reaction === "linger") {
    // 无感正信号：停留久或页内有交互（点链接、滚动），温和增强
    bumpTheme(next, theme, 0.05 * w);
    bumpHost(next, host, 0.03 * w);
  } else if (reaction === "block") {
    next.hostBlockedAt[host] = now;
    next.hostAffinity[host] = MIN_AFF;
    next.hostCooldownUntil[host] = now + BLOCK_COOLDOWN_MS;
    if (!alreadyDisliked) bumpTheme(next, theme, -0.08 * w);
  }

  return next;
}

export function normalizeHomeBrowsePrefs(raw: unknown): HomeBrowsePrefs {
  if (!raw || typeof raw !== "object") return defaultHomeBrowsePrefs();
  const o = raw as Record<string, unknown>;

  const themeAffinity: HomeBrowsePrefs["themeAffinity"] = {};
  if (o.themeAffinity && typeof o.themeAffinity === "object" && !Array.isArray(o.themeAffinity)) {
    for (const [k, v] of Object.entries(o.themeAffinity as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) themeAffinity[k as BrowseThemeId] = clampAff(v);
    }
  }

  const normalizeMap = (x: unknown): Record<string, number> => {
    const out: Record<string, number> = Object.create(null);
    if (!x || typeof x !== "object" || Array.isArray(x)) return out;
    for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
  };

  const hostAffinityRaw = normalizeMap(o.hostAffinity);
  const hostAffinity: Record<string, number> = Object.create(null);
  for (const [k, v] of Object.entries(hostAffinityRaw)) hostAffinity[k] = clampAff(v);

  const hostBlockedAt = normalizeMap(o.hostBlockedAt);
  const hostLastAt = normalizeMap(o.hostLastAt);
  const hostCooldownUntil = normalizeMap(o.hostCooldownUntil);

  return {
    themeAffinity,
    hostAffinity,
    hostBlockedAt,
    hostLastAt,
    hostCooldownUntil,
    prediction: normalizeBrowsePrediction(o.prediction),
    version: 1
  };
}

