import type { WindowsSnapshot } from "./store";

export type AssistSnapshotPatch = {
  windowsSnapshot?: WindowsSnapshot;
  lastExternalSnapshot?: WindowsSnapshot;
};

export type WebProxyConfig = {
  enabled: boolean;
  proxyRules: string;
  bypassRules?: string;
};

export type GuestShortcutPayload = {
  type?: "apps" | "assistant" | "search" | "nav" | "toggle-wheel-mode";
  dir?: "next" | "prev";
};

export type GuestHttpErrorPayload = {
  webContentsId?: number;
  url?: string;
  statusCode?: number;
};

export function isPlaymateDesktop(): boolean {
  return typeof window !== "undefined" && window.playmateDesktop?.isDesktop === true;
}

export async function burstForegroundCapture(): Promise<void> {
  if (!isPlaymateDesktop()) return;
  await window.playmateDesktop!.burstForegroundCapture?.();
}

export async function fetchAssistSnapshotCache(): Promise<AssistSnapshotPatch | null> {
  if (!isPlaymateDesktop()) return null;
  const patch = await window.playmateDesktop!.getAssistSnapshotCache?.();
  if (!patch?.windowsSnapshot) return null;
  return patch;
}

export async function fetchWindowsSnapshot(
  mode: "fast" | "full" = "fast"
): Promise<WindowsSnapshot | null> {
  if (!isPlaymateDesktop()) return null;
  return window.playmateDesktop!.getWindowsSnapshot(mode);
}

export async function showMainWindow(): Promise<void> {
  await window.playmateDesktop?.showMainWindow?.();
}

/** 滚轮刷站态下点击网页任意处：直接把该次点击原生转发给 guest webview，首次点击即响应 */
export async function forwardWebviewClick(payload: {
  webContentsId: number;
  x: number;
  y: number;
  button?: "left" | "right" | "middle";
}): Promise<boolean> {
  if (!isPlaymateDesktop()) return false;
  return Boolean(await window.playmateDesktop?.forwardWebviewClick?.(payload));
}

/** 前台和正在预加载的槽位可正常渲染，其余后台槽位节流 */
export function setWebviewPriority(unthrottledIds: number[], backgroundIds: number[]): void {
  if (!isPlaymateDesktop()) return;
  void window.playmateDesktop?.setWebviewPriority?.({ unthrottledIds, backgroundIds });
}

/** 订阅来自 guest webview 原生内核层的全局快捷键（Ctrl+K / Ctrl+/ / Alt+↓↑ / Alt+Space） */
export function subscribeGuestShortcut(
  callback: (payload: GuestShortcutPayload) => void
): () => void {
  return window.playmateDesktop?.onGuestShortcut?.(callback) ?? (() => {});
}

/** 订阅来自 guest webview 原生内核层的 HTTP 4xx/5xx 状态码事件（秒级拦杀 404/403/502/503） */
export function subscribeGuestHttpError(
  callback: (payload: GuestHttpErrorPayload) => void
): () => void {
  return window.playmateDesktop?.onGuestHttpError?.(callback) ?? (() => {});
}

export function subscribeAssistSnapshot(
  callback: (patch: AssistSnapshotPatch) => void
): () => void {
  return window.playmateDesktop?.onAssistSnapshot?.(callback) ?? (() => {});
}

export function subscribeFocusHome(callback: () => void): () => void {
  return window.playmateDesktop?.onFocusHome?.(callback) ?? (() => {});
}

export async function clearAssistSnapshotMemory(): Promise<void> {
  await window.playmateDesktop?.clearAssistSnapshotMemory?.();
}

export function reportEmbedBrowseContext(url: string, title?: string): void {
  if (!isPlaymateDesktop()) return;
  const href = url.trim();
  if (!href) return;
  void window.playmateDesktop!.reportEmbedBrowse?.({ url: href, title: title?.trim() || undefined });
}

const domPreconnectedOrigins = new Set<string>();

/** 后台轻量预热后续站点（复用 webview 分区连接池与缓存，并提前探测剔除超时/4xx/5xx 坏站） */
export async function prewarmBrowseUrls(
  urls: string[]
): Promise<Record<string, { ok: boolean; status: number; ms: number; cached?: boolean }>> {
  const clean = urls.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u)).slice(0, 14);
  if (clean.length === 0 || !isPlaymateDesktop() || !window.playmateDesktop?.prewarmUrls) return {};
  try {
    const res = await window.playmateDesktop.prewarmUrls(clean);
    return res?.results ?? {};
  } catch {
    return {};
  }
}

/** 预连接即将浏览的站点源（桌面端走 Electron session.preconnect，Web 端注入 link[rel=preconnect]） */
export function preconnectBrowseUrls(urls: string[]): void {
  const clean = urls.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u)).slice(0, 8);
  if (clean.length === 0) return;
  if (isPlaymateDesktop()) {
    void window.playmateDesktop?.preconnectUrls?.(clean);
    return;
  }
  if (typeof document === "undefined" || !document.head) return;
  for (const raw of clean) {
    try {
      const origin = new URL(raw).origin;
      if (domPreconnectedOrigins.has(origin)) continue;
      domPreconnectedOrigins.add(origin);
      const link = document.createElement("link");
      link.rel = "preconnect";
      link.href = origin;
      link.crossOrigin = "anonymous";
      document.head.appendChild(link);
      if (domPreconnectedOrigins.size > 40) break;
    } catch {
      /* ignore */
    }
  }
}

export async function applyWebProxyConfig(config: WebProxyConfig): Promise<boolean> {
  if (!isPlaymateDesktop()) return false;
  const { enabled, proxyRules, bypassRules } = config;
  const result = await window.playmateDesktop?.setWebProxy?.({ enabled, proxyRules, bypassRules });
  return Boolean(result?.ok);
}

export async function quitDesktopApp(): Promise<void> {
  await window.playmateDesktop?.quitApp?.();
}

export async function openExternalUrl(url: string): Promise<boolean> {
  // Preserve the desktop bridge contract. The host routes approved URLs back
  // to the current window. Web builds use the same in-app viewer directly.
  try {
    const target = new URL(url);
    if (target.protocol !== "https:" || target.username || target.password) return false;
    if (isPlaymateDesktop()) return Boolean(await window.playmateDesktop?.openExternal?.(target.href));
    return window.dispatchEvent(new CustomEvent("dongbean:inside-link", {detail:target.href}));
  } catch {
    return false;
  }
}

export async function startForegroundCollect(): Promise<boolean> {
  if (!isPlaymateDesktop()) return false;
  return (await window.playmateDesktop?.startForegroundCollect?.()) === true;
}
