export function hostKeyFromHref(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return href.toLowerCase();
  }
}

/** 品牌级根域（用于拉大同一平台不同子域名的间隔，让刷站节奏更有新鲜感） */
export function siteBrandKey(hrefOrHost: string): string {
  const host = hrefOrHost.includes("://") ? hostKeyFromHref(hrefOrHost) : hrefOrHost.replace(/^www\./, "").toLowerCase();
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  const last2 = parts.slice(-2).join(".");
  if (/^(com|net|org|gov|edu|ac)\.(cn|hk|tw|uk|jp|au)$/.test(last2) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return last2;
}
