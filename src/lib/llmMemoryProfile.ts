import type { AssistFeaturePrefs } from "./assistFeaturePrefs";
import { buildAgentMemorySnapshot } from "./agentMemory";
import type { HomeBrowsePrefs } from "./homeBrowsePrefs";
import { BROWSE_THEME_ORDER } from "./homeBrowseThemes";
import { browseThemeLabel } from "./regionBundle";
import type { SceneHint } from "./store";

export type LlmMemoryProfile = {
  scene: SceneHint;
  summary: string;
  positiveThemes: { theme: string; label: string; affinity: number }[];
  negativeThemes: { theme: string; label: string; affinity: number }[];
  favoriteHosts: { host: string; affinity: number }[];
  avoidedHosts: { host: string; affinity: number; blocked?: boolean }[];
  lovedAssistIds: string[];
  avoidedAssist: { id: string; title: string }[];
  sessionIntent?: {
    summary: string;
    activeThemes: string[];
    swipeCadence: string;
  };
  episodicHighlights?: {
    title: string;
    host: string;
    theme: string;
    valence: number;
    kind: string;
  }[];
  memoryFacts?: string[];
  recentSearches?: string[];
  updatedAt: number;
};

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

function themeRows(
  prefs: HomeBrowsePrefs,
  direction: "positive" | "negative"
): { theme: string; label: string; affinity: number }[] {
  const rows = BROWSE_THEME_ORDER.map((theme) => {
    const affinity = prefs.themeAffinity[theme] ?? 0.5;
    return { theme, label: browseThemeLabel(theme), affinity };
  }).filter((row) => (direction === "positive" ? row.affinity > 0.56 : row.affinity < 0.44));

  rows.sort((a, b) =>
    direction === "positive" ? b.affinity - a.affinity : a.affinity - b.affinity
  );
  return rows.slice(0, 8).map((row) => ({ ...row, affinity: rounded(row.affinity) }));
}

function hostRows(
  prefs: HomeBrowsePrefs,
  direction: "positive" | "negative"
): { host: string; affinity: number; blocked?: boolean }[] {
  const blocked = new Set(Object.keys(prefs.hostBlockedAt ?? {}));
  const rows = Object.entries(prefs.hostAffinity ?? {})
    .filter(([host, affinity]) => {
      if (!host || !Number.isFinite(affinity)) return false;
      if (direction === "positive") return affinity > 0.56 && !blocked.has(host);
      return affinity < 0.44 || blocked.has(host);
    })
    .sort((a, b) => {
      if (direction === "positive") return b[1] - a[1];
      const blockDelta = Number(blocked.has(b[0])) - Number(blocked.has(a[0]));
      return blockDelta || a[1] - b[1];
    })
    .slice(0, 10);

  return rows.map(([host, affinity]) => ({
    host,
    affinity: rounded(affinity),
    blocked: blocked.has(host) || undefined
  }));
}

function lovedAssistIds(prefs: AssistFeaturePrefs | undefined): string[] {
  if (!prefs) return [];
  return Object.values(prefs.lovedByScope)
    .flat()
    .filter((id, index, all) => id && all.indexOf(id) === index)
    .slice(0, 24);
}

function avoidedAssist(prefs: AssistFeaturePrefs | undefined): { id: string; title: string }[] {
  if (!prefs) return [];
  return prefs.blacklist
    .slice(-24)
    .reverse()
    .map((item) => ({ id: item.id, title: item.title }))
    .filter((item, index, all) => item.id && all.findIndex((x) => x.id === item.id) === index)
    .slice(0, 16);
}

function labels(rows: { label?: string; host?: string; title?: string }[], key: "label" | "host" | "title"): string {
  return rows
    .map((row) => row[key])
    .filter((value): value is string => Boolean(value))
    .slice(0, 5)
    .join("、");
}

export function buildLlmMemoryProfile(input: {
  homeBrowsePrefs: HomeBrowsePrefs;
  assistPrefs?: AssistFeaturePrefs;
  scene: SceneHint;
  privacyMode?: boolean;
}): LlmMemoryProfile {
  const positiveThemes = themeRows(input.homeBrowsePrefs, "positive");
  const negativeThemes = themeRows(input.homeBrowsePrefs, "negative");
  const favoriteHosts = hostRows(input.homeBrowsePrefs, "positive");
  const avoidedHosts = hostRows(input.homeBrowsePrefs, "negative");
  const loved = lovedAssistIds(input.assistPrefs);
  const avoided = avoidedAssist(input.assistPrefs);
  const agentMem = input.privacyMode ? null : buildAgentMemorySnapshot();

  const parts = [
    input.scene !== "none" ? `当前场景：${input.scene}` : "",
    agentMem?.sessionIntentSummary ? `短期意图：${agentMem.sessionIntentSummary}` : "",
    positiveThemes.length ? `偏好主题：${labels(positiveThemes, "label")}` : "",
    negativeThemes.length ? `少推主题：${labels(negativeThemes, "label")}` : "",
    favoriteHosts.length ? `偏好站点：${labels(favoriteHosts, "host")}` : "",
    avoidedHosts.length ? `避免站点：${labels(avoidedHosts, "host")}` : "",
    agentMem?.memoryFacts?.length ? `提炼记忆：${agentMem.memoryFacts.slice(0, 3).join("；")}` : "",
    loved.length ? `常用辅助：${loved.slice(0, 6).join("、")}` : "",
    avoided.length ? `不喜欢辅助：${labels(avoided, "title")}` : ""
  ].filter(Boolean);

  return {
    scene: input.scene,
    summary: parts.length ? parts.join("；") : "暂无稳定长期偏好，优先依据当前候选质量和上下文探索。",
    positiveThemes,
    negativeThemes,
    favoriteHosts: favoriteHosts.map(({ host, affinity }) => ({ host, affinity })),
    avoidedHosts,
    lovedAssistIds: loved,
    avoidedAssist: avoided,
    ...(agentMem
      ? {
          sessionIntent: {
            summary: agentMem.sessionIntentSummary,
            activeThemes: agentMem.activeThemes,
            swipeCadence: agentMem.swipeCadence
          },
          episodicHighlights: agentMem.episodicHighlights,
          memoryFacts: agentMem.memoryFacts,
          recentSearches: agentMem.recentSearches
        }
      : {}),
    updatedAt: Date.now()
  };
}
