import { hostKey, isBlockedHost, isPrivateOrLocalHost } from "./cn-filter.mjs";
import { isBrowsableUrl, probeSite } from "./browseCrawler.mjs";

const SERP_ENGINE_HOSTS = new Set([
  "bing.com",
  "cn.bing.com",
  "baidu.com",
  "microsoft.com",
  "live.com",
  "office.com"
]);

function isSerpOrJunkHref(href) {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:") return true;
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    if (SERP_ENGINE_HOSTS.has(host)) return true;
    if (host.endsWith(".bing.com") || host.endsWith(".baidu.com")) return true;
    if (host.includes("google.") || host.includes("facebook.") || host.includes("twitter.")) {
      return true;
    }
    if (isPrivateOrLocalHost(href) || isBlockedHost(href)) return true;
    const path = u.pathname.toLowerCase();
    if (/\.(jpg|jpeg|png|gif|webp|svg|ico|pdf|zip|exe|mp4|mp3)$/i.test(path)) return true;
    return false;
  } catch {
    return true;
  }
}

export function isDiscoveryUrl(href) {
  if (typeof href !== "string" || href.length > 2048 || !isBrowsableUrl(href) ||
      isSerpOrJunkHref(href)) return false;
  if (/(?:^|[.-])(casino|adult|porn|xxx|gambling|malware|phishing)(?:[.-]|$)/i.test(hostKey(href))) return false;
  const url = new URL(href);
  return ![...url.searchParams.keys()].some(k => /token|secret|session|passw|signature|auth|api.?key/i.test(k));
}

export function discoveryFetchOptions(signal) {
  // Leave room for the up-to-6.5s address check within the job deadline.
  return { signal, timeoutMs: 9000, maxBodyBytes: 650_000, retries: 0, requireRobots: true };
}

export async function probeDiscoveryPage(href, { signal, desktop = false, allowRedirect } = {}) {
  if (!isDiscoveryUrl(href)) throw Error("invalid discovery URL");
  const page = await probeSite(href, {
    ...discoveryFetchOptions(signal), discovery: desktop,
    allowRedirect: next => isDiscoveryUrl(next) && hostKey(next) === hostKey(href) &&
      (allowRedirect ? allowRedirect(next) : new URL(next).origin === new URL(href).origin)
  });
  // Only the authenticated desktop path opens a top-level webview. Keep
  // browser eligibility separate and never change the server's headers.
  return { ...page, iframeRestricted: page.frameRestricted, frameRestricted: !desktop && page.frameRestricted };
}
