import type { RankModel } from "../../server/lib/rankFusion.mjs";
import { renderBlocked, renderGrade } from "./renderQuality";
import { browsePredictor } from "./browsePrediction";
import { getHostAffinity, isHostBlocked, isHostOnCooldown, type HomeBrowsePrefs } from "./homeBrowsePrefs";
import { BROWSE_THEME_ORDER, type BrowseThemeId } from "./homeBrowseThemes";
import type { BrowseSiteSeed } from "./homeBrowseSitePoolData";
import { computeCandidateMemorySignals } from "./agentMemory";
import { computeThemeUcbBonus, scoreCandidateWithSmallModel } from "./localSmallModel";

export type BrowseBand = "core" | "adjacent" | "explore";
export type BrowseRankOptions = {
  mode?: "normal" | "fresh";
  allowedThemes?: ReadonlySet<BrowseThemeId> | null;
  blockedThemes?: ReadonlySet<BrowseThemeId>;
  seenHosts?: ReadonlySet<string>;
  seenHrefs?: ReadonlySet<string>;
  pressure?: boolean;
  likedTheme?: BrowseThemeId;
  activeIndex?: number;
  current?: boolean;
  limit?: number;
  // Supplied only by an evaluated local policy. Never read a model or a
  // gate decision directly from preferences, a page or the assistant.
  candidate?: {
    model: RankModel; previousAlpha: number; eligible: boolean; g4Passed: boolean;
    hour: number; anchorMatch: (host:string) => number;
  };
};

export type BrowseMetadata = {
  qualityScore?: number;
  performance?: BrowseSiteSeed["performance"];
  tags?: readonly string[];
  origin?: "live" | "discovered" | "pool";
};

type Item = BrowseMetadata & { title: string; blurb?: string; href: string };
type Evidence = { loading: number; loadingEstimated: boolean; unavailable: boolean; lastAt: number };

// An edge means that one topic can fill an adjacent slot for another.
// These relationships are local hints, never permission to override a block.
const groups: BrowseThemeId[][] = [
  ["dev","ai","tool"], ["dev","learn","science"], ["design","tool","photography"],
  ["design","wallpaper","photography"], ["anime","wallpaper","game"],
  ["game","livestream","sports"], ["video","anime","livestream"], ["video","music","dance"],
  ["funny","social","gossip"], ["social","news","livestream"], ["read","literature","anime"],
  ["read","encyclopedia","learn"], ["science","encyclopedia","news"], ["travel","weather","map"],
  ["travel","food","photography"], ["travel","auto","map"], ["life","home","parent"],
  ["life","pet","food"], ["health","fitness","sports"], ["fashion","beauty","shop"],
  ["home","design","shop"], ["job","learn","tool"], ["finance","news","job"]
];
const edges = new Map<BrowseThemeId, Set<BrowseThemeId>>();
for (const group of groups) {
  for (const from of group) {
    const to = edges.get(from) ?? new Set<BrowseThemeId>();
    for (const member of group) if (member !== from) to.add(member);
    edges.set(from, to);
  }
}

const normalCycle: BrowseBand[] = [
  "core","core","adjacent","core","explore","core","core","adjacent","core","core",
  "explore","core","core","adjacent","core","core","explore","core","adjacent","core"
];

/** Every full 20-item window aims for 13/4/3 when all bands have supply. */
export function targetBand(position: number, mode: BrowseRankOptions["mode"] = "normal"): BrowseBand {
  const index = position % normalCycle.length;
  if (mode === "fresh" && (index === 3 || index === 15)) return "explore";
  return normalCycle[index]!;
}

export function qualityPoints(quality?: number): number {
  if (quality == null) return 70; // Conservative prior for an unmeasured local seed.
  if (!Number.isFinite(quality) || quality < 0 || quality > 100) return 0;
  return Math.round(quality <= 1 ? quality * 100 : quality);
}

const LIVE_QUALITY_MIN = 70;

// Live discoveries need a measured score. An unmeasured seed keeps the
// general prior above for ranking, but cannot displace a qualified site.
export function hasLiveQuality(quality?: number): boolean {
  return quality != null && qualityPoints(quality) >= LIVE_QUALITY_MIN;
}

// Only in-process object identity can carry a receipt from S2 into a slide.
// Neither a matching URL nor a serialized "live" origin is a grant.
const BOOST_WINDOW_MS = 30 * 60_000;
const BOOST_LIMIT = 3;
type LiveReceipt = { host: string; href: string; theme?: BrowseThemeId; title: string; expiresAt: number };
const receipts = new WeakMap<object, LiveReceipt>();

export function inheritLiveBoost(seed: BrowseSiteSeed, slide: Item) {
  const grant = receipts.get(seed);
  if (grant) receipts.set(slide, grant);
}

/** Owned and revoked by the current local discovery queue. */
export function createLiveBoostWindow() {
  const active = new Map<string, LiveReceipt>();
  function revokeIf(remove: (host: string, expiresAt: number) => boolean) {
    for (const [host, grant] of active) {
      if (!remove(host, grant.expiresAt)) continue;
      grant.expiresAt = 0; // Also invalidate slides already retained by the feed.
      active.delete(host);
    }
  }
  function grant(seed: BrowseSiteSeed, host: string, now: number) {
    revokeIf((_host, expiresAt) => expiresAt <= now);
    if (active.has(host) || active.size >= BOOST_LIMIT) return;
    const receipt = { host, href: seed.href, title: seed.title, theme: seed.theme, expiresAt: now + BOOST_WINDOW_MS };
    active.set(host, receipt);
    receipts.set(seed, receipt);
  }
  return { grant, revokeIf };
}

