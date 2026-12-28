/**
 * 应用内大模型/服务管理 API 客户端：调服务端 /api/v1/llm/* 及连通性检查。
 * 鉴权用运行时 adminKey（其次 VITE_BROWSE_POOL_API_KEY 兜底）。
 */
import { browsePoolApiBase, readBrowsePool } from "./browsePoolService";
import { ensureLocalServerReady, getBrowseApiKey } from "./serverConfig";

export type LlmConfigView = {
  ok: boolean;
  configured: boolean;
  source: "runtime" | "env" | "none";
  provider: string;
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  jsonMode: "auto" | "json_object" | "off";
  temperature: number | null;
  hasExtraHeaders: boolean;
  crawlEvalEnabled: boolean;
  qualityMin: number;
};

export type LlmConfigPatch = {
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  jsonMode?: "auto" | "json_object" | "off";
  temperature?: number | null;
  extraHeaders?: Record<string, string>;
  crawlEvalEnabled?: boolean;
  qualityMin?: number;
};

export type LlmTestResult =
  | { ok: true; latencyMs: number; model: string; jsonModeUsed: string }
  | { ok: false; error: string };

export type ServerConnTest =
  | { ok: true; sites: number; latencyMs: number }
  | { ok: false; error: string };

function adminKey(): string {
  return getBrowseApiKey();
}

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  const key = adminKey();
  if (key) h.Authorization = `Bearer ${key}`;
  return h;
}

function trimBase(raw: string): string {
  return raw.trim().replace(/\/$/, "");
}

/** 测试服务连接：直接打目标 baseUrl 的 /health（用传入地址，不依赖已保存配置）。 */
export async function testServerConnection(rawBaseUrl: string, timeoutMs = 8000): Promise<ServerConnTest> {
  const base = trimBase(rawBaseUrl);
  if (!base) return { ok: false, error: "empty_base_url" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const res = await fetch(`${base}/health`, { signal: controller.signal, cache: "no-cache" });
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    const data = (await res.json()) as { ok?: boolean; sites?: number };
    return { ok: true, sites: Number(data.sites) || 0, latencyMs: Date.now() - startedAt };
  } catch (e) {
    return { ok: false, error: (e as Error)?.name === "AbortError" ? "timeout" : "network_error" };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLlmConfig(): Promise<(LlmConfigView & { presets?: Record<string, unknown> }) | null> {
  if (!browsePoolApiBase()) await ensureLocalServerReady();
  const base = browsePoolApiBase();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/api/v1/llm/config`, { redirect: "error", headers: authHeaders(), cache: "no-cache" });
    if (!res.ok) return null;
    return (await res.json()) as LlmConfigView;
  } catch {
    return null;
  }
}

export async function saveLlmConfig(patch: LlmConfigPatch): Promise<LlmConfigView | null> {
  if (!browsePoolApiBase()) await ensureLocalServerReady();
  const base = browsePoolApiBase();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/api/v1/llm/config`, {
      method: "POST",
      redirect: "error", headers: authHeaders(),
      body: JSON.stringify(patch)
    });
    if (!res.ok) return null;
    return (await res.json()) as LlmConfigView;
  } catch {
    return null;
  }
}

export async function testLlm(override?: LlmConfigPatch): Promise<LlmTestResult> {
  if (!browsePoolApiBase()) await ensureLocalServerReady();
  const base = browsePoolApiBase();
  if (!base) return { ok: false, error: "no_server" };
  try {
    const res = await fetch(`${base}/api/v1/llm/test`, {
      method: "POST",
      redirect: "error", headers: authHeaders(),
      body: JSON.stringify(override ?? {})
    });
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    return (await res.json()) as LlmTestResult;
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export type GeneratePluginResult =
  | { ok: true; code: string; explain: string }
  | { ok: false; error: string };

export async function generateWebPlugin(input: {
  need: string;
  url: string;
  skeleton: string;
  bodyText?: string;
}): Promise<GeneratePluginResult> {
  const base = browsePoolApiBase();
  if (!base) return { ok: false, error: "no_server" };
  try {
    const res = await fetch(`${base}/api/v1/llm/plugin`, {
      method: "POST",
      redirect: "error", headers: authHeaders(),
      body: JSON.stringify(input)
    });
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    return (await res.json()) as GeneratePluginResult;
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export async function triggerCrawl(): Promise<{ ok: boolean; pending?: boolean; added?: number; evaluated?: number; skippedLowQuality?: number; error?: string } | null> {
  const base = browsePoolApiBase();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/api/v1/browse/crawl`, {
      method: "POST",
      redirect: "error", headers: authHeaders(),
      body: JSON.stringify({})
    });
    return (await res.json()) as { ok: boolean; pending?: boolean };
  } catch {
    return null;
  }
}

export async function fetchBrowseStatus(): Promise<{
  pool?: { totalSites?: number };
  llmRecommend?: { configured?: boolean; model?: string; source?: string };
  adminDeploy?: { enabled?: boolean };
} | null> {
  const base = browsePoolApiBase();
  if (!base) return null;
  try {
    const res = await readBrowsePool("status");
    if (!res?.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
