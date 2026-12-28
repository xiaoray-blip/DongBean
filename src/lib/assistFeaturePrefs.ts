/** 辅助功能（① 辅助当前功能 / 网页辅助链接）的用户评判 */

import { withAssistFeatureHref } from "./assistFeatureLink";

export type AssistFeatureReaction = "love" | "like" | "dislike";

export type AssistIdleEntry = { id: string; since: number };

export type AssistScopeModeState = {
  familiarIds: string[];
  idle: AssistIdleEntry[];
  bootstrap: boolean;
  pid: {
    familiarRatio: number;
    idleReturnMs: number;
    integralFR: number;
    integralIdle: number;
    lastPidAt: number;
    lastMeasure: number;
  };
  implicit: Record<
    string,
    { score: number; opens: number; skips: number; picks: number; lastAt: number }
  >;
};

export type AssistBlacklistEntry = {
  id: string;
  scope: string;
  title: string;
  at: number;
};

export type AssistFeaturePrefs = {
  /** 各情境下「超爱」条目 id，数组靠前 = 列表越靠前 */
  lovedByScope: Record<string, string[]>;
  blacklist: AssistBlacklistEntry[];
  /** scope::id → 亲和分（喜欢/超爱升高，不喜欢降低） */
  affinity: Record<string, number>;
  /** 各情境：熟悉 / 新鲜 / 闲置 与 PID 参数 */
  modeByScope: Record<string, AssistScopeModeState>;
};

export function assistAffinityKey(scope: string, id: string): string {
  return `${scope}::${id}`;
}

export function getAssistAffinity(prefs: AssistFeaturePrefs, scope: string, id: string): number {
  return prefs.affinity[assistAffinityKey(scope, id)] ?? 0.5;
}

function setAssistAffinity(
  affinity: Record<string, number>,
  scope: string,
  id: string,
  delta: number
): void {
  const key = assistAffinityKey(scope, id);
  const cur = affinity[key] ?? 0.5;
  affinity[key] = Math.min(1.35, Math.max(0.08, cur + delta));
}

export type AssistFeatureItem = {
  id: string;
  title: string;
  blurb: string;
  href?: string;
  linkLabel: string;
  catalogId?: string;
  /** 浏览器四级递进 1–4，用于角标展示 */
  browseTier?: 1 | 2 | 3 | 4;
  browseTierLabel?: string;
};

export function defaultAssistFeaturePrefs(): AssistFeaturePrefs {
  return { lovedByScope: {}, blacklist: [], affinity: {}, modeByScope: {} };
}

export function desktopAssistScopeKey(app: string, feature: string): string {
  return `desktop:${app}:${feature}`;
}

export function browserAssistScopeKey(primaryContext: string, hostsKey = ""): string {
  return `browser:${primaryContext}:${hostsKey}`;
}

export function isAssistBlacklisted(
  prefs: AssistFeaturePrefs,
  scope: string,
  id: string
): boolean {
  return prefs.blacklist.some((b) => b.scope === scope && b.id === id);
}

export function isAssistLoved(
  prefs: AssistFeaturePrefs,
  scope: string,
  id: string
): boolean {
  return (prefs.lovedByScope[scope] ?? []).includes(id);
}

