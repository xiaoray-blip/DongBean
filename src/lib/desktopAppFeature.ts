import { repairWindowTitleText } from "./windowTitleParse";

import { isEnglishLocale } from "./appLocale";
export type DesktopFeatureId =
  | "cursor_ai"
  | "cursor_edit"
  | "ide_debug"
  | "ide_git"
  | "office_word"
  | "office_excel"
  | "office_ppt"
  | "meeting"
  | "design"
  | "terminal"
  | "generic_app";

export type DesktopAppId =
  | "cursor"
  | "vscode"
  | "jetbrains"
  | "office"
  | "terminal"
  | "figma"
  | "photoshop"
  | "browser"
  /** 未单独建模的新版 / 小众 IDE（Windsurf、Zed 等） */
  | "ide_other"
  | "unknown";

export type DesktopFeatureContext = {
  app: DesktopAppId;
  appLabel: string;
  feature: DesktopFeatureId;
  featureLabel: string;
  /** 从标题提取的文件名、仓库名等 */
  subjectHint: string;
  confidence: "high" | "medium" | "low";
};

export function detectDesktopFeature(
  process: string,
  exePath: string,
  product: string,
  windowTitle: string
): DesktopFeatureContext | null {
  const p = process.toLowerCase().replace(/\.exe$/i, "");
  const path = exePath.toLowerCase();
  const prod = product.toLowerCase();
  const title = repairWindowTitleText(windowTitle);
  const titleLower = title.toLowerCase();

  if (!p && !path && !title) return null;

  let app = detectApp(p, path, prod);
  if (app === "browser") return null;

  if (app === "unknown" && isIdeLikeEnvironment(p, path, prod, titleLower)) {
    app = "ide_other";
  }

  const feature = detectFeature(app, p, titleLower, title);
  const subjectHint = extractSubjectHint(title, titleLower);

  return {
    app,
    appLabel: resolveAppLabel(app, p, path, prod),
    feature,
    featureLabel: featureLabel(feature),
    subjectHint,
    confidence: scoreConfidence(app, feature, title)
  };
}

/** 是否应按「代码编辑器 / IDE」提供辅助（含未收录的新版 IDE） */
export function isEditorDesktopApp(app: DesktopAppId): boolean {
  return app === "cursor" || app === "vscode" || app === "jetbrains" || app === "ide_other";
}

const EDITOR_PROC_RE =
  /^(windsurf|zed|lapce|fleet|trae|void|pear|kiro|codium|vscodium|sublime_text|subl|atom|nova|helix|hx|neovide|nvim|emacs|gedit|lite|zed-preview|antigravity)$/i;

const EDITOR_PATH_RE =
  /\\(windsurf|zed|lapce|fleet|trae|void|pear|kiro|codium|vscodium|sublime text|jetbrains|visual studio code|cursor|helix|neovim|lite|zed)\\/i;

/** 进程 / 路径 / 产品名 / 标题是否像 IDE 环境 */
export function isIdeLikeEnvironment(
  process: string,
  exePath: string,
  product: string,
  windowTitleLower?: string
): boolean {
  const p = process.replace(/\.exe$/i, "");
  if (EDITOR_PROC_RE.test(p)) return true;
  if (EDITOR_PATH_RE.test(exePath)) return true;
  if (/\b(ide|code editor|developer tool|programming)\b/i.test(product) && !/video|game/i.test(product)) {
    return true;
  }
  const t = windowTitleLower ?? "";
  if (/\.(tsx?|jsx?|vue|py|go|rs|java|cs|cpp|c|h|md|json|yaml|toml|rb|php|swift|kt|scala)$/i.test(t)) {
    return true;
  }
  if (/\b(debug|breakpoint|git|merge|composer|copilot|agent)\b/i.test(t)) return true;
  return false;
}

