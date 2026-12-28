/**
 * 小众 / 未知桌面软件：从进程名、安装路径、产品名自动推断身份并生成辅助推荐。
 * 不依赖预置软件名单；出站均为 https 搜索或公开工具页。
 */

import type { DesktopAppId, DesktopFeatureContext } from "./desktopAppFeature";
import { isEnglishLocale } from "./appLocale";

export type DesktopDiscoveryRec = {
  id: string;
  tier: "augment" | "similar";
  title: string;
  blurb: string;
  href?: string;
  linkLabel: string;
  catalogId?: string;
};
import {
  bingSearchUrl,
  braveSearchUrl,
  githubSearchUrl,
  stackOverflowSearchUrl,
  zhihuSearchUrl
} from "./searchUrls";
import { directSearchLinkLabel, directSearchTitle } from "./searchDirectLink";
import { WEB_COMPACT_SEARCH_IDS, getWebSearchEngines } from "./searchEngineRegistry";

export type DesktopAppCategory =
  | "dev"
  | "design"
  | "office"
  | "media"
  | "utility"
  | "communication"
  | "game"
  | "general";

export type DesktopAppIdentity = {
  displayName: string;
  slug: string;
  processBase: string;
  category: DesktopAppCategory;
  /** 用于搜索的核心词 */
  searchName: string;
};

const SYSTEM_PROC =
  /^(explorer|searchhost|startmenuexperiencehost|shellexperiencehost|applicationframehost|systemsettings|textinputhost|widgetservice|dwm|csrss|svchost|runtimebroker|taskmgr|cmd|conhost|searchui|lockapp)$/i;

const KNOWN_APP_IDS: DesktopAppId[] = [
  "cursor",
  "vscode",
  "jetbrains",
  "office",
  "terminal",
  "figma",
  "photoshop",
  "browser"
];

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "app";
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}

function humanizeProcessName(process: string): string {
  const p = process.replace(/\.exe$/i, "").trim();
  if (!p) return "";
  const known: Record<string, string> = {
    windsurf: "Windsurf",
    zed: "Zed",
    lapce: "Lapce",
    fleet: "Fleet",
    trae: "Trae",
    codium: "VSCodium",
    vscodium: "VSCodium",
    obs64: "OBS Studio",
    obs32: "OBS Studio",
    notepad: "记事本",
    notepadplusplus: "Notepad++",
    everything: "Everything",
    potplayer: "PotPlayer",
    vlc: "VLC",
    notion: "Notion",
    slack: "Slack",
    discord: "Discord",
    wechat: "微信",
    qq: "QQ",
    dingtalk: "钉钉",
    feishu: "飞书",
    snipaste: "Snipaste",
    listary: "Listary",
    powertoys: "PowerToys",
    autohotkey: "AutoHotkey",
    ahk: "AutoHotkey"
  };
  const low = p.toLowerCase();
  if (known[low]) return known[low];
  if (/^[a-z0-9]+$/i.test(p) && p.length <= 20) {
    return p.charAt(0).toUpperCase() + p.slice(1);
  }
  return p;
}

