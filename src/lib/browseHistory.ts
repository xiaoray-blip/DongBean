/**
 * 浏览历史记录 & 底部「喜欢的网站与常用网站」智能聚合（纯本机持久化）
 */

import type { HomeBrowseLibrary } from "./homeBrowseLibrary";
import type { HomeBrowsePrefs } from "./homeBrowsePrefs";
import { hostKeyFromHref } from "./browseSiteIdentity";
import { safeHttpsUrl } from "./safeUrl";

export type BrowseHistorySource = "search" | "assistant";

export type BrowseHistoryEntry = {
  id: string;
  title: string;
  href: string;
  host: string;
  themeLabel?: string;
  source?: BrowseHistorySource;
  visitCount: number;
  lastVisitedAt: number;
};

export type DockSiteItem = {
  key: string;
  title: string;
  shortTitle: string;
  href: string;
  host: string;
  kind: "favorite" | "frequent" | "starter";
  visitCount: number;
};

const STORAGE_KEY = "playmate-browse-history-v2";
const MAX_HISTORY_ITEMS = 120;

function cleanShortTitle(rawTitle: string, host: string): string {
  const cleaned = (rawTitle || "")
    .split(/[·|\-—–_:：]/)[0]
    ?.trim() ?? "";
  if (cleaned.length >= 1) {
    return cleaned.length > 8 ? `${cleaned.slice(0, 8)}` : cleaned;
  }
  const base = host.split(".")[0] || host;
  return base.slice(0, 8);
}

export function siteMonogram(title: string, host: string): string {
  const s = cleanShortTitle(title, host);
  const first = Array.from(s)[0] || Array.from(host)[0] || "W";
  return first.toUpperCase();
}

export function siteAccentHue(host: string): number {
  let h = 2166136261;
  for (let i = 0; i < host.length; i += 1) {
    h ^= host.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}

export function loadBrowseHistory(): BrowseHistoryEntry[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is BrowseHistoryEntry => Boolean(x && typeof x === "object" && typeof (x as BrowseHistoryEntry).href === "string"))
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function persistBrowseHistory(items: BrowseHistoryEntry[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    /* ignore storage quota */
  }
}

export function recordBrowseHistoryVisit(input: {
  title: string;
  href: string;
  themeLabel?: string;
  source?: BrowseHistorySource;
}): BrowseHistoryEntry[] {
  const href = safeHttpsUrl(input.href);
  if (!href) return loadBrowseHistory();
  const host = hostKeyFromHref(href);
  if (!host) return loadBrowseHistory();
  const title = (input.title || host).trim().slice(0, 90);
  const now = Date.now();
  const prev = loadBrowseHistory();
  const idx = prev.findIndex((it) => it.host === host || it.href === href);
  let next: BrowseHistoryEntry[];
  if (idx >= 0) {
    const existing = prev[idx]!;
    // 同一站点 6 秒内重复触发不重复累加次数
    const bump = now - existing.lastVisitedAt > 6000 ? 1 : 0;
    const updated: BrowseHistoryEntry = {
      ...existing,
      title: title || existing.title,
      href,
      themeLabel: input.themeLabel || existing.themeLabel,
      source: input.source || existing.source,
      visitCount: existing.visitCount + bump,
      lastVisitedAt: now
    };
    next = [updated, ...prev.slice(0, idx), ...prev.slice(idx + 1)];
  } else {
    const entry: BrowseHistoryEntry = {
      id: `hist-${host}-${now.toString(36)}`,
      title,
      href,
      host,
      themeLabel: input.themeLabel,
      source: input.source,
      visitCount: 1,
      lastVisitedAt: now
    };
    next = [entry, ...prev].slice(0, MAX_HISTORY_ITEMS);
  }
  persistBrowseHistory(next);
  return next;
}

export function removeBrowseHistoryItem(host: string): BrowseHistoryEntry[] {
  const next = loadBrowseHistory().filter((it) => it.host !== host);
  persistBrowseHistory(next);
  return next;
}

export function clearBrowseHistory(): BrowseHistoryEntry[] {
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  return [];
}

/**
 * 构建底部 Dock「收藏的网站」列表：严格只保留用户主动收藏的网站（★），简洁纯净无多余推荐。
 */
export function buildDockFavoriteAndFrequentSites(
  library: HomeBrowseLibrary,
  history: BrowseHistoryEntry[],
  prefs: HomeBrowsePrefs,
  limit = 48
): DockSiteItem[] {
  const out: DockSiteItem[] = [];
  const seenHosts = new Set<string>();
  const blocked = prefs.hostBlockedAt ?? {};
  const historyByHost = new Map(history.map((h) => [h.host, h]));

  const favorites = [...library.items]
    .filter((it) => it.kind === "favorite")
    .sort((a, b) => b.addedAt - a.addedAt);
  for (const fav of favorites) {
    const href = safeHttpsUrl(fav.href);
    if (!href) continue;
    const host = fav.host || hostKeyFromHref(href);
    if (!host || seenHosts.has(host) || blocked[host]) continue;
    seenHosts.add(host);
    out.push({
      key: `fav-${host}`,
      title: fav.title || host,
      shortTitle: cleanShortTitle(fav.title, host),
      href,
      host,
      kind: "favorite",
      visitCount: historyByHost.get(host)?.visitCount ?? 1
    });
    if (out.length >= limit) break;
  }

  return out;
}