function detectApp(p: string, path: string, prod: string): DesktopAppId {
  if (p === "cursor" || path.includes("\\cursor\\") || prod.includes("cursor")) return "cursor";
  if (p === "code" || path.includes("\\vscode\\") || prod.includes("visual studio code")) return "vscode";
  if (/webstorm|pycharm|idea|rider|devenv|clion|goland/.test(p) || path.includes("jetbrains")) {
    return "jetbrains";
  }
  if (/winword/.test(p)) return "office";
  if (/excel/.test(p)) return "office";
  if (/powerpnt/.test(p)) return "office";
  if (/figma/.test(p) || path.includes("figma")) return "figma";
  if (/photoshop/.test(p) || path.includes("adobe")) return "photoshop";
  if (/pwsh|powershell|windowsterminal|wt|bash|cmd/.test(p)) return "terminal";
  if (/chrome|msedge|firefox|brave|opera/.test(p)) return "browser";
  if (path.includes("\\office\\") || prod.includes("microsoft office")) return "office";
  if (isIdeLikeEnvironment(p, path, prod)) return "ide_other";
  return "unknown";
}

function detectFeature(
  app: DesktopAppId,
  processName: string,
  titleLower: string,
  titleRaw: string
): DesktopFeatureId {
  const p = processName;
  /** Cursor 侧栏 AI 时标题往往仍是文件名，默认按 AI 场景做推荐 */
  if (app === "cursor") {
    if (/debug|调试|breakpoint|断点/.test(titleLower)) return "ide_debug";
    if (/git|merge|rebase|pull request|\bpr\b|commit/.test(titleLower)) return "ide_git";
    return "cursor_ai";
  }
  if (app === "vscode" || app === "jetbrains" || app === "ide_other") {
    if (
      /\b(ai|chat|composer|agent|copilot|ask|对话|聊天|tab|inline)\b/i.test(titleRaw) ||
      /^chat\b|composer| - agent\b/i.test(titleLower)
    ) {
      return "cursor_ai";
    }
    if (/debug|调试|breakpoint|断点/.test(titleLower)) return "ide_debug";
    if (/git|merge|rebase|pull request|pr |diff|commit/.test(titleLower)) return "ide_git";
    return "cursor_edit";
  }
  if (app === "office") {
    if (/winword|word/.test(p) || /word/.test(titleLower)) return "office_word";
    if (/excel/.test(p)) return "office_excel";
    if (/powerpnt|powerpoint/.test(p)) return "office_ppt";
    return "office_word";
  }
  if (/teams|zoom|slack|webex|discord/.test(p)) return "meeting";
  if (app === "figma" || app === "photoshop") return "design";
  if (app === "terminal") return "terminal";
  return "generic_app";
}

function extractSubjectHint(title: string, _titleLower: string): string {
  if (!title) return "";
  let t = title
    .replace(
      /\s*[-—–|]\s*(cursor|visual studio code|vscode|jetbrains|windsurf|zed|lapce|fleet|trae|code|sublime).*$/i,
      ""
    )
    .replace(/\.(tsx?|jsx?|vue|py|go|rs|java|cs|cpp|md|json)$/i, "")
    .trim();
  const file = t.match(/([^\\/]+\.(tsx?|jsx?|py|md|json|vue|go|rs))$/i)?.[1];
  if (file) return file;
  if (t.length > 60) t = t.slice(0, 60);
  return t;
}

function scoreConfidence(
  app: DesktopAppId,
  feature: DesktopFeatureId,
  title: string
): DesktopFeatureContext["confidence"] {
  if (app === "unknown" && feature === "generic_app") return "low";
  if (app === "ide_other" && title.length > 2) return "medium";
  if (app === "cursor" && feature === "cursor_ai") return "high";
  if (!title.trim()) return "medium";
  if (feature === "cursor_ai") return "high";
  if (title.length > 3) return "high";
  return "medium";
}

/** 统一 Cursor 展示为 AI 场景（标题常为文件名） */
export function normalizeDesktopFeature(
  ctx: DesktopFeatureContext | null
): DesktopFeatureContext | null {
  if (!ctx || ctx.app !== "cursor") return ctx;
  return {
    ...ctx,
    feature: "cursor_ai",
    featureLabel: isEnglishLocale()
      ? "AI (Chat / Composer / Agent / ⌘K)"
      : "AI（Chat / Composer / Agent / ⌘K）"
  };
}

