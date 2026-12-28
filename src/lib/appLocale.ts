/**
 * Runtime UI locale (add-on). Default remains zh-CN; English uses parallel *.en.ts data.
 */

export type AppLocale = "zh-CN" | "en-US";

let activeLocale: AppLocale = "zh-CN";
const listeners = new Set<() => void>();
const resetListeners = new Set<() => void>();

function localeFromBuildDefault(): AppLocale | null {
  const raw = import.meta.env.VITE_APP_LOCALE?.trim();
  if (raw === "en-US" || raw === "zh-CN") return raw;
  return null;
}

/** Current UI locale (in-memory; sync from UserState on load). */
export function getAppLocale(): AppLocale {
  return activeLocale;
}

export function isEnglishLocale(): boolean {
  return activeLocale === "en-US";
}

/** @deprecated use isEnglishLocale */
export const isEnglishBuild = isEnglishLocale;

export function browseManifestPath(): string {
  return isEnglishLocale() ? "/browse-sites-en/manifest.json" : "/browse-sites/manifest.json";
}

export function subscribeAppLocale(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Invalidate loaded locale-specific data before notifying UI subscribers. */
export function onLocaleDataReset(fn: () => void): () => void {
  resetListeners.add(fn);
  return () => resetListeners.delete(fn);
}

function applyDocumentLang(locale: AppLocale): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale === "en-US" ? "en" : "zh-CN";
}

/**
 * Switch locale at runtime. Resets browse pool so CN / international sites reload.
 * @param persistedFromUser when true, skips writing localStorage (UserState owns it)
 */
export function setAppLocale(
  locale: AppLocale,
  opts?: { resetPool?: boolean; persistedFromUser?: boolean }
): void {
  if (locale !== "zh-CN" && locale !== "en-US") return;
  if (activeLocale === locale) {
    applyDocumentLang(locale);
    return;
  }
  activeLocale = locale;
  applyDocumentLang(locale);
  if (!opts?.persistedFromUser && typeof localStorage !== "undefined") {
    try {
      localStorage.setItem("dongbean_ui_locale_v1", locale);
    } catch {
      /* ignore */
    }
  }
  if (opts?.resetPool !== false) {
    for (const reset of resetListeners) reset();
  }
  for (const fn of listeners) fn();
}

/** Bootstrap locale from UserState (unlocked → zh-CN until first pick). */
export function initAppLocale(persisted?: AppLocale | null, locked?: boolean): AppLocale {
  let locale: AppLocale = "zh-CN";
  if (locked && (persisted === "en-US" || persisted === "zh-CN")) {
    locale = persisted;
  } else if (!locked) {
    const buildDefault = localeFromBuildDefault();
    if (buildDefault) locale = buildDefault;
  }
  setAppLocale(locale, { resetPool: false, persistedFromUser: true });
  return locale;
}
