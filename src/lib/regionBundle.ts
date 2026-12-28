/**
 * Runtime region bundle: picks Chinese originals or English add-on modules.
 */
import { CATALOG, TAG_LABELS as TAG_LABELS_ZH, type Moment } from "./catalog";
import { CATALOG as CATALOG_EN, TAG_LABELS as TAG_LABELS_EN } from "./catalog.en";
import { EMBEDDED_BROWSE_SITES } from "./homeBrowseSitePoolData";
import { EMBEDDED_BROWSE_SITES as EMBEDDED_BROWSE_SITES_EN } from "./homeBrowseSitePoolData.en";
import type { BrowseSiteSeed } from "./homeBrowseSitePoolData";
import {
  browseThemeLabel as browseThemeLabelZh,
  inferBrowseTheme as inferBrowseThemeZh,
  seedMatchesTheme
} from "./homeBrowseThemes";
import type { BrowseThemeId, BrowseThemeSource } from "./homeBrowseThemes";
export { seedMatchesTheme, type BrowseThemeId, type BrowseThemeSource };
import {
  browseThemeLabel as browseThemeLabelEn,
  inferBrowseTheme as inferBrowseThemeEn
} from "./homeBrowseThemes.en";
import { getAppLocale, isEnglishLocale } from "./appLocale";
import type { InterestDirections } from "./interestVector";
import { directionLabels } from "../en/labels";
import { LLM_PROVIDER_PRESETS } from "./llmProviderPresets";
import { LLM_PROVIDER_PRESETS_EN } from "./llmProviderPresets.en";
import type { LlmProviderPreset } from "./llmProviderPresets";

export function getEmbeddedBrowseSites(): BrowseSiteSeed[] {
  return isEnglishLocale() ? EMBEDDED_BROWSE_SITES_EN : EMBEDDED_BROWSE_SITES;
}

export function getCatalog(): Moment[] {
  return isEnglishLocale() ? CATALOG_EN : CATALOG;
}

export function momentByCatalogId(id: string): Moment | undefined {
  return getCatalog().find((m) => m.id === id);
}

export function getTagLabels(): Record<string, string> {
  return isEnglishLocale() ? TAG_LABELS_EN : TAG_LABELS_ZH;
}

/** Interest direction summary for sidebar (locale-aware). */
export function formatDirectionSummary(d: InterestDirections): string {
  const labels = directionLabels();
  return Object.entries(d)
    .filter(([, v]) => v >= 0.08)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k, v]) => `${labels[k] ?? k} ${(v * 100).toFixed(0)}%`)
    .join(" · ");
}

export function browseThemeLabel(theme: BrowseThemeId): string {
  return isEnglishLocale() ? browseThemeLabelEn(theme) : browseThemeLabelZh(theme);
}

export function inferBrowseTheme(source: BrowseThemeSource): BrowseThemeId {
  return isEnglishLocale() ? inferBrowseThemeEn(source) : inferBrowseThemeZh(source);
}

export function linkLabelBrowse(): string {
  return isEnglishLocale() ? "Browse" : "浏览";
}

export function linkLabelOpen(): string {
  return isEnglishLocale() ? "Open" : "打开";
}

export function discoveredSiteBlurb(host: string): string {
  return isEnglishLocale() ? `Discovered while browsing · ${host}` : `浏览时发现 · ${host}`;
}

export function linkLabelOpenWeb(): string {
  return isEnglishLocale() ? "Open page" : "打开网页";
}

export function linkLabelSearchLearn(): string {
  return isEnglishLocale() ? "Search to learn" : "搜索了解";
}

export function linkLabelSearch(): string {
  return isEnglishLocale() ? "Search" : "搜索";
}

/** For LLM recommend API */
export function llmRequestLocale(): "zh-CN" | "en-US" {
  return getAppLocale();
}

export function getLlmProviderPresets(): LlmProviderPreset[] {
  return isEnglishLocale() ? LLM_PROVIDER_PRESETS_EN : LLM_PROVIDER_PRESETS;
}
