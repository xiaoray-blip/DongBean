import { isEnglishLocale } from "./appLocale";
import { directSearchLinkLabel } from "./searchDirectLink";
import {
  getWebSearchEngineRegistry,
  type WebSearchEngineId
} from "./searchEngineRegistry";
import { safeHttpsUrl } from "./safeUrl";

export type CustomSearchEngine = {
  id: string;
  label: string;
  /** 须含 {query}，替换为编码后的关键词 */
  template: string;
};

export type SearchEnginePrefs = {
  /** 用户关闭的内置网页搜索引擎 */
  disabledBuiltins: WebSearchEngineId[];
  customEngines: CustomSearchEngine[];
  /** 根据辅助功能自动生成「咚豆专用」搜索引擎 */
  useAssistDerivedEngines: boolean;
  /** 用户关闭的专用引擎 derivedId（如 bili、github） */
  disabledDerivedIds: string[];
};

const BUILTIN_IDS = new Set<WebSearchEngineId>([
  "bing",
  "baidu",
  "google",
  "duckduckgo",
  "sogou",
  "brave"
]);

const MAX_CUSTOM = 12;
const MAX_LABEL = 32;
const MAX_TEMPLATE = 512;

export function defaultSearchEnginePrefs(): SearchEnginePrefs {
  return {
    disabledBuiltins: [],
    customEngines: [],
    useAssistDerivedEngines: true,
    disabledDerivedIds: []
  };
}

export function isWebSearchEngineId(tag: string): tag is WebSearchEngineId {
  return BUILTIN_IDS.has(tag as WebSearchEngineId);
}

export function isBuiltinSearchEngineEnabled(
  prefs: SearchEnginePrefs,
  id: WebSearchEngineId
): boolean {
  return !prefs.disabledBuiltins.includes(id);
}

export function buildSearchUrlFromTemplate(template: string, query: string): string {
  const encoded = encodeURIComponent(query.trim());
  return template.trim().replace(/\{query\}/gi, encoded);
}

export function validateCustomSearchEngine(
  label: string,
  template: string
): { ok: true; engine: CustomSearchEngine } | { ok: false; error: string } {
  const lab = label.trim();
  if (lab.length < 1) return { ok: false, error: "请填写搜索引擎名称" };
  if (lab.length > MAX_LABEL) return { ok: false, error: `名称不超过 ${MAX_LABEL} 字` };

  const tpl = template.trim();
  if (tpl.length < 8) return { ok: false, error: "请填写搜索链接模板" };
  if (tpl.length > MAX_TEMPLATE) return { ok: false, error: `链接模板不超过 ${MAX_TEMPLATE} 字` };
  if (!/\{query\}/i.test(tpl)) {
    return { ok: false, error: "链接中须包含 {query}，搜索时会替换为关键词" };
  }

  const probe = buildSearchUrlFromTemplate(tpl, "playmate");
  const safe = safeHttpsUrl(probe);
  if (!safe) return { ok: false, error: "须为有效的 https 链接（仅支持 https）" };

  return {
    ok: true,
    engine: {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      label: lab,
      template: tpl
    }
  };
}

export function normalizeSearchEnginePrefs(raw: unknown): SearchEnginePrefs {
  if (!raw || typeof raw !== "object") return defaultSearchEnginePrefs();
  const o = raw as Record<string, unknown>;

  const disabledBuiltins: WebSearchEngineId[] = [];
  if (Array.isArray(o.disabledBuiltins)) {
    for (const id of o.disabledBuiltins) {
      if (typeof id === "string" && isWebSearchEngineId(id) && !disabledBuiltins.includes(id)) {
        disabledBuiltins.push(id);
      }
    }
  }

  const customEngines: CustomSearchEngine[] = [];
  if (Array.isArray(o.customEngines)) {
    for (const row of o.customEngines) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const id = typeof r.id === "string" ? r.id.trim() : "";
      const label = typeof r.label === "string" ? r.label.trim() : "";
      const template = typeof r.template === "string" ? r.template.trim() : "";
      if (!id || !label || !/\{query\}/i.test(template)) continue;
      const probe = safeHttpsUrl(buildSearchUrlFromTemplate(template, "test"));
      if (!probe) continue;
      customEngines.push({
        id: id.slice(0, 64),
        label: label.slice(0, MAX_LABEL),
        template: template.slice(0, MAX_TEMPLATE)
      });
    }
  }

  const useAssistDerivedEngines = o.useAssistDerivedEngines !== false;
  const disabledDerivedIds: string[] = [];
  if (Array.isArray(o.disabledDerivedIds)) {
    for (const id of o.disabledDerivedIds) {
      if (typeof id === "string" && id.length > 0 && id.length <= 48) {
        disabledDerivedIds.push(id);
      }
    }
  }

  return {
    disabledBuiltins,
    customEngines: customEngines.slice(0, MAX_CUSTOM),
    useAssistDerivedEngines,
    disabledDerivedIds: [...new Set(disabledDerivedIds)].slice(0, 32)
  };
}

export function toggleBuiltinSearchEngine(
  prefs: SearchEnginePrefs,
  id: WebSearchEngineId,
  enabled: boolean
): SearchEnginePrefs {
  const set = new Set(prefs.disabledBuiltins);
  if (enabled) set.delete(id);
  else set.add(id);
  return { ...prefs, disabledBuiltins: [...set] };
}