function folderHintFromExePath(exePath: string): string {
  const path = exePath.replace(/\//g, "\\");
  const parts = path.split("\\").filter(Boolean);
  if (parts.length < 2) return "";
  const dir = parts[parts.length - 2]!;
  if (/^(bin|x64|x86|app|apps|program|programs|common files|windows|system32|microsoft)$/i.test(dir)) {
    return parts.length >= 3 ? parts[parts.length - 3]! : "";
  }
  return dir;
}

export function resolveDesktopAppIdentity(
  process: string,
  exePath: string,
  product: string,
  subjectHint?: string
): DesktopAppIdentity {
  const processBase = process.replace(/\.exe$/i, "").trim();
  const prod = product.trim();
  const folder = folderHintFromExePath(exePath);
  let displayName =
    (prod.length >= 2 && !/^microsoft\s+windows/i.test(prod) ? prod : "") ||
    humanizeProcessName(processBase) ||
    (folder.length >= 2 ? folder.replace(/[_-]+/g, " ").trim() : "") ||
    (isEnglishLocale() ? "Current app" : "当前软件");
  displayName = displayName.replace(/\s+/g, " ").trim().slice(0, 48);
  const fallback = isEnglishLocale() ? "Current app" : "当前软件";
  const searchName = displayName === fallback && subjectHint?.trim() ? subjectHint.trim() : displayName;

  return {
    displayName,
    slug: slug(displayName),
    processBase,
    category: inferDesktopAppCategory(processBase, exePath, product, subjectHint),
    searchName
  };
}

export function inferDesktopAppCategory(
  process: string,
  exePath: string,
  product: string,
  subjectHint?: string
): DesktopAppCategory {
  const hay = `${process} ${exePath} ${product} ${subjectHint ?? ""}`.toLowerCase();
  if (/game|steam|epic|riot|unity|unreal|\.exe.*\\games?\\/.test(hay)) return "game";
  if (/code|cursor|vscode|jetbrains|devenv|python|node|rust|go\.exe|gcc|clang|npm|git\.exe/.test(hay)) {
    return "dev";
  }
  if (/figma|photoshop|illustrator|blender|cinema|premiere|davinci|gimp|inkscape|sketch|cad|autocad|solidworks/.test(hay)) {
    return "design";
  }
  if (/winword|excel|powerpnt|office|wps|notion|obsidian|typora|xmind|pdf|acrobat/.test(hay)) {
    return "office";
  }
  if (/teams|zoom|slack|discord|wechat|qq|dingtalk|feishu|telegram|skype/.test(hay)) {
    return "communication";
  }
  if (/vlc|mpv|potplayer|spotify|music|video|obs|stream|ffmpeg|premiere/.test(hay)) {
    return "media";
  }
  if (/snip|capture|clipboard|zip|7z|winrar|everything|listary|powertoy|utility|tool|cleaner|sync/.test(hay)) {
    return "utility";
  }
  return "general";
}

export function categoryFeatureLabel(category: DesktopAppCategory): string {
  const zh: Record<DesktopAppCategory, string> = {
    dev: "开发 / 编程",
    design: "设计 / 创作",
    office: "文档 / 办公",
    media: "媒体 / 录制",
    utility: "工具 / 效率",
    communication: "沟通 / 协作",
    game: "游戏",
    general: "当前任务"
  };
  const en: Record<DesktopAppCategory, string> = {
    dev: "Development",
    design: "Design / creation",
    office: "Documents / office",
    media: "Media / recording",
    utility: "Tools / productivity",
    communication: "Chat / collaboration",
    game: "Games",
    general: "Current task"
  };
  return isEnglishLocale() ? en[category] : zh[category];
}

export function shouldRunDesktopAutoDiscovery(app: DesktopAppId, feature: string): boolean {
  if (KNOWN_APP_IDS.includes(app)) return false;
  if (app === "ide_other") return true;
  return app === "unknown" || feature === "generic_app";
}

export function isDesktopAutoDiscoveryRecId(id: string): boolean {
  return id.startsWith("dapp-");
}

function discoveryRec(
  id: string,
  title: string,
  blurb: string,
  linkLabel: string,
  href: string
): DesktopDiscoveryRec {
  return { id, tier: "augment", title, blurb, href, linkLabel };
}

export function identityFromAppLabel(label: string, subjectHint?: string): DesktopAppIdentity {
  return resolveDesktopAppIdentity(label, "", "", subjectHint);
}

function pushCompactSearchAugments(
  list: DesktopDiscoveryRec[],
  idStem: string,
  query: string,
  titleStem: string,
  blurb: string
): void {
  for (const eng of getWebSearchEngines(WEB_COMPACT_SEARCH_IDS)) {
    list.push(
      discoveryRec(
        `dapp-${idStem}-${eng.id}`,
        directSearchTitle(titleStem || query),
        blurb.trim() || eng.blurb,
        directSearchLinkLabel(),
        eng.href(query)
      )
    );
  }
}

const CATEGORY_SUFFIXES: Record<DesktopAppCategory, string[]> = {
  dev: ["教程", "快捷键", "报错", "配置", "插件", "alternative IDE", "开源替代"],
  design: ["教程", "快捷键", "插件", "素材", "在线替代", "workflow"],
  office: ["教程", "模板", "快捷键", "技巧", "宏", "在线工具"],
  media: ["教程", "设置", "快捷键", "插件", "画质", "替代软件"],
  utility: ["教程", "快捷键", "设置", "替代软件", "同类工具", "技巧"],
  communication: ["快捷键", "技巧", "插件", "机器人", "效率"],
  game: ["攻略", "设置", "模组", "优化"],
  general: ["教程", "使用技巧", "快捷键", "替代软件", "同类软件", "下载"]
};

function buildCategoryFixedTools(list: DesktopDiscoveryRec[], category: DesktopAppCategory, slug: string): void {
  if (category === "dev") {
    list.push(
      discoveryRec(
        `dapp-fix-mdn-${slug}`,
        "MDN Web 文档",
        "查 API 与语法（适合混合 Web 技术栈的小众 IDE）。",
        "打开 MDN",
        "https://developer.mozilla.org/zh-CN/"
      ),
      discoveryRec(
        `dapp-fix-regex-${slug}`,
        "regex101",
        "调试脚本与配置里的正则。",
        "打开 regex101",
        "https://regex101.com"
      )
    );
  } else if (category === "design") {
    list.push(
      discoveryRec(
        `dapp-fix-pea-${slug}`,
        "Photopea",
        "浏览器轻量修图，配合小众设计工具导出。",
        "打开 Photopea",
        "https://www.photopea.com"
      )
    );
  } else if (category === "office") {
    list.push(
      discoveryRec(
        `dapp-fix-pdf-${slug}`,
        "iLovePDF",
        "合并、压缩、转换 PDF。",
        "打开 iLovePDF",
        "https://www.ilovepdf.com/zh-cn"
      )
    );
  }
}

function localizeDiscoveryRec(r: DesktopDiscoveryRec): DesktopDiscoveryRec {
  if (!isEnglishLocale()) return r;
  let title = r.title;
  let blurb = r.blurb;
  let linkLabel = r.linkLabel;

  title = title.replace(/ · 教程与技巧$/, " · tutorials & tips");
  title = title.replace(/^发现 (.+) 的替代\/同类工具$/, "Alternatives for $1");
  title = title.replace(/ · 文档 \/ 下载 \/ 更新$/, " · docs / download / updates");
  title = title.replace(/^SO ·「(.+)」$/, 'SO · "$1"');
  title = title.replace(/^知乎 ·「(.+)」$/, 'Zhihu · "$1"');
  title = title.replace(/^知乎 · (.+) 怎么样$/, "Zhihu · $1 reviews");
  title = title.replace(/^GitHub · (.+)$/, "GitHub · $1");
  title = title.replace(/^MDN Web 文档$/, "MDN Web Docs");

  const blurbMap: Record<string, string> = {
    "查 API 与语法（适合混合 Web 技术栈的小众 IDE）。": "APIs and syntax (handy for niche IDEs in web stacks).",
    "调试脚本与配置里的正则。": "Debug regex in scripts and configs.",
    "浏览器轻量修图，配合小众设计工具导出。": "Light browser editing alongside niche design tools.",
    "合并、压缩、转换 PDF。": "Merge, compress, and convert PDFs.",
    "用独立搜索找新型、小众但功能相近的软件（需自行甄别）。": "Search for newer niche alternatives (verify yourself).",
    "查官方说明、版本更新与安装问题。": "Official docs, updates, and install issues.",
    "找开源仓库、示例与 issue。": "Open-source repos, examples, and issues.",
    "看中文用户评价与使用场景。": "Chinese community reviews and use cases.",
    "找中文社区经验与踩坑分享。": "Chinese community tips and pitfalls.",
    "全网教程与技巧。": "Tutorials and tips across the web.",
    "找替代品与新型工具。": "Alternatives and newer tools.",
    "开源实现与示例。": "Open-source implementations and examples."
  };
  if (blurbMap[blurb]) blurb = blurbMap[blurb];
  else if (blurb.startsWith("根据进程/产品名「")) {
    blurb = blurb.replace(
      /^根据进程\/产品名「(.+)」在全网找使用教程、快捷键与设置说明。$/,
      'Search the web for tutorials, shortcuts, and settings for "$1" (from process/product name).'
    );
  } else if (blurb.startsWith("结合当前窗口主题「")) {
    blurb = blurb.replace(
      /^结合当前窗口主题「(.+)」搜技术问答。$/,
      'Search Q&A for window topic "$1".'
    );
  } else if (blurb.startsWith("针对 ")) {
    blurb = blurb.replace(/^针对 (.+) 的(.+)向资料。$/, "Resources on $2 for $1.");
  }

  const linkMap: Record<string, string> = {
    "打开 MDN": "Open MDN",
    "打开 regex101": "Open regex101",
    "打开 Photopea": "Open Photopea",
    "打开 iLovePDF": "Open iLovePDF",
    "搜索文档": "Search docs",
    "GitHub 搜索": "GitHub search",
    "打开知乎": "Open Zhihu"
  };
  linkLabel = linkMap[linkLabel] ?? linkLabel;

  return { ...r, title, blurb, linkLabel };
}

/** 为小众/未知桌面软件生成辅助条目（插入 augment 列表前部） */
export function appendDesktopAutoDiscoveryRecs(
  list: DesktopDiscoveryRec[],
  desktop: DesktopFeatureContext,
  process: string,
  exePath: string,
  product: string
): DesktopAppIdentity | null {
  if (!shouldRunDesktopAutoDiscovery(desktop.app, desktop.feature)) return null;
  if (SYSTEM_PROC.test(process.replace(/\.exe$/i, ""))) return null;

  const startIdx = list.length;
  const id = resolveDesktopAppIdentity(process, exePath, product, desktop.subjectHint);
  const name = id.searchName;
  const slug = id.slug;
  const subj = desktop.subjectHint?.trim();

  list.push(
    discoveryRec(
      `dapp-guide-bing-${slug}`,
      `${id.displayName} · 教程与技巧`,
      `根据进程/产品名「${name}」在全网找使用教程、快捷键与设置说明。`,
      directSearchLinkLabel(),
      bingSearchUrl(`${name} 教程 快捷键 使用技巧`)
    ),
    discoveryRec(
      `dapp-alt-brave-${slug}`,
      `发现 ${id.displayName} 的替代/同类工具`,
      "用独立搜索找新型、小众但功能相近的软件（需自行甄别）。",
      directSearchLinkLabel(),
      braveSearchUrl(`${name} alternative software 替代 同类工具`)
    ),
    discoveryRec(
      `dapp-doc-bing-${slug}`,
      `${id.displayName} · 文档 / 下载 / 更新`,
      "查官方说明、版本更新与安装问题。",
      "搜索文档",
      bingSearchUrl(`${name} 官方文档 下载 更新`)
    )
  );

  if (subj && subj !== name) {
    list.push(
      discoveryRec(
        `dapp-subj-so-${slug}`,
        `SO ·「${truncate(subj, 22)}」`,
        `结合当前窗口主题「${truncate(subj, 28)}」搜技术问答。`,
        "Stack Overflow",
        stackOverflowSearchUrl(`${name} ${subj}`)
      ),
      discoveryRec(
        `dapp-subj-zhihu-${slug}`,
        `知乎 ·「${truncate(subj, 20)}」`,
        "找中文社区经验与踩坑分享。",
        "打开知乎",
        zhihuSearchUrl(`${name} ${subj}`)
      )
    );
  } else if (id.category === "dev") {
    list.push(
      discoveryRec(
        `dapp-gh-${slug}`,
        `GitHub · ${name}`,
        "找开源仓库、示例与 issue。",
        "GitHub 搜索",
        githubSearchUrl(name)
      )
    );
  } else {
    list.push(
      discoveryRec(
        `dapp-zhihu-${slug}`,
        `知乎 · ${name} 怎么样`,
        "看中文用户评价与使用场景。",
        "打开知乎",
        zhihuSearchUrl(`${name} 使用体验 推荐`)
      )
    );
  }

  buildCategoryFixedTools(list, id.category, slug);

  for (const suf of CATEGORY_SUFFIXES[id.category].slice(0, 3)) {
    pushCompactSearchAugments(
      list,
      `disc-${slug}-${slugQuery(suf)}`,
      `${name} ${suf}`,
      truncate(`${name} ${suf}`, 28),
      `针对 ${id.displayName} 的${suf}向资料。`
    );
  }

  if (isEnglishLocale()) {
    for (let i = startIdx; i < list.length; i++) {
      list[i] = localizeDiscoveryRec(list[i]!);
    }
  }

  return id;
}

function slugQuery(s: string): string {
  return s.replace(/\s+/g, "-").slice(0, 16);
}

export function enrichUnknownDesktopContext(
  desktop: DesktopFeatureContext,
  process: string,
  exePath: string,
  product: string
): DesktopFeatureContext {
  if (desktop.app === "ide_other") {
    return { ...desktop, confidence: desktop.confidence === "low" ? "medium" : desktop.confidence };
  }
  if (!shouldRunDesktopAutoDiscovery(desktop.app, desktop.feature)) return desktop;
  const id = resolveDesktopAppIdentity(process, exePath, product, desktop.subjectHint);
  const unknownLabel = isEnglishLocale() ? "Current app" : "当前软件";
  const confidence =
    id.displayName !== unknownLabel && (product.trim() || exePath.trim()) ? "medium" : desktop.confidence;
  return {
    ...desktop,
    appLabel: id.displayName,
    featureLabel: categoryFeatureLabel(id.category),
    confidence
  };
}

export type DesktopDiscoveryPortal = {
  tag: string;
  label: string;
  blurb: string;
  linkLabel: string;
  href: (q: string) => string;
};

export function buildDesktopDiscoveryPortals(identity: DesktopAppIdentity): {
  search: DesktopDiscoveryPortal[];
  suffixes: string[];
} {
  const slug = identity.slug;
  const name = identity.searchName;
  if (isEnglishLocale()) {
    return {
      search: [
        {
          tag: `dapp-guide-${slug}`,
          label: `${identity.displayName} tutorials`,
          blurb: "Tutorials and tips across the web.",
          linkLabel: directSearchLinkLabel(),
          href: (q) => bingSearchUrl(q.includes(name) ? q : `${name} ${q} tutorial`)
        },
        {
          tag: `dapp-alt-${slug}`,
          label: "Find similar apps",
          blurb: "Alternatives and newer tools.",
          linkLabel: directSearchLinkLabel(),
          href: (q) =>
            braveSearchUrl(
              q.includes("alternative") ? q : `${name} alternative similar software`
            )
        },
        {
          tag: `dapp-gh-${slug}`,
          label: "GitHub",
          blurb: "Open-source implementations and examples.",
          linkLabel: directSearchLinkLabel(),
          href: (q) => githubSearchUrl(q)
        }
      ],
      suffixes: [
        "tutorial",
        "shortcuts",
        "tips",
        "plugins",
        "alternative",
        "workflow",
        "settings"
      ]
    };
  }
  return {
    search: [
      {
        tag: `dapp-guide-${slug}`,
        label: `${identity.displayName} 教程`,
        blurb: "全网教程与技巧。",
        linkLabel: directSearchLinkLabel(),
        href: (q) => bingSearchUrl(q.includes(name) ? q : `${name} ${q} 教程`)
      },
      {
        tag: `dapp-alt-${slug}`,
        label: "发现同类软件",
        blurb: "找替代品与新型工具。",
        linkLabel: directSearchLinkLabel(),
        href: (q) => braveSearchUrl(q.includes("替代") || q.includes("alternative") ? q : `${name} alternative 同类软件`)
      },
      {
        tag: `dapp-gh-${slug}`,
        label: "GitHub",
        blurb: "开源实现与示例。",
        linkLabel: directSearchLinkLabel(),
        href: (q) => githubSearchUrl(q)
      }
    ],
    suffixes: [
      ...CATEGORY_SUFFIXES[identity.category],
      "小众软件",
      "推荐",
      "对比"
    ]
  };
}

export function discoveryQueriesForDesktop(
  identity: DesktopAppIdentity,
  subjectHint: string
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (q: string) => {
    const t = q.trim();
    if (t.length < 2 || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  push(identity.searchName);
  if (subjectHint.trim() && subjectHint !== identity.searchName) {
    push(`${identity.searchName} ${subjectHint}`);
  }
  for (const s of CATEGORY_SUFFIXES[identity.category].slice(0, 5)) {
    push(`${identity.searchName} ${s}`);
  }
  return out.slice(0, 8);
}
