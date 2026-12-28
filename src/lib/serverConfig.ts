/**
 * 运行时服务连接配置（应用内可视化设置，替代编译期烧死的 VITE_BROWSE_POOL_API）。
 * 桌面端经 window.playmateDesktop 走 safeStorage 加密存储；Web 端存 localStorage。
 * 解析优先级：运行时配置 > 构建期 VITE_ 变量（兜底，老构建仍可用）。
 */

export type PlaymateServerMode = "local" | "remote";

export type PlaymateServerConfig = {
  serverMode: PlaymateServerMode;
  remoteBaseUrl: string;
  adminKey: string;
};

const LS_KEY = "playmate_server_config_v1";

let cache: PlaymateServerConfig | null = null;
/** 桌面内置服务地址（运行时由 Electron 提供，不持久化） */
let localBaseUrl = "";
let localApiKey = "";

function defaults(): PlaymateServerConfig {
  return { serverMode: "remote", remoteBaseUrl: "", adminKey: "" };
}

type LocalServerInfo = { apiKey?: string; baseUrl: string; port: number; ready: boolean; error: string };

type DesktopConfigBridge = {
  getServerConfig?: () => Promise<Partial<PlaymateServerConfig> | null>;
  setServerConfig?: (cfg: PlaymateServerConfig) => Promise<unknown>;
  getLocalServer?: () => Promise<LocalServerInfo | null>;
  deployServer?: (payload: { baseUrl: string; adminKey: string }) => Promise<{ ok: boolean; error?: string; restarting?: boolean }>;
};

function desktopBridge(): DesktopConfigBridge | null {
  if (typeof window === "undefined") return null;
  const d = (window as unknown as { playmateDesktop?: DesktopConfigBridge }).playmateDesktop;
  return d && typeof d.getServerConfig === "function" ? d : null;
}

function normalize(raw: Partial<PlaymateServerConfig> | null | undefined): PlaymateServerConfig {
  const base = defaults();
  if (!raw || typeof raw !== "object") return base;
  return {
    serverMode: raw.serverMode === "local" ? "local" : "remote",
    remoteBaseUrl: typeof raw.remoteBaseUrl === "string" ? raw.remoteBaseUrl.trim() : base.remoteBaseUrl,
    adminKey: typeof raw.adminKey === "string" ? raw.adminKey.trim() : base.adminKey
  };
}

/** 启动时调用一次：载入持久化配置 + 探测桌面内置服务地址。 */
export async function initServerConfig(): Promise<PlaymateServerConfig> {
  if (cache) return cache;
  let loaded: Partial<PlaymateServerConfig> | null = null;
  const bridge = desktopBridge();
  if (bridge?.getServerConfig) {
    try {
      loaded = await bridge.getServerConfig();
    } catch {
      loaded = null;
    }
  } else if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) loaded = JSON.parse(raw) as Partial<PlaymateServerConfig>;
    } catch {
      loaded = null;
    }
  }
  const firstRun = !loaded;
  cache = normalize(loaded);
  if (bridge && !validRemote(cache.remoteBaseUrl)) cache = { ...defaults(), serverMode: "local" };

  // 桌面端：探测内置服务；首次运行或远程地址为空时自动使用本机内置服务。
  if (bridge?.getLocalServer) {
    try {
      const info = await bridge.getLocalServer();
      if (info?.ready && info.baseUrl) {
        localBaseUrl = info.baseUrl;
        localApiKey = info.apiKey || "";
      }
    } catch {
      localBaseUrl = "";
    }
    if (localBaseUrl && (firstRun || (cache.serverMode === "remote" && !cache.remoteBaseUrl))) {
      cache.serverMode = "local";
    }
  }
  return cache;
}

