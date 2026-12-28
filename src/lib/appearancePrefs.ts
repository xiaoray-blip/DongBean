/**
 * 外观与主题自定义系统（本机持久化 + CSS 变量 0ms 实时换肤）
 */

export type AppearanceThemeId = "obsidian" | "porcelain" | "mist" | "warm" | "forest";
export type AppearanceAccentId = "teal" | "blue" | "indigo" | "rose" | "amber" | "graphite";
export type AppearanceFrameStyle = "flush" | "card";
export type AppearanceDensity = "comfortable" | "compact";
export type AppearanceFontScale = "sm" | "md" | "lg";

export type AppearancePrefs = {
  theme: AppearanceThemeId;
  accent: AppearanceAccentId;
  frameStyle: AppearanceFrameStyle;
  density: AppearanceDensity;
  fontScale: AppearanceFontScale;
  version: 1;
};

export type ThemePreset = {
  id: AppearanceThemeId;
  name: string;
  desc: string;
  tone: "dark" | "light";
  previewSidebar: string;
  previewCanvas: string;
  previewBorder: string;
  vars: Record<string, string>;
};

export type AccentPreset = {
  id: AppearanceAccentId;
  name: string;
  primary: string;
  secondary: string;
  ink: string;
  soft: string;
  border: string;
  glow?: string;
};

export const APPEARANCE_THEMES: ThemePreset[] = [
  {
    id: "obsidian",
    name: "午夜极简",
    desc: "深邃黑曜石质感，夜览沉浸",
    tone: "dark",
    previewSidebar: "#0f1523",
    previewCanvas: "#182235",
    previewBorder: "#2d3b54",
    vars: {
      "--db-bg": "#080c14",
      "--db-chrome-bg": "#0f1523",
      "--db-chrome-bg-2": "#0a0f1a",
      "--db-surface": "rgba(255, 255, 255, 0.052)",
      "--db-surface-hover": "rgba(255, 255, 255, 0.105)",
      "--db-card-bg": "rgba(255, 255, 255, 0.038)",
      "--db-specular": "rgba(255, 255, 255, 0.085)",
      "--db-border": "rgba(255, 255, 255, 0.085)",
      "--db-border-strong": "rgba(255, 255, 255, 0.17)",
      "--db-text": "#f1f5f9",
      "--db-text-muted": "#94a3b8",
      "--db-text-soft": "#64748b",
      "--db-popover-bg": "rgba(13, 19, 33, 0.92)",
      "--db-input-bg": "rgba(24, 34, 53, 0.82)",
      "--db-shadow": "rgba(0, 0, 0, 0.52)"
    }
  },
  {
    id: "porcelain",
    name: "苹果纯白",
    desc: "纯净白瓷与浅银灰，明快克制",
    tone: "light",
    previewSidebar: "#f4f6fa",
    previewCanvas: "#ffffff",
    previewBorder: "#e2e8f0",
    vars: {
      "--db-bg": "#eef1f6",
      "--db-chrome-bg": "#f9fafc",
      "--db-chrome-bg-2": "#f1f4f9",
      "--db-surface": "rgba(15, 23, 42, 0.042)",
      "--db-surface-hover": "rgba(15, 23, 42, 0.082)",
      "--db-card-bg": "rgba(255, 255, 255, 0.78)",
      "--db-specular": "rgba(255, 255, 255, 0.92)",
      "--db-border": "rgba(15, 23, 42, 0.08)",
      "--db-border-strong": "rgba(15, 23, 42, 0.15)",
      "--db-text": "#0f172a",
      "--db-text-muted": "#475569",
      "--db-text-soft": "#64748b",
      "--db-popover-bg": "rgba(255, 255, 255, 0.94)",
      "--db-input-bg": "#f1f5f9",
      "--db-shadow": "rgba(15, 23, 42, 0.14)"
    }
  },
  {
    id: "mist",
    name: "晨雾冷灰",
    desc: "北欧低饱和浅蓝灰，清爽专注",
    tone: "light",
    previewSidebar: "#e9eff7",
    previewCanvas: "#f8fafc",
    previewBorder: "#cbd5e1",
    vars: {
      "--db-bg": "#dfe7f1",
      "--db-chrome-bg": "#eef3f9",
      "--db-chrome-bg-2": "#e5ecf5",
      "--db-surface": "rgba(15, 23, 42, 0.045)",
      "--db-surface-hover": "rgba(15, 23, 42, 0.088)",
      "--db-card-bg": "rgba(255, 255, 255, 0.72)",
      "--db-specular": "rgba(255, 255, 255, 0.86)",
      "--db-border": "rgba(30, 58, 95, 0.1)",
      "--db-border-strong": "rgba(30, 58, 95, 0.18)",
      "--db-text": "#0f172a",
      "--db-text-muted": "#475569",
      "--db-text-soft": "#64748b",
      "--db-popover-bg": "rgba(248, 250, 252, 0.94)",
      "--db-input-bg": "#e6eef6",
      "--db-shadow": "rgba(15, 23, 42, 0.15)"
    }
  },
  {
    id: "warm",
    name: "暖纸护眼",
    desc: "温和米白纸感，长读不刺眼",
    tone: "light",
    previewSidebar: "#f5efe4",
    previewCanvas: "#fdfbf7",
    previewBorder: "#e2d9c8",
    vars: {
      "--db-bg": "#ece4d6",
      "--db-chrome-bg": "#f8f3ea",
      "--db-chrome-bg-2": "#f0eadf",
      "--db-surface": "rgba(68, 52, 34, 0.048)",
      "--db-surface-hover": "rgba(68, 52, 34, 0.092)",
      "--db-card-bg": "rgba(255, 252, 246, 0.76)",
      "--db-specular": "rgba(255, 253, 248, 0.88)",
      "--db-border": "rgba(68, 52, 34, 0.1)",
      "--db-border-strong": "rgba(68, 52, 34, 0.18)",
      "--db-text": "#292118",
      "--db-text-muted": "#665847",
      "--db-text-soft": "#857460",
      "--db-popover-bg": "rgba(253, 250, 243, 0.95)",
      "--db-input-bg": "#ede6d8",
      "--db-shadow": "rgba(41, 33, 24, 0.15)"
    }
  },
  {
    id: "forest",
    name: "幽林深翠",
    desc: "静谧墨绿暗调，沉稳有创造感",
    tone: "dark",
    previewSidebar: "#0c1816",
    previewCanvas: "#142623",
    previewBorder: "#24423d",
    vars: {
      "--db-bg": "#060e0c",
      "--db-chrome-bg": "#0c1816",
      "--db-chrome-bg-2": "#081210",
      "--db-surface": "rgba(236, 253, 245, 0.052)",
      "--db-surface-hover": "rgba(236, 253, 245, 0.108)",
      "--db-card-bg": "rgba(236, 253, 245, 0.04)",
      "--db-specular": "rgba(209, 250, 229, 0.085)",
      "--db-border": "rgba(167, 243, 208, 0.095)",
      "--db-border-strong": "rgba(167, 243, 208, 0.19)",
      "--db-text": "#ecfdf5",
      "--db-text-muted": "#94b8ad",
      "--db-text-soft": "#62857b",
      "--db-popover-bg": "rgba(10, 22, 19, 0.93)",
      "--db-input-bg": "rgba(20, 38, 35, 0.86)",
      "--db-shadow": "rgba(0, 0, 0, 0.54)"
    }
  }
];