export function recordAssistReaction(
  prefs: AssistFeaturePrefs,
  scope: string,
  item: Pick<AssistFeatureItem, "id" | "title">,
  reaction: AssistFeatureReaction
): AssistFeaturePrefs {
  const lovedByScope = { ...prefs.lovedByScope };
  let blacklist = [...prefs.blacklist];
  const affinity = { ...prefs.affinity };

  if (reaction === "love") {
    const cur = lovedByScope[scope] ?? [];
    if (cur.includes(item.id)) {
      lovedByScope[scope] = cur.filter((id) => id !== item.id);
      setAssistAffinity(affinity, scope, item.id, -0.1);
    } else {
      blacklist = blacklist.filter((b) => !(b.scope === scope && b.id === item.id));
      lovedByScope[scope] = [item.id, ...cur.filter((id) => id !== item.id)];
      setAssistAffinity(affinity, scope, item.id, 0.2);
    }
  } else if (reaction === "like") {
    blacklist = blacklist.filter((b) => !(b.scope === scope && b.id === item.id));
    setAssistAffinity(affinity, scope, item.id, 0.11);
  } else if (reaction === "dislike") {
    if (!blacklist.some((b) => b.scope === scope && b.id === item.id)) {
      blacklist.push({ id: item.id, scope, title: item.title, at: Date.now() });
    }
    const cur = lovedByScope[scope] ?? [];
    lovedByScope[scope] = cur.filter((id) => id !== item.id);
    setAssistAffinity(affinity, scope, item.id, -0.12);
  }

  return { lovedByScope, blacklist, affinity, modeByScope: prefs.modeByScope };
}

export function removeFromAssistBlacklist(
  prefs: AssistFeaturePrefs,
  scope: string,
  id: string
): AssistFeaturePrefs {
  return {
    ...prefs,
    blacklist: prefs.blacklist.filter((b) => !(b.scope === scope && b.id === id))
  };
}

export function bumpAssistAffinity(
  prefs: AssistFeaturePrefs,
  scope: string,
  id: string,
  delta: number
): AssistFeaturePrefs {
  const affinity = { ...prefs.affinity };
  setAssistAffinity(affinity, scope, id, delta);
  return { ...prefs, affinity };
}

/** 「换一个」：优先换未展示且未拉黑的；池较小时允许在已展示条目中轮换 */
export function pickAssistSkipReplacement<T extends AssistFeatureItem>(
  pool: T[],
  visible: T[],
  replaceId: string,
  scope: string,
  prefs: AssistFeaturePrefs,
  rotateSeed: number
): { item: T | null; nextSeed: number } {
  if (pool.length <= 1) return { item: null, nextSeed: rotateSeed };
  const visibleIds = new Set(visible.map((v) => v.id));
  const notBlocked = (p: T) =>
    p.id !== replaceId && !isAssistBlacklisted(prefs, scope, p.id);
  let candidates = pool.filter((p) => notBlocked(p) && !visibleIds.has(p.id));
  if (!candidates.length) {
    candidates = pool.filter(notBlocked);
  }
  if (!candidates.length) return { item: null, nextSeed: rotateSeed };
  const idx = rotateSeed % candidates.length;
  return { item: candidates[idx]!, nextSeed: rotateSeed + 1 };
}