function hasLiveBoost(item: Item, theme: BrowseThemeId, host: string, now: number) {
  const receipt = receipts.get(item);
  return receipt && receipt.host === host && receipt.theme === theme && receipt.href === item.href &&
    receipt.title === item.title && now >= receipt.expiresAt - BOOST_WINDOW_MS && now < receipt.expiresAt;
}

const points = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function allowedBrowseSite(
  theme: BrowseThemeId, host: string, item: BrowseMetadata, prefs: HomeBrowsePrefs, options: BrowseRankOptions,
  now = Date.now()
): boolean {
  if (!host || renderBlocked(host, "webview", now) || options.blockedThemes?.has(theme) || (options.allowedThemes && !options.allowedThemes.has(theme))) return false;
  if ((prefs.themeAffinity[theme] ?? 0.5) < 0.28 || getHostAffinity(prefs, host) < 0.22) return false;
  if (isHostBlocked(prefs, host) || isHostOnCooldown(prefs, host, now)) return false;
  const quality = qualityPoints(item.qualityScore);
  return quality >= (options.pressure || item.origin === "live" ? LIVE_QUALITY_MIN : 60);
}

/** Build a single snapshot per batch so that metadata is scored against the same preferences. */
export function browseRanker(prefs: HomeBrowsePrefs, options: BrowseRankOptions = {}, now = Date.now()) {
  const model = browsePredictor(prefs, now);
  const core = new Set(BROWSE_THEME_ORDER.filter(theme =>
    model.affinity(theme) >= 0.56 && (prefs.themeAffinity[theme] ?? 0.5) >= 0.28 &&
    !options.blockedThemes?.has(theme) && (!options.allowedThemes || options.allowedThemes.has(theme))));
  const adjacent = new Set<BrowseThemeId>();
  for (const theme of core) {
    for (const neighbor of edges.get(theme) ?? []) {
      if (!core.has(neighbor) && model.affinity(neighbor) >= 0.45) adjacent.add(neighbor);
    }
  }
  const band = (theme: BrowseThemeId): BrowseBand =>
    core.has(theme) ? "core" : adjacent.has(theme) ? "adjacent" : "explore";

  function assess(item: Item, theme: BrowseThemeId, host: string, evidence: Evidence, ready = false) {
    const observed = renderGrade(host);
    const initial = qualityPoints(item.qualityScore);
    // Positive evidence affects ranking only. Admission still checks the
    // original score, explicit blocks and cooldowns above even on warm slots.
    const quality = observed === "D" ? Math.min(59, initial)
      : observed === "S" && initial >= 60 ? Math.max(90, initial) : initial;
    const grade = quality >= 90 ? "S" : quality >= 80 ? "A" : quality >= 70 ? "B" : quality >= 60 ? "C" : "D";
    const { loading, loadingEstimated } = evidence;
    const lastAt = Math.max(evidence.lastAt, prefs.hostLastAt[host] ?? 0);
    const age = options.current || !lastAt ? Infinity : Math.max(0, now - lastAt);
    const freshness = points(age / (30 * 86400000) * 100);
    const detail = model.detail(item.title, [item.tags?.slice(0, 8).join(" "), item.blurb].filter(Boolean).join(" "));
    const recent = model.recent(theme);
    const prior = prefs.themeAffinity[theme] ?? 0.5;
    const memory = computeCandidateMemorySignals({title:item.title, blurb:item.blurb, host, theme}, now);
    const ucbBonus = computeThemeUcbBonus(theme);
    // Match the raw feature used by trainSmallModelFromFeedback. Changing
    // its scale here would invalidate already learned per-user weights.
    const hostAff = getHostAffinity(prefs, host);
    const hostBonus = Math.max(0, hostAff - 0.5) / 0.85 * 12;
    const hostPenalty = Math.max(0, 0.5 - hostAff) * 32;
    const learned = scoreCandidateWithSmallModel({
      ...memory, themeAff:prior, hostAff, perfScore:loading / 100, qualityScore:quality / 100, ucbBonus
    });
    const category = band(theme);
    const interest = points(50 + (prior - 0.5) * 88 + memory.memorySim * 24 +
      (category === "adjacent" ? 10 : 0) + hostBonus);
    const intent = points(50 + recent * 62 + detail * 55 + memory.sessionSim * 18 + (learned - 0.65) * 10);
    const exploration = points(ucbBonus * 60 + (category === "explore" ? 40 : category === "adjacent" ? 24 : 5));
    const negative = points(memory.memoryRepel * 12 + Math.max(0, -detail) * 20 + Math.max(0, -recent) * 16 + hostPenalty);
    const fatigue = 25 * 2 ** (-age / (36 * 3_600_000));
    const eligible = allowedBrowseSite(theme, host, item, prefs, options, now) && (ready || !evidence.unavailable) &&
      !(recent < -0.48 && prior < 0.5) && detail > -0.6;
    const liveBoost = eligible && !lastAt && hasLiveBoost(item, theme, host, now) ? 8 : 0;
    const score = points(interest * 0.35 + intent * 0.20 + quality * 0.15 + loading * 0.15 +
      freshness * 0.10 + exploration * 0.05 - negative - fatigue + liveBoost);
    return { score, liveBoost, hostNorm:hostAff / 1.35, quality, qualityEstimated: !observed && item.qualityScore == null, interest, intent, loading,
      loadingEstimated, freshness, exploration, negative, fatigue, grade, band:category, eligible, detail } as const;
  }

  return { band, assess, affinity: model.affinity, personalized: core.size > 0 };
}