/** 懒探测桌面内置服务：若启动阶段尚未就绪，在调用模型/设置接口前再补查一次。 */
export async function ensureLocalServerReady(): Promise<boolean> {
  if (!cache) await initServerConfig();
  if (localBaseUrl) return true;
  const bridge = desktopBridge();
  if (!bridge?.getLocalServer) return false;
  try {
    const info = await bridge.getLocalServer();
    if (info?.ready && info.baseUrl) {
      localBaseUrl = info.baseUrl;
      localApiKey = info.apiKey || "";
      if (cache && cache.serverMode === "remote" && !cache.remoteBaseUrl) {
        cache.serverMode = "local";
      }
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

/** 同步读取当前配置（未 init 时返回默认，调用方再回退到 VITE_ 变量）。 */
export function getServerConfigSync(): PlaymateServerConfig {
  return cache ?? defaults();
}

/** 当前生效的服务地址：local 模式→内置服务地址；remote 模式为空时若有本机内置服务也自动兜底。 */
export function getResolvedBaseUrl(): string {
  const cfg = getServerConfigSync();
  if (cfg.serverMode === "local") return localBaseUrl;
  const remote = cfg.remoteBaseUrl.trim() || import.meta.env.VITE_BROWSE_POOL_API?.trim() || "";
  return remote || localBaseUrl;
}

export function getBrowseApiKey(): string {
  const cfg = getServerConfigSync();
  if (cfg.serverMode === "local") return localApiKey;
  const remote = cfg.remoteBaseUrl.trim() || import.meta.env.VITE_BROWSE_POOL_API?.trim() || "";
  if (!remote && localBaseUrl) return localApiKey;
  if (!remote || !validRemote(remote)) return "";
  if (cfg.remoteBaseUrl.trim()) return cfg.adminKey;
  return import.meta.env.VITE_BROWSE_POOL_API_KEY?.trim() || "";
}

/** Verify the running child by IPC before sending its credential, including fallback reads. */
export async function verifyEmbeddedEndpoint(base: string, key: string): Promise<boolean> {
  const bridge = desktopBridge();
  if (!bridge?.getLocalServer || !window.playmateDesktop?.isDesktop ||
      base !== localBaseUrl || key !== localApiKey || !/^[0-9a-f]{64}$/.test(key)) return false;
  try {
    const info = await bridge.getLocalServer();
    return info?.ready === true && Number.isInteger(info.port) && info.port > 0 && info.port <= 65535 &&
      base === `http://127.0.0.1:${info.port}` && info.baseUrl === base && info.apiKey === key &&
      localBaseUrl === base && localApiKey === key;
  } catch {
    return false;
  }
}

/** Session interests require a deliberately selected local service. */
export async function isCurrentEmbeddedServer(base: string, key: string): Promise<boolean> {
  return getServerConfigSync().serverMode === "local" &&
    await verifyEmbeddedEndpoint(base, key) && getServerConfigSync().serverMode === "local";
}

export function getLocalServerApiKey(): string {
  return localApiKey;
}

export function getLocalServerBaseUrl(): string {
  return localBaseUrl;
}

export function hasLocalServer(): boolean {
  return Boolean(localBaseUrl);
}

const modeListeners = new Set<() => void>();
export function watchServerMode(fn: () => void) {
  modeListeners.add(fn);
  return () => { modeListeners.delete(fn); };
}

function validRemote(url: string): boolean {
  if (!url) return true;
  try {
    const u = new URL(url);
    return !u.username && !u.password && !u.search && !u.hash &&
      (u.protocol === "https:" || (u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)));
  } catch { return false; }
}

export async function setServerConfig(next: Partial<PlaymateServerConfig>): Promise<PlaymateServerConfig> {
  const previous = getServerConfigSync();
  const value = normalize({ ...previous, ...next });
  const bridge = desktopBridge();
  if (!value.remoteBaseUrl || (value.remoteBaseUrl !== previous.remoteBaseUrl && next.adminKey === undefined)) value.adminKey = "";
  if (!validRemote(value.remoteBaseUrl)) throw Error("远程服务请使用 HTTPS 地址。本机服务可以使用 HTTP。");
  if (bridge) {
    const r = await bridge.setServerConfig?.(value) as { ok?: boolean; error?: string } | undefined;
    if (!r?.ok) throw Error(r?.error || "无法加密保存服务配置，未应用本次更改");
  } else if (typeof localStorage !== "undefined") {
    localStorage.setItem(LS_KEY, JSON.stringify(value));
  }
  cache = value;
  if (value.serverMode !== previous.serverMode) for (const notify of modeListeners) notify();
  return cache;
}

export function isDesktopSecureStore(): boolean {
  return Boolean(desktopBridge());
}

/** 桌面端是否支持"一键上传服务端代码"。 */
export function canDeployServer(): boolean {
  const b = desktopBridge();
  return Boolean(b && typeof b.deployServer === "function");
}

/** 把随包的服务端代码上传到远程（仅桌面）。返回 null 表示非桌面环境。 */
export async function deployServerCode(
  baseUrl: string,
  adminKey: string
): Promise<{ ok: boolean; error?: string; restarting?: boolean } | null> {
  const b = desktopBridge();
  if (!b?.deployServer) return null;
  try {
    return await b.deployServer({ baseUrl: baseUrl.trim(), adminKey: adminKey.trim() });
  } catch (e) {
    return { ok: false, error: (e as Error)?.message || String(e) };
  }
}