export function normalizeAssistFeaturePrefs(raw: unknown): AssistFeaturePrefs {
  if (!raw || typeof raw !== "object") return defaultAssistFeaturePrefs();
  const o = raw as Record<string, unknown>;
  const lovedByScope: Record<string, string[]> = {};
  if (o.lovedByScope && typeof o.lovedByScope === "object" && !Array.isArray(o.lovedByScope)) {
    for (const [k, v] of Object.entries(o.lovedByScope as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        lovedByScope[k] = v.filter((id): id is string => typeof id === "string" && id.length > 0);
      }
    }
  }
  const blacklist: AssistBlacklistEntry[] = [];
  if (Array.isArray(o.blacklist)) {
    for (const e of o.blacklist) {
      if (!e || typeof e !== "object") continue;
      const b = e as Record<string, unknown>;
      if (
        typeof b.id === "string" &&
        typeof b.scope === "string" &&
        typeof b.title === "string" &&
        typeof b.at === "number"
      ) {
        blacklist.push({
          id: b.id,
          scope: b.scope,
          title: b.title.slice(0, 120),
          at: b.at
        });
      }
    }
  }
  const affinity: Record<string, number> = {};
  if (o.affinity && typeof o.affinity === "object" && !Array.isArray(o.affinity)) {
    for (const [k, v] of Object.entries(o.affinity as Record<string, unknown>)) {
      if (typeof k === "string" && typeof v === "number" && Number.isFinite(v)) {
        affinity[k] = Math.min(1.35, Math.max(0.08, v));
      }
    }
  }
  const modeByScope: Record<string, AssistScopeModeState> = {};
  if (o.modeByScope && typeof o.modeByScope === "object" && !Array.isArray(o.modeByScope)) {
    for (const [scope, v] of Object.entries(o.modeByScope as Record<string, unknown>)) {
      if (!v || typeof v !== "object") continue;
      const m = v as Record<string, unknown>;
      const familiarIds = Array.isArray(m.familiarIds)
        ? m.familiarIds.filter((id): id is string => typeof id === "string")
        : [];
      const idle: AssistIdleEntry[] = [];
      if (Array.isArray(m.idle)) {
        for (const e of m.idle) {
          if (!e || typeof e !== "object") continue;
          const x = e as Record<string, unknown>;
          if (typeof x.id === "string" && typeof x.since === "number") {
            idle.push({ id: x.id, since: x.since });
          }
        }
      }
      const pidRaw = m.pid && typeof m.pid === "object" ? (m.pid as Record<string, unknown>) : {};
      const implicit: AssistScopeModeState["implicit"] = {};
      if (m.implicit && typeof m.implicit === "object" && !Array.isArray(m.implicit)) {
        for (const [k, val] of Object.entries(m.implicit as Record<string, unknown>)) {
          if (!val || typeof val !== "object") continue;
          const r = val as Record<string, unknown>;
          implicit[k] = {
            score: typeof r.score === "number" ? Math.min(1, Math.max(-1, r.score)) : 0,
            opens: typeof r.opens === "number" ? r.opens : 0,
            skips: typeof r.skips === "number" ? r.skips : 0,
            picks: typeof r.picks === "number" ? r.picks : 0,
            lastAt: typeof r.lastAt === "number" ? r.lastAt : 0
          };
        }
      }
      modeByScope[scope] = {
        familiarIds: familiarIds.slice(0, 80),
        idle: idle.slice(0, 120),
        bootstrap: m.bootstrap !== false,
        pid: {
          familiarRatio:
            typeof pidRaw.familiarRatio === "number"
              ? Math.min(0.78, Math.max(0.22, pidRaw.familiarRatio))
              : 0.45,
          idleReturnMs:
            typeof pidRaw.idleReturnMs === "number"
              ? Math.min(30 * 86400000, Math.max(2 * 86400000, pidRaw.idleReturnMs))
              : 5 * 86400000,
          integralFR: typeof pidRaw.integralFR === "number" ? pidRaw.integralFR : 0,
          integralIdle: typeof pidRaw.integralIdle === "number" ? pidRaw.integralIdle : 0,
          lastPidAt: typeof pidRaw.lastPidAt === "number" ? pidRaw.lastPidAt : Date.now(),
          lastMeasure: typeof pidRaw.lastMeasure === "number" ? pidRaw.lastMeasure : 0.5
        },
        implicit
      };
    }
  }
  return { lovedByScope, blacklist: blacklist.slice(-200), affinity, modeByScope };
}

export function assistItemFromDesktop(rec: {
  id: string;
  title: string;
  blurb: string;
  href?: string;
  linkLabel: string;
  catalogId?: string;
}): AssistFeatureItem {
  return withAssistFeatureHref({
    id: rec.id,
    title: rec.title,
    blurb: rec.blurb,
    href: rec.href,
    linkLabel: rec.linkLabel,
    catalogId: rec.catalogId
  });
}

export function assistItemFromWeb(rec: {
  id: string;
  title: string;
  blurb: string;
  href: string;
  linkLabel: string;
  tier?: 1 | 2 | 3 | 4;
  tierLabel?: string;
}): AssistFeatureItem {
  return withAssistFeatureHref({
    id: rec.id,
    title: rec.title,
    blurb: rec.blurb,
    href: rec.href,
    linkLabel: rec.linkLabel,
    browseTier: rec.tier,
    browseTierLabel: rec.tierLabel
  });
}