export const APPEARANCE_ACCENTS: AccentPreset[] = [
  {
    id: "teal",
    name: "青碧",
    primary: "#14b8a6",
    secondary: "#38bdf8",
    ink: "#042f2e",
    soft: "rgba(20, 184, 166, 0.16)",
    border: "rgba(45, 212, 191, 0.46)",
    glow: "rgba(45, 212, 191, 0.28)"
  },
  {
    id: "blue",
    name: "苹果蓝",
    primary: "#2563eb",
    secondary: "#60a5fa",
    ink: "#ffffff",
    soft: "rgba(37, 99, 235, 0.15)",
    border: "rgba(59, 130, 246, 0.48)",
    glow: "rgba(59, 130, 246, 0.28)"
  },
  {
    id: "indigo",
    name: "星靛",
    primary: "#6366f1",
    secondary: "#a78bfa",
    ink: "#ffffff",
    soft: "rgba(99, 102, 241, 0.16)",
    border: "rgba(129, 140, 248, 0.48)",
    glow: "rgba(99, 102, 241, 0.28)"
  },
  {
    id: "rose",
    name: "珊瑚粉",
    primary: "#f43f5e",
    secondary: "#fb7185",
    ink: "#ffffff",
    soft: "rgba(244, 63, 94, 0.15)",
    border: "rgba(251, 113, 133, 0.48)",
    glow: "rgba(244, 63, 94, 0.26)"
  },
  {
    id: "amber",
    name: "暖琥珀",
    primary: "#f59e0b",
    secondary: "#fbbf24",
    ink: "#451a03",
    soft: "rgba(245, 158, 11, 0.16)",
    border: "rgba(251, 191, 36, 0.5)",
    glow: "rgba(245, 158, 11, 0.26)"
  },
  {
    id: "graphite",
    name: "极简石墨",
    primary: "#64748b",
    secondary: "#94a3b8",
    ink: "#ffffff",
    soft: "rgba(100, 116, 139, 0.16)",
    border: "rgba(148, 163, 184, 0.48)",
    glow: "rgba(148, 163, 184, 0.24)"
  }
];

