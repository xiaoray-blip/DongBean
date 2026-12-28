// Revisions belong to individual switches. An old enabled flag alone is not consent.
type Consent = { enabled: boolean; consentVersion?: 1; revision?: number };

export function consentRevision(value: Consent): number {
  const revision = value.revision;
  return value.consentVersion === 1 && typeof revision === "number" && Number.isSafeInteger(revision) &&
    revision > 0 ? revision : 0;
}

export function hasConsent(value: Consent): boolean {
  return value.enabled === true && consentRevision(value) > 0;
}

function stamp(raw: Record<string, unknown>): Consent {
  const revision = consentRevision(raw as Consent);
  return revision ? { consentVersion: 1, revision, enabled: raw.enabled === true } : { enabled: false };
}

export type RealtimeCrawlerPrefs = Consent & {
  /** 后台轮询间隔（毫秒）—— 默认 5 分钟 */
  ambientIntervalMs: number;
  /** 同一主题两次踢的最小间隔（毫秒）—— 防止用户连点喜欢就连发 */
  perThemeCooldownMs: number;
  version: 1;
};

export function defaultRealtimeCrawlerPrefs(): RealtimeCrawlerPrefs {
  return {
    enabled: false,
    ambientIntervalMs: 5 * 60 * 1000,
    perThemeCooldownMs: 45 * 1000,
    version: 1
  };
}

export function normalizeRealtimeCrawlerPrefs(raw: unknown): RealtimeCrawlerPrefs {
  const def = defaultRealtimeCrawlerPrefs();
  if (!raw || typeof raw !== "object") return def;
  const o = raw as Record<string, unknown>;
  const num = (v: unknown, fb: number, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fb;
  return {
    ...stamp(o),
    ambientIntervalMs: num(o.ambientIntervalMs, def.ambientIntervalMs, 60_000, 30 * 60 * 1000),
    perThemeCooldownMs: num(o.perThemeCooldownMs, def.perThemeCooldownMs, 10_000, 5 * 60 * 1000),
    version: 1
  };
}

export type WebProxyPrefs = Consent & {
  /** Electron proxyRules，例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:7890 */
  proxyRules: string;
  /** Electron proxyBypassRules，默认跳过本机地址 */
  bypassRules: string;
  version: 1;
};

export function defaultWebProxyPrefs(): WebProxyPrefs {
  return { enabled: false, proxyRules: "", bypassRules: "<local>", version: 1 };
}

export function normalizeWebProxyPrefs(raw: unknown): WebProxyPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaultWebProxyPrefs();
  const o = raw as Record<string, unknown>;
  const proxyRules = typeof o.proxyRules === "string" ? o.proxyRules.trim().slice(0, 240) : "";
  const bypassRules =
    typeof o.bypassRules === "string" && o.bypassRules.trim()
      ? o.bypassRules.trim().slice(0, 240)
      : "<local>";
  return {
    ...stamp(o),
    ...(!proxyRules && { enabled: false }),
    proxyRules,
    bypassRules,
    version: 1
  };
}

type NetworkSettings = { realtimeCrawlerPrefs: RealtimeCrawlerPrefs; webProxyPrefs: WebProxyPrefs };

export function canDiscover(crawler: RealtimeCrawlerPrefs, proxy: WebProxyPrefs, privateMode: boolean): boolean {
  return !privateMode && hasConsent(crawler) && !proxy.enabled;
}

function choose<T extends Consent>(current: T, incoming: T): T {
  const a = consentRevision(current);
  const b = consentRevision(incoming);
  if (b > a || (a === b && current.enabled && !incoming.enabled)) return incoming;
  return current;
}

export function mergeNetworkSettings<T extends NetworkSettings>(current: T, incoming: NetworkSettings): T {
  const crawler = choose(current.realtimeCrawlerPrefs, incoming.realtimeCrawlerPrefs);
  const proxy = choose(current.webProxyPrefs, incoming.webProxyPrefs);
  if (crawler === current.realtimeCrawlerPrefs && proxy === current.webProxyPrefs) return current;
  return { ...current, realtimeCrawlerPrefs: crawler, webProxyPrefs: proxy };
}

export function normalizeNetworkSettings(profile: Partial<NetworkSettings>): NetworkSettings {
  return {
    realtimeCrawlerPrefs: normalizeRealtimeCrawlerPrefs(profile.realtimeCrawlerPrefs),
    webProxyPrefs: normalizeWebProxyPrefs(profile.webProxyPrefs)
  };
}

function nextRevision(current: Consent): number {
  return Math.max(Date.now(), consentRevision(current) + 1);
}

export function changeCrawler(current: RealtimeCrawlerPrefs, next: RealtimeCrawlerPrefs) {
  return normalizeRealtimeCrawlerPrefs({ ...next, consentVersion: 1, revision: nextRevision(current) });
}

export function changeProxy(current: WebProxyPrefs, next: WebProxyPrefs) {
  return normalizeWebProxyPrefs({ ...next, consentVersion: 1, revision: nextRevision(current) });
}
