import { hostKeyFromHref } from "./browseSiteIdentity";

const THEME_IDS = [
  "video",
  "anime",
  "music",
  "ai",
  "game",
  "dance",
  "funny",
  "livestream",
  "wallpaper",
  "shop",
  "social",
  "news",
  "literature",
  "encyclopedia",
  "read",
  "travel",
  "food",
  "life",
  "weather",
  "map",
  "sports",
  "fitness",
  "health",
  "parent",
  "fashion",
  "beauty",
  "learn",
  "dev",
  "tool",
  "design",
  "photography",
  "science",
  "auto",
  "finance",
  "home",
  "job",
  "gossip",
  "pet",
  "other"
] as const;

export type BrowseThemeId = (typeof THEME_IDS)[number];
export const BROWSE_THEME_ORDER: BrowseThemeId[] = [...THEME_IDS];

export type BrowseThemeSource = {
  title?: string;
  href?: string;
  blurb?: string;
  linkLabel?: string;
  theme?: BrowseThemeId;
};

export type Rule = { theme: BrowseThemeId; re: RegExp };

export function createBrowseThemeRules(
  labels: Record<BrowseThemeId, string>,
  hosts: readonly Rule[],
  text: readonly Rule[]
) {
  function match(rules: readonly Rule[], value: string) {
    return rules.find(({ re }) => re.test(value))?.theme;
  }

  function inferBrowseTheme(source: BrowseThemeSource): BrowseThemeId {
    if (source.theme && Object.hasOwn(labels, source.theme)) return source.theme;
    const { title = "", blurb = "", linkLabel = "", href = "" } = source;
    const host = href ? hostKeyFromHref(href) : "";
    const byHost = host ? match(hosts, host) : undefined;
    return byHost ?? match(text, [title, blurb, linkLabel, host, href].join(" ")) ?? "other";
  }

  return { inferBrowseTheme, browseThemeLabel: (theme: BrowseThemeId) => labels[theme] };
}

/** 严格主题匹配：仅当 seed 已显式声明 theme 时才视为同主题。 */
export function seedMatchesTheme(seed: BrowseThemeSource, theme: BrowseThemeId): boolean {
  return seed.theme === theme;
}

export function shuffleBrowseThemes(seed: number): BrowseThemeId[] {
  const arr = [...BROWSE_THEME_ORDER];
  let s = seed + 17;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

function rand01(seed: number): number {
  let x = (seed | 0) ^ 0x9e3779b9;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return ((x >>> 0) % 1_000_000) / 1_000_000;
}

export function orderBrowseThemesByAffinity(
  seed: number,
  themeAffinity?: Partial<Record<BrowseThemeId, number>>,
  _mode: "normal" | "fresh" = "normal"
): BrowseThemeId[] {
  if (!themeAffinity) return shuffleBrowseThemes(seed);
  // fresh 模式不再"换主题"——主题排序依旧按用户偏好，由 pickFromCandidates 在同主题内换站。
  const scored = BROWSE_THEME_ORDER.map((t, i) => {
    const a = themeAffinity[t] ?? 0.5;
    const jitter = (rand01(seed + i * 97) - 0.5) * 0.08;
    return { t, s: a + jitter };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored.map((x) => x.t);
}
