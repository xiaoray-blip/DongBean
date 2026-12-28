/** 渲染层出站链接：仅允许 https，与 Electron setWindowOpenHandler 策略一致 */
export function safeHttpsUrl(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}

/** 用户/小助手主动请求打开的网址归一化：支持 https://、http:// 或裸域名（如 bilibili.com） */
export function normalizeNavigableUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(trimmed)
      ? `https://${trimmed}`
      : "";
  if (!candidate) return undefined;
  try {
    const u = new URL(candidate);
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}
