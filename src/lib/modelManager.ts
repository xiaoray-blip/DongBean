import { tr } from "../en/tr";
import {
  ensureLocalServerReady, getBrowseApiKey, getLocalServerApiKey,
  getLocalServerBaseUrl, getResolvedBaseUrl, getServerConfigSync
} from "./serverConfig";

export type ModelProfile = {
  id: string;
  label: string;
  provider: string;
  baseUrl: string;
  model: string;
  jsonMode: "auto" | "json_object" | "off";
  temperature?: number | null;
  vision: boolean;
  hasKey: boolean;
  hasExtraHeaders: boolean;
};

export type ModelEngine = {
  id: string;
  label: string;
  group: "web" | "desktop";
  effective: string;
  usable: boolean;
  reason: string;
};

export type ModelRoutes = {
  revision: number;
  profiles: ModelProfile[];
  global: string;
  overrides: Record<string, string>;
  allowCloud: boolean;
  allowPersonalCloud: boolean;
  builtinAvailable: boolean;
  legacy: { model: string; configured: boolean; isLocal: boolean };
  engines: ModelEngine[];
};

// Secrets only exist in a form or a pending request, never in the view returned by the server.
export type ModelInput = Omit<ModelProfile, "hasKey" | "hasExtraHeaders"> & {
  apiKey?: string;
  extraHeaders?: Record<string, string>;
};
export type RoutingDraft = Pick<ModelRoutes, "global" | "overrides" | "allowCloud" | "allowPersonalCloud">;
export type ModelService = { base: string; embedded: boolean; desktopOnly: boolean };

export function isLocalModelUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") &&
      ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  } catch { return false; }
}

export function validModelUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return !u.username && !u.password && !/[?#]/.test(u.href) &&
      (u.protocol === "https:" || isLocalModelUrl(raw));
  } catch { return false; }
}

export async function modelService(desktopOnly: boolean): Promise<ModelService> {
  if (desktopOnly || !getResolvedBaseUrl()) await ensureLocalServerReady();
  const base = (desktopOnly ? getLocalServerBaseUrl() : getResolvedBaseUrl()).trim().replace(/\/+$/, "");
  if (!base) throw Error(desktopOnly
    ? tr("本机服务尚未就绪，请稍后重试。", "The desktop service is starting. Try again shortly.")
    : tr("请先在「服务与大模型」中连接服务。", "Connect a server in Services & LLM first."));
  if (!validModelUrl(base)) throw Error(tr("请检查服务地址。远程服务需要 HTTPS。", "Check the server URL. Remote servers require HTTPS."));
  const embedded = desktopOnly || (base === getLocalServerBaseUrl() &&
    (getServerConfigSync().serverMode === "local" || !getServerConfigSync().remoteBaseUrl));
  if (embedded && !isLocalModelUrl(base)) throw Error(tr("无法确认本机服务。", "Could not verify the local server."));
  return { base, embedded, desktopOnly };
}

async function request(service: ModelService, signal: AbortSignal, body?: object, test = false) {
  // A form opened on one server must never follow a connection change to another.
  const current = await modelService(service.desktopOnly);
  if (current.base !== service.base || current.embedded !== service.embedded) {
    throw Error(tr("服务已切换，请重新加载设置。", "The server changed. Reload settings first."));
  }
  const key = service.embedded ? getLocalServerApiKey() : getBrowseApiKey();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  if (body) headers["Content-Type"] = "application/json";
  const abort = new AbortController();
  const cancel = () => abort.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(cancel, test ? 60000 : 15000);
  try {
    const res = await fetch(service.base + "/api/v1/llm/routes" + (test ? "/test" : ""), {
      method: body ? "POST" : "GET",
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
      headers, body: body ? JSON.stringify(body) : undefined, signal: abort.signal
    });
    if (res.status === 401 || res.status === 403) {
      throw Error(tr("无管理权限，请检查服务访问密钥。", "Check the server access key and try again."));
    }
    if (res.status === 404) throw Error(tr("此服务尚未支持统一模型管理，请升级服务端。", "Update the server to enable model management."));
    if (res.status === 409) throw Error(tr("配置已在其他窗口更新，请重新加载。", "Settings changed elsewhere. Reload to continue."));
    const data = await res.json();
    if (!res.ok || !data || data.ok === false) {
      const details = data?.error;
      // Never render third-party error bodies, which may echo credentials.
      throw Error(typeof details === "string" && /^[\u4e00-\u9fff，。、“”！：？（） ·0-9]{1,96}$/.test(details)
        ? details
        : test
          ? tr("连接测试未通过，请核对地址、模型名和密钥。", "Test failed. Check the URL, model name and key.")
          : tr("请求未完成，请核对设置和服务状态。", "Check the settings and server status."));
    }
    return data;
  } catch (error) {
    if (abort.signal.aborted) throw Error(tr("请求超时，请重试。", "The request timed out. Try again."));
    if (error instanceof TypeError || error instanceof SyntaxError) {
      throw Error(tr("模型服务不可用，请检查连接和服务版本。", "Check the server connection and version."));
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}

export async function fetchModelRoutes(service: ModelService, signal: AbortSignal,
  patch?: RoutingDraft & { revision: number; profiles: ModelInput[] }): Promise<ModelRoutes> {
  const data = await request(service, signal, patch);
  if (!Number.isInteger(data.revision) || !Array.isArray(data.profiles) || !Array.isArray(data.engines) ||
      !data.legacy || !data.overrides || typeof data.global !== "string") {
    throw Error(tr("服务返回的模型配置无效，请重新加载。", "Invalid model settings. Reload to try again."));
  }
  return data;
}

export async function testModelProfile(service: ModelService, signal: AbortSignal,
  revision: number, profile: ModelInput): Promise<{ model: string; latencyMs: number }> {
  const data = await request(service, signal, { revision, profile }, true);
  if (!data.ok || !Number.isFinite(data.latencyMs)) throw Error(tr("请检查模型接口。", "Check the model endpoint."));
  return data;
}
