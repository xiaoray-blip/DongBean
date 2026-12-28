/**
 * 网页候选槽位 URL 匹配与无痕重排纯逻辑
 */

import { isChromiumErrorPageUrl } from "./networkStatus";
import type { HomeBrowseSlide } from "./homeBrowseFeed";
import { homeBrowseSlideFromLlmRecommendation, slideHostKey } from "./homeBrowseFeed";
import type { LlmRecommendResponse } from "./llmRecommend";

export const FRAME_BLANK_URL = "about:blank";

export function urlsEqual(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}

/** 提取可比较的站点根域（处理 www./m./二级站点重定向，如 bilibili.com <-> www.bilibili.com） */
export function registrableSiteKey(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/\.$/, "");
    const parts = host.split(".").filter(Boolean);
    if (parts.length <= 2) return host;
    const last2 = parts.slice(-2).join(".");
    const multiPartTlds = new Set([
      "com.cn",
      "net.cn",
      "org.cn",
      "gov.cn",
      "edu.cn",
      "co.uk",
      "co.jp",
      "com.hk",
      "com.tw",
      "com.au"
    ]);
    if (multiPartTlds.has(last2) && parts.length >= 3) {
      return parts.slice(-3).join(".");
    }
    return last2;
  } catch {
    return "";
  }
}

/**
 * 判断实际加载完成的 URL 是否对应目标 URL：
 * - 完全一致直接返回 true
 * - 同源或同主域重定向（如 https://bilibili.com/ -> https://www.bilibili.com/、/ -> /explore、# 路由）返回 true
 * - 拒绝 about:blank、chromium 错误页、跨站劫持页
 */
export function pageLoadedMatchesTarget(
  cur: string,
  target: string,
  allowSameSiteRedirect = true
): boolean {
  if (!cur || cur === FRAME_BLANK_URL || isChromiumErrorPageUrl(cur)) return false;
  if (!target || target === FRAME_BLANK_URL) return false;
  if (urlsEqual(cur, target)) return true;
  if (!allowSameSiteRedirect) return false;
  try {
    const cu = new URL(cur);
    const tu = new URL(target);
    if (cu.protocol !== "https:" && cu.protocol !== "http:") return false;
    if (cu.origin === tu.origin) return true;
    const cs = registrableSiteKey(cur);
    const ts = registrableSiteKey(target);
    return Boolean(cs && ts && cs === ts);
  } catch {
    return false;
  }
}

/**
 * 已经看过的站点保持实际展示顺序。快站先展示时，原本在它前面的
 * 慢站仍在队首加载。补流或同 id 换站时以最新的网页内容为准。
 */
export function retainSwipePrefix(ranked: HomeBrowseSlide[], viewed: HomeBrowseSlide[]): HomeBrowseSlide[] {
  if (!viewed.length) return ranked;
  const latest = new Map(ranked.map((slide) => [slide.id, slide]));
  const prefix = viewed.map((slide) => latest.get(slide.id) ?? slide);
  const ids = new Set(prefix.map((slide) => slide.id));
  const hosts = new Set(prefix.map(slideHostKey));
  const remaining = ranked.filter((slide) => !ids.has(slide.id) && !hosts.has(slideHostKey(slide)));
  return [...prefix, ...remaining];
}

/**
 * 无痕 LLM 重排合并：
 * - 严格锁定 [0..activeIndex]（当前及已浏览页），绝不跳页或打断阅读
 * - 锁定已经预加载就绪的紧邻下一条（lockedReadyIds），避免撕毁已就绪的预加载槽位
 * - 仅对尚未触达的后续尾部进行 LLM 重排与新候选插入，实现完全无痕体验
 */
export function applySeamlessLlmRanking(
  slides: HomeBrowseSlide[],
  activeIndex: number,
  result: LlmRecommendResponse | null,
  lockedReadyIds?: ReadonlySet<string>,
  previousDisplay: HomeBrowseSlide[] = slides
): HomeBrowseSlide[] {
  // A timeout can remove the previous ranking while its slides are still on screen.
  if (!slides.length || (!result?.rankedItems.length && previousDisplay === slides)) return slides;
  const clampedActive = Math.max(0, Math.min(activeIndex, previousDisplay.length - 1));
  // A previous LLM result may already have moved or inserted the visible and upcoming slides.
  let lockEnd = clampedActive + 1;
  for (let i = lockEnd; i < previousDisplay.length; i++) {
    if (lockedReadyIds?.has(previousDisplay[i]!.id)) lockEnd = i + 1;
  }
  const latest = new Map(slides.map(slide => [slide.id, slide]));
  const prefix = previousDisplay.slice(0, lockEnd).map(slide => latest.get(slide.id) ?? slide);
  const pinned = new Set(prefix.map(slide => slide.id));
  const tail = slides.filter(slide => !pinned.has(slide.id));
  if (tail.length === 0) return prefix;

  const usedIds = new Set<string>(prefix.map((s) => s.id));
  const usedHosts = new Set<string>(prefix.map(slideHostKey));
  const tailById = new Map(tail.map((s) => [s.id, s]));
  const rankedTail: HomeBrowseSlide[] = [];

  for (const item of result?.rankedItems ?? []) {
    if (item.kind !== "browse") continue;
    const slide = item.candidateId
      ? tailById.get(item.candidateId)
      : homeBrowseSlideFromLlmRecommendation(item, prefix.length + rankedTail.length);
    if (!slide || usedIds.has(slide.id)) continue;
    const host = slideHostKey(slide);
    if (usedHosts.has(host)) continue;
    usedIds.add(slide.id);
    usedHosts.add(host);
    rankedTail.push(slide);
  }

  for (const slide of tail) {
    if (usedIds.has(slide.id)) continue;
    const host = slideHostKey(slide);
    if (usedHosts.has(host)) continue;
    usedIds.add(slide.id);
    usedHosts.add(host);
    rankedTail.push(slide);
  }

  return [...prefix, ...rankedTail];
}
