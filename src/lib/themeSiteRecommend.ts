/**
 * 「同主题换一换」LLM 兜底客户端：本地池没有同主题站可换时调服务端 LLM 推荐。
 *
 * 与 officialSiteResolver 不同：
 *  - 那个是「查询→域名」(豆包→doubao.com)，可能命中很多次同 query
 *  - 这个是「主题→域名」(video→某视频站)，每次「换一换」都要不同结果，不能缓存
 *
 * 所以这里不做缓存。失败/未配 LLM/网络异常 → 返回 null，由调用方决定怎么兜底。
 */

import { browsePoolApiBase } from "./browsePoolService";
import { realtimeCrawlSignal } from "./crawlClientPolicy";
import { getBrowseApiKey } from "./serverConfig";
import { BROWSE_THEME_ORDER, type BrowseThemeId } from "./homeBrowseThemes";

export type ThemeSiteRecommendation = {
  host: string;
  href?: string;
  title: string;
  blurb: string;
};

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  const key = getBrowseApiKey();
  if (key) h.Authorization = `Bearer ${key}`;
  return h;
}

export async function recommendThemeSite(
  theme: string,
  excludeHosts: string[],
  _contextTitle?: string,
  onFailure?: (reason: string) => void
): Promise<ThemeSiteRecommendation | null> {
  if (!BROWSE_THEME_ORDER.includes(theme as BrowseThemeId)) return null;
  const base = browsePoolApiBase();
  const session = realtimeCrawlSignal();
  if (!base || !session) {
    onFailure?.(!session ? "realtime_disabled" : "no_server");
    return null;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  session.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 90_000);
  try {
    const res = await fetch(`${base}/api/v1/llm/theme-site`, {
      method: "POST",
      headers: authHeaders(),
      // Keep the page title and excluded hosts on the device.
      body: JSON.stringify({ theme }),
      redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
      signal: controller.signal
    });
    if (!res.ok) { onFailure?.(`HTTP ${res.status}`); return null; }
    const j = (await res.json()) as { ok?: boolean; reason?: string; host?: string; href?: string; title?: string; blurb?: string };
    if (!j.ok || typeof j.host !== "string" || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(j.host)) {
      onFailure?.(j.reason || "no_eligible_site");
      return null;
    }
    if (session.aborted || excludeHosts.includes(j.host.replace(/^www\./, ""))) {
      onFailure?.(session.aborted ? "realtime_disabled" : "no_eligible_site");
      return null;
    }
    return {
      host: j.host,
      href: j.href && new URL(j.href).protocol === "https:" && new URL(j.href).hostname.replace(/^www\./, "") === j.host.replace(/^www\./, "") ? j.href : undefined,
      title: (j.title || "").toString().slice(0, 40),
      blurb: (j.blurb || "").toString().slice(0, 120)
    };
  } catch {
    onFailure?.(session.aborted ? "realtime_disabled" : controller.signal.aborted ? "timeout" : "network_error");
    return null;
  } finally {
    clearTimeout(timer);
    session.removeEventListener("abort", cancel);
  }
}
