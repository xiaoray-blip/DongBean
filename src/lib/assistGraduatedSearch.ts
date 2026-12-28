import { isEnglishLocale } from "./appLocale";
import type { ParsedPlaybackContext } from "./windowTitleParse";
import type { DesktopFeatureContext } from "./desktopAppFeature";
import {
  discoveryQueriesForDesktop,
  resolveDesktopAppIdentity,
  shouldRunDesktopAutoDiscovery,
  type DesktopAppIdentity
} from "./desktopAppDiscovery";

/** 0=最具体（完整标题/词），数字越大搜索范围越宽 */
export type GraduatedSearchStep = {
  tier: number;
  query: string;
};

const TIER_BLURBS_ZH: Record<number, string> = {
  0: "完整标题或核心短语，最贴近当前页。",
  1: "拆分出的关键词，单独一条搜索。",
  2: "标签或次要词，单独搜索。",
  3: "在核心词上略扩范围（仍是一条查询）。",
  4: "情境相关的扩展查询。",
  5: "通用探索词，范围最广。"
};

const TIER_BLURBS_EN: Record<number, string> = {
  0: "Full title or core phrase — closest to the current page.",
  1: "Split keyword as its own search.",
  2: "Tag or secondary term as its own search.",
  3: "Slightly broader query on the core term.",
  4: "Context-related expanded query.",
  5: "Broad exploratory query."
};

export function graduatedSearchBlurb(tier: number): string {
  const m = isEnglishLocale() ? TIER_BLURBS_EN : TIER_BLURBS_ZH;
  return m[tier] ?? m[5]!;
}

function pushStep(steps: GraduatedSearchStep[], seen: Set<string>, tier: number, query: string): void {
  const q = query.trim().replace(/\s+/g, " ");
  if (q.length < 2 || seen.has(q)) return;
  seen.add(q);
  steps.push({ tier, query: q });
}

/** 网页：从具体到分开关键词，再逐步扩大范围（每条仅一个搜索词串） */
export function buildGraduatedSearchSteps(
  parsed: ParsedPlaybackContext,
  phrase: string
): GraduatedSearchStep[] {
  const steps: GraduatedSearchStep[] = [];
  const seen = new Set<string>();
  const confident = parsed.confidence !== "low";

  if (confident && phrase) pushStep(steps, seen, 0, phrase);
  if (confident && parsed.displayTitle && parsed.displayTitle !== phrase) {
    pushStep(steps, seen, 0, parsed.displayTitle);
  }

  for (const k of parsed.keywords) pushStep(steps, seen, 1, k);
  for (const tag of parsed.tags) pushStep(steps, seen, 2, tag);

  const core = phrase || parsed.keywords[0] || parsed.displayTitle;
  if (core && confident) {
    for (const mod of ["教程", "入门", "技巧", "原理", "评测", "攻略"]) {
      pushStep(steps, seen, 3, `${core} ${mod}`);
    }
  }

  if (core) {
    for (const mod of ["推荐", "热门", "合集", "2025", "最新"]) {
      pushStep(steps, seen, 4, `${core} ${mod}`);
    }
  }

  for (const broad of ["教程", "入门", "技巧", "热门", "推荐"]) {
    pushStep(steps, seen, 5, broad);
  }

  return steps.sort((a, b) => a.tier - b.tier || a.query.length - b.query.length);
}

const CURSOR_AI_QUERIES = [
  "Cursor Composer 技巧",
  "cursor rules 示例",
  "Cursor Chat 提示词",
  "Cursor Agent 多文件",
  "cursor tab 补全",
  "AI 代码审查",
  "提示词 减少幻觉"
];

const OFFICE_EXPAND = ["模板", "快捷键", "排版", "公式", "图表", "协作"];

/** 桌面情境：文件名/主题 → 拆分 → 略扩 → 通用 */
export function buildDesktopGraduatedSteps(
  desktop: DesktopFeatureContext,
  signals?: { process: string; exePath: string; product: string },
  identity?: DesktopAppIdentity
): GraduatedSearchStep[] {
  const steps: GraduatedSearchStep[] = [];
  const seen = new Set<string>();
  const subj = desktop.subjectHint?.trim() ?? "";

  const appId =
    identity ??
    (signals && shouldRunDesktopAutoDiscovery(desktop.app, desktop.feature)
      ? resolveDesktopAppIdentity(
          signals.process,
          signals.exePath,
          signals.product,
          desktop.subjectHint
        )
      : null);

  if (appId) {
    for (const q of discoveryQueriesForDesktop(appId, subj)) {
      pushStep(steps, seen, 0, q);
    }
    pushStep(steps, seen, 1, appId.displayName);
  }

  if (subj) pushStep(steps, seen, 0, subj);

  const noExt = subj.replace(/\.[a-z0-9]{1,6}$/i, "").trim();
  if (noExt && noExt !== subj) pushStep(steps, seen, 1, noExt);

  const nameParts = noExt
    .split(/[/\\]/)
    .pop()
    ?.split(/[\s._-]+/)
    .filter((p) => p.length >= 2 && !/^(tsx?|jsx?|py|go|rs|md|json)$/i.test(p));
  if (nameParts) {
    for (const p of nameParts.slice(0, 4)) pushStep(steps, seen, 1, p);
  }

  pushStep(steps, seen, 2, desktop.featureLabel);
  if (desktop.appLabel !== desktop.featureLabel) pushStep(steps, seen, 2, desktop.appLabel);

  const core = subj || desktop.featureLabel;
  if (core) {
    const mods =
      desktop.app === "cursor" || desktop.feature === "cursor_ai"
        ? ["教程", "报错", "示例", "配置", "技巧"]
        : desktop.feature.startsWith("office_")
          ? OFFICE_EXPAND.slice(0, 5)
          : ["教程", "命令", "排错", "技巧", "示例"];
    for (const m of mods) pushStep(steps, seen, 3, `${core} ${m}`);
  }

  if (desktop.app === "cursor" || desktop.feature === "cursor_ai") {
    for (const q of CURSOR_AI_QUERIES) pushStep(steps, seen, 4, q);
  }

  for (const broad of ["教程", "技巧", "入门", "最佳实践"]) {
    pushStep(steps, seen, 5, broad);
  }

  return steps.sort((a, b) => a.tier - b.tier || a.query.length - b.query.length);
}

export function slugQueryForId(query: string): string {
  const s = query.slice(0, 28).replace(/[^\w\u4e00-\u9fff]+/gi, "-");
  return s || "q";
}
