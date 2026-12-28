import { getBrowseApiKey, isCurrentEmbeddedServer } from "./serverConfig";
import { browsePoolApiBase } from "./browsePoolService";
import type { BrowseThemeId } from "./homeBrowseThemes";
import type { LlmMemoryProfile } from "./llmMemoryProfile";
import type { SceneHint } from "./store";

export type LlmRecommendSurface = "home";
export type LlmRecommendCandidateKind = "browse" | "assist";

export type LlmRecommendCandidate = {
  id: string;
  kind: LlmRecommendCandidateKind;
  title: string;
  blurb: string;
  href?: string;
  linkLabel?: string;
  theme?: BrowseThemeId | string;
  themeLabel?: string;
  host?: string;
  source?: string;
  tier?: number;
};

export type LlmRecommendCurrentSlide = {
  id: string;
  title: string;
  host: string;
  theme: string;
  themeLabel: string;
  href?: string;
};

export type LlmRecommendFeedbackSignals = {
  scene: SceneHint;
  themeAffinity: Record<string, number>;
  topHostAffinity: { host: string; affinity: number }[];
  blockedHosts: string[];
  lovedAssistIds: string[];
  blacklistedAssistIds: string[];
};

export type LlmRecommendRequest = {
  surface: LlmRecommendSurface;
  requestId: string;
  locale: "zh-CN" | "en-US";
  contextSummary: {
    currentSlide?: LlmRecommendCurrentSlide;
    searchEngineSummary?: string;
    freshMode?: boolean;
    poolSourceHint?: string;
    memoryProfile?: LlmMemoryProfile;
  };
  candidates: LlmRecommendCandidate[];
  feedbackSignals: LlmRecommendFeedbackSignals;
  constraints: {
    maxBrowseItems: number;
    maxAssistItems: number;
    allowGeneratedBrowseItems: boolean;
    allowGeneratedAssistItems: boolean;
  };
};

export type LlmRecommendationItem = {
  id: string;
  kind: LlmRecommendCandidateKind;
  candidateId?: string;
  title?: string;
  blurb?: string;
  href?: string;
  linkLabel?: string;
  theme?: string;
  themeLabel?: string;
  reason?: string;
  confidence?: number;
};

export type LlmRecommendResponse = {
  ok: true;
  requestId: string;
  rankedItems: LlmRecommendationItem[];
  reason?: string;
  nextQueries?: string[];
  fallbackHint?: string;
  expiresAt?: number;
};

export type LlmRecommendFailure = {
  ok: false;
  error: string;
  fallbackHint?: string;
};

const DEFAULT_TIMEOUT_MS = 6500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isKind(value: unknown): value is LlmRecommendCandidateKind {
  return value === "browse" || value === "assist";
}

export function normalizeLlmRecommendResponse(
  raw: unknown
): LlmRecommendResponse | LlmRecommendFailure {
  if (!isRecord(raw)) return { ok: false, error: "invalid_response" };
  if (raw.ok !== true) {
    return {
      ok: false,
      error: typeof raw.error === "string" ? raw.error : "llm_unavailable",
      fallbackHint: typeof raw.fallbackHint === "string" ? raw.fallbackHint : undefined
    };
  }
  if (!Array.isArray(raw.rankedItems)) return { ok: false, error: "invalid_ranked_items" };

  const rankedItems: LlmRecommendationItem[] = [];
  for (const item of raw.rankedItems) {
    if (!isRecord(item) || !isKind(item.kind)) continue;
    const candidateId = typeof item.candidateId === "string" ? item.candidateId.slice(0, 160) : undefined;
    const id =
      typeof item.id === "string" && item.id.trim()
        ? item.id.slice(0, 180)
        : candidateId
          ? `llm-${candidateId}`
          : "";
    if (!id) continue;
    rankedItems.push({
      id,
      kind: item.kind,
      candidateId,
      title: typeof item.title === "string" ? item.title.slice(0, 120) : undefined,
      blurb: typeof item.blurb === "string" ? item.blurb.slice(0, 240) : undefined,
      href: typeof item.href === "string" ? item.href.slice(0, 500) : undefined,
      linkLabel: typeof item.linkLabel === "string" ? item.linkLabel.slice(0, 24) : undefined,
      theme: typeof item.theme === "string" ? item.theme.slice(0, 48) : undefined,
      themeLabel: typeof item.themeLabel === "string" ? item.themeLabel.slice(0, 48) : undefined,
      reason: typeof item.reason === "string" ? item.reason.slice(0, 180) : undefined,
      confidence: typeof item.confidence === "number" ? Math.max(0, Math.min(1, item.confidence)) : undefined
    });
  }

  return {
    ok: true,
    requestId: typeof raw.requestId === "string" ? raw.requestId : "",
    rankedItems,
    reason: typeof raw.reason === "string" ? raw.reason.slice(0, 240) : undefined,
    nextQueries: Array.isArray(raw.nextQueries)
      ? raw.nextQueries.filter((q): q is string => typeof q === "string").slice(0, 6)
      : undefined,
    fallbackHint: typeof raw.fallbackHint === "string" ? raw.fallbackHint : undefined,
    expiresAt: typeof raw.expiresAt === "number" ? raw.expiresAt : undefined
  };
}

export async function requestLlmHomeRecommendations(
  request: LlmRecommendRequest,
  opts?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<LlmRecommendResponse | null> {
  const base = browsePoolApiBase();
  if (!base || request.candidates.length === 0) return null;

  const timeoutMs = Math.max(1500, opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  opts?.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const browseKey = getBrowseApiKey();
    if (!(await isCurrentEmbeddedServer(base, browseKey))) return null;
    const res = await fetch(`${base}/api/v1/recommend/llm`, {
      method: "POST", redirect: "error",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(browseKey ? { Authorization: `Bearer ${browseKey}` } : {})
      },
      body: JSON.stringify(request),
      signal: controller.signal
    });
    if (!res.ok) return null;
    const normalized = normalizeLlmRecommendResponse(await res.json());
    return normalized.ok ? normalized : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
    opts?.signal?.removeEventListener("abort", onAbort);
  }
}