export function isCursorAiContext(ctx: {
  process: string;
  exePath: string;
  product: string;
  desktopFeature: DesktopFeatureContext | null;
}): boolean {
  if (ctx.desktopFeature?.app === "cursor" && ctx.desktopFeature.feature === "cursor_ai") {
    return true;
  }
  const p = ctx.process.toLowerCase();
  const path = ctx.exePath.toLowerCase();
  return p === "cursor" || path.includes("\\cursor\\") || ctx.product.toLowerCase().includes("cursor");
}

function humanizeEditorProcess(process: string, product: string, exePath: string): string {
  const prod = product.trim();
  if (prod.length >= 2 && !/^microsoft\s+windows/i.test(prod)) return prod;
  const p = process.replace(/\.exe$/i, "");
  const map: Record<string, string> = {
    windsurf: "Windsurf",
    zed: "Zed",
    lapce: "Lapce",
    fleet: "Fleet",
    trae: "Trae",
    codium: "VSCodium",
    vscodium: "VSCodium",
    sublime_text: "Sublime Text",
    code: "VS Code"
  };
  if (map[p.toLowerCase()]) return map[p.toLowerCase()]!;
  const folder = exePath.split(/[/\\]/).filter(Boolean);
  const dir = folder.length >= 2 ? folder[folder.length - 2]! : "";
  if (dir.length >= 2 && !/^(bin|x64|app)$/i.test(dir)) {
    return dir.replace(/[_-]+/g, " ").trim();
  }
  return p ? p.charAt(0).toUpperCase() + p.slice(1) : isEnglishLocale() ? "Code editor" : "代码编辑器";
}

function resolveAppLabel(app: DesktopAppId, process: string, exePath: string, product: string): string {
  if (app === "ide_other") return humanizeEditorProcess(process, product, exePath);
  return appLabel(app);
}

function appLabel(app: DesktopAppId): string {
  if (isEnglishLocale()) {
    const m: Record<DesktopAppId, string> = {
      cursor: "Cursor",
      vscode: "VS Code",
      jetbrains: "JetBrains IDE",
      office: "Microsoft Office",
      terminal: "Terminal",
      figma: "Figma",
      photoshop: "Photoshop",
      browser: "Browser",
      ide_other: "Code editor",
      unknown: "Current app"
    };
    return m[app];
  }
  const m: Record<DesktopAppId, string> = {
    cursor: "Cursor",
    vscode: "VS Code",
    jetbrains: "JetBrains IDE",
    office: "Microsoft Office",
    terminal: "终端",
    figma: "Figma",
    photoshop: "Photoshop",
    browser: "浏览器",
    ide_other: "代码编辑器",
    unknown: "当前软件"
  };
  return m[app];
}

function featureLabel(feature: DesktopFeatureId): string {
  if (isEnglishLocale()) {
    const m: Record<DesktopFeatureId, string> = {
      cursor_ai: "AI chat / smart edit",
      cursor_edit: "Coding / editing",
      ide_debug: "Debugging",
      ide_git: "Git / version control",
      office_word: "Word document",
      office_excel: "Excel spreadsheet",
      office_ppt: "PowerPoint deck",
      meeting: "Meeting / collaboration",
      design: "Design / image editing",
      terminal: "Command line",
      generic_app: "Current task"
    };
    return m[feature];
  }
  const m: Record<DesktopFeatureId, string> = {
    cursor_ai: "AI 对话 / 智能编辑",
    cursor_edit: "写代码 / 编辑",
    ide_debug: "调试",
    ide_git: "Git / 版本管理",
    office_word: "Word 文档",
    office_excel: "Excel 表格",
    office_ppt: "PPT 演示",
    meeting: "会议 / 协作",
    design: "设计 / 修图",
    terminal: "命令行",
    generic_app: "当前任务"
  };
  return m[feature];
}