const STORAGE_KEY = "playmate-appearance-prefs-v1";

export function defaultAppearancePrefs(): AppearancePrefs {
  return {
    theme: "obsidian",
    accent: "teal",
    frameStyle: "flush",
    density: "comfortable",
    fontScale: "md",
    version: 1
  };
}

export function loadAppearancePrefs(): AppearancePrefs {
  if (typeof localStorage === "undefined") return defaultAppearancePrefs();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultAppearancePrefs();
    const p = JSON.parse(raw) as Partial<AppearancePrefs>;
    const theme = APPEARANCE_THEMES.some((t) => t.id === p.theme) ? (p.theme as AppearanceThemeId) : "obsidian";
    const accent = APPEARANCE_ACCENTS.some((a) => a.id === p.accent) ? (p.accent as AppearanceAccentId) : "teal";
    const frameStyle: AppearanceFrameStyle = p.frameStyle === "card" ? "card" : "flush";
    const density: AppearanceDensity = p.density === "compact" ? "compact" : "comfortable";
    const fontScale: AppearanceFontScale = p.fontScale === "sm" || p.fontScale === "lg" ? p.fontScale : "md";
    return { theme, accent, frameStyle, density, fontScale, version: 1 };
  } catch {
    return defaultAppearancePrefs();
  }
}

export function saveAppearancePrefs(prefs: AppearancePrefs): AppearancePrefs {
  const clean: AppearancePrefs = {
    theme: APPEARANCE_THEMES.some((t) => t.id === prefs.theme) ? prefs.theme : "obsidian",
    accent: APPEARANCE_ACCENTS.some((a) => a.id === prefs.accent) ? prefs.accent : "teal",
    frameStyle: prefs.frameStyle === "card" ? "card" : "flush",
    density: prefs.density === "compact" ? "compact" : "comfortable",
    fontScale: prefs.fontScale === "sm" || prefs.fontScale === "lg" ? prefs.fontScale : "md",
    version: 1
  };
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch {
      /* ignore */
    }
  }
  applyAppearancePrefsToDocument(clean);
  return clean;
}

export function applyAppearancePrefsToDocument(prefs: AppearancePrefs): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const themePreset = APPEARANCE_THEMES.find((t) => t.id === prefs.theme) ?? APPEARANCE_THEMES[0]!;
  const accentPreset = APPEARANCE_ACCENTS.find((a) => a.id === prefs.accent) ?? APPEARANCE_ACCENTS[0]!;

  root.dataset.dbTheme = themePreset.id;
  root.dataset.dbTone = themePreset.tone;
  root.dataset.dbFrame = prefs.frameStyle;
  root.dataset.dbDensity = prefs.density;

  for (const [k, v] of Object.entries(themePreset.vars)) {
    root.style.setProperty(k, v);
  }
  root.style.setProperty("--db-accent", accentPreset.primary);
  root.style.setProperty("--db-accent-2", accentPreset.secondary);
  root.style.setProperty("--db-accent-ink", accentPreset.ink);
  root.style.setProperty("--db-accent-soft", accentPreset.soft);
  root.style.setProperty("--db-accent-border", accentPreset.border);
  root.style.setProperty("--db-accent-glow", accentPreset.glow ?? accentPreset.soft);
  root.style.setProperty(
    "--db-accent-grad",
    `linear-gradient(135deg, ${accentPreset.primary} 0%, ${accentPreset.secondary} 100%)`
  );

  root.style.setProperty("--db-bottom-h", prefs.density === "compact" ? "50px" : "58px");
  root.style.setProperty("--db-stage-pad", prefs.frameStyle === "card" ? "8px" : "0px");
  root.style.setProperty("--db-stage-radius", prefs.frameStyle === "card" ? "14px" : "0px");
  root.style.setProperty(
    "--db-font-scale",
    prefs.fontScale === "sm" ? "0.93" : prefs.fontScale === "lg" ? "1.07" : "1"
  );
}
