import type { BrowseThemeId } from "./homeBrowseThemes";

export type HomeSavedSite = {
  id: string;
  href: string;
  title: string;
  host: string;
  theme: BrowseThemeId;
  addedAt: number;
  kind: "favorite" | "later";
};

export type HomeBrowseLibrary = {
  items: HomeSavedSite[];
  version: 1;
};

export function defaultHomeBrowseLibrary(): HomeBrowseLibrary {
  return { items: [], version: 1 };
}

function safeStr(x: unknown, max = 240): string {
  if (typeof x !== "string") return "";
  const s = x.trim();
  return s.length > max ? s.slice(0, max) : s;
}

function safeNum(x: unknown): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

export function normalizeHomeBrowseLibrary(raw: unknown): HomeBrowseLibrary {
  if (!raw || typeof raw !== "object") return defaultHomeBrowseLibrary();
  const o = raw as Record<string, unknown>;
  const itemsRaw = o.items;
  if (!Array.isArray(itemsRaw)) return defaultHomeBrowseLibrary();
  const out: HomeSavedSite[] = [];
  const seen = new Set<string>();
  for (const it of itemsRaw) {
    if (!it || typeof it !== "object") continue;
    const r = it as Record<string, unknown>;
    const id = safeStr(r.id, 120);
    const href = safeStr(r.href, 1200);
    const host = safeStr(r.host, 160).toLowerCase();
    const title = safeStr(r.title, 120);
    const theme = safeStr(r.theme, 32) as BrowseThemeId;
    const addedAt = safeNum(r.addedAt) ?? Date.now();
    const kind = r.kind === "favorite" || r.kind === "later" ? r.kind : "later";
    if (!id || !href || !host) continue;
    const key = `${kind}::${host}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id, href, host, title: title || host, theme, addedAt, kind });
  }
  out.sort((a, b) => b.addedAt - a.addedAt);
  return { items: out.slice(0, 600), version: 1 };
}

function hostToId(host: string, kind: HomeSavedSite["kind"]): string {
  const slug = host.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
  return `home-${kind}-${slug || "site"}`;
}

export function addToHomeBrowseLibrary(
  lib: HomeBrowseLibrary,
  input: Omit<HomeSavedSite, "id" | "addedAt">
): HomeBrowseLibrary {
  const host = input.host.toLowerCase();
  const id = hostToId(host, input.kind);
  const items = lib.items.filter((x) => !(x.kind === input.kind && x.host === host));
  items.unshift({
    id,
    href: input.href,
    title: input.title,
    host,
    theme: input.theme,
    kind: input.kind,
    addedAt: Date.now()
  });
  return { items: items.slice(0, 600), version: 1 };
}

export function removeFromHomeBrowseLibrary(
  lib: HomeBrowseLibrary,
  kind: HomeSavedSite["kind"],
  host: string
): HomeBrowseLibrary {
  const h = host.toLowerCase();
  return { items: lib.items.filter((x) => !(x.kind === kind && x.host === h)), version: 1 };
}