export function addCustomSearchEngine(
  prefs: SearchEnginePrefs,
  engine: CustomSearchEngine
): SearchEnginePrefs {
  if (prefs.customEngines.length >= MAX_CUSTOM) return prefs;
  if (prefs.customEngines.some((e) => e.id === engine.id)) return prefs;
  return {
    ...prefs,
    customEngines: [...prefs.customEngines, engine]
  };
}

export function removeCustomSearchEngine(
  prefs: SearchEnginePrefs,
  id: string
): SearchEnginePrefs {
  return {
    ...prefs,
    customEngines: prefs.customEngines.filter((e) => e.id !== id)
  };
}

export function isAssistDerivedEngineEnabled(
  prefs: SearchEnginePrefs,
  derivedId: string
): boolean {
  return !prefs.disabledDerivedIds.includes(derivedId);
}

export function toggleAssistDerivedEngine(
  prefs: SearchEnginePrefs,
  derivedId: string,
  enabled: boolean
): SearchEnginePrefs {
  const set = new Set(prefs.disabledDerivedIds);
  if (enabled) set.delete(derivedId);
  else set.add(derivedId);
  return { ...prefs, disabledDerivedIds: [...set] };
}

export function setUseAssistDerivedEngines(
  prefs: SearchEnginePrefs,
  on: boolean
): SearchEnginePrefs {
  return { ...prefs, useAssistDerivedEngines: on };
}

/** 用于搜索弹窗说明：当前会参与联网搜索的引擎名称 */
export function describeActiveSearchEngines(
  prefs: SearchEnginePrefs,
  derivedLabels: string[] = []
): string {
  const parts: string[] = [];
  const reg = getWebSearchEngineRegistry();
  if (prefs.useAssistDerivedEngines && derivedLabels.length) {
    const activeDerived = [...new Set(derivedLabels)];
    if (isEnglishLocale()) {
      if (activeDerived.length <= 3) {
        parts.push(`Smart match: ${activeDerived.join(" / ")}`);
      } else {
        parts.push(
          `Smart match: ${activeDerived.slice(0, 2).join(" / ")} + ${activeDerived.length} more`
        );
      }
    } else if (activeDerived.length <= 3) {
      parts.push(`智能匹配 ${activeDerived.join(" / ")}`);
    } else {
      parts.push(`智能匹配 ${activeDerived.slice(0, 2).join(" / ")} 等 ${activeDerived.length} 个`);
    }
  }
  const builtins = (Object.keys(reg) as WebSearchEngineId[])
    .filter((id) => isBuiltinSearchEngineEnabled(prefs, id))
    .map((id) => reg[id].label);
  const custom = prefs.customEngines.map((e) => e.label);
  const all = [...parts, ...builtins, ...custom];
  if (!all.length) {
    return isEnglishLocale()
      ? "(Enable at least one search engine)"
      : "（请至少启用一个搜索引擎）";
  }
  if (isEnglishLocale()) {
    if (all.length <= 5) return all.join(", ");
    return `${all.slice(0, 4).join(", ")} + ${all.length} total`;
  }
  if (all.length <= 5) return all.join("、");
  return `${all.slice(0, 4).join("、")} 等 ${all.length} 个`;
}

export type SearchPortalLike = {
  tag: string;
  label: string;
  blurb: string;
  linkLabel: string;
  href: (q: string) => string;
};

export function customEngineToPortal(engine: CustomSearchEngine): SearchPortalLike {
  return {
    tag: engine.id,
    label: engine.label,
    blurb: isEnglishLocale()
      ? "Your custom search shortcut."
      : "你添加的自定义搜索直达链接。",
    linkLabel: directSearchLinkLabel(),
    href: (q: string) => buildSearchUrlFromTemplate(engine.template, q)
  };
}

function portalDedupeKey(tag: string): string {
  if (tag.startsWith("dongni:")) return tag.slice(7);
  return tag;
}

/** 专用引擎优先，再情境默认、内置与自定义 */
export function applySearchEnginePrefsToPortals(
  scopePortals: SearchPortalLike[],
  prefs: SearchEnginePrefs,
  derivedPortals: SearchPortalLike[] = []
): SearchPortalLike[] {
  const disabledBuiltin = new Set(prefs.disabledBuiltins);
  const disabledDerived = new Set(prefs.disabledDerivedIds);
  const seen = new Set<string>();
  const out: SearchPortalLike[] = [];

  const push = (p: SearchPortalLike) => {
    const key = portalDedupeKey(p.tag);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };

  if (prefs.useAssistDerivedEngines) {
    for (const p of derivedPortals) {
      const derivedId = p.tag.startsWith("dongni:") ? p.tag.slice(7) : p.tag;
      if (disabledDerived.has(derivedId)) continue;
      push(p);
    }
  }

  for (const p of scopePortals) {
    const key = portalDedupeKey(p.tag);
    if (prefs.useAssistDerivedEngines && seen.has(key)) continue;
    if (isWebSearchEngineId(p.tag) && disabledBuiltin.has(p.tag)) continue;
    push(p);
  }

  for (const custom of prefs.customEngines) {
    if (seen.has(custom.id)) continue;
    seen.add(custom.id);
    out.push(customEngineToPortal(custom));
  }

  return out;
}
