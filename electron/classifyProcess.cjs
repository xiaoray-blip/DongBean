const BROWSER_PROC = [
  "chrome",
  "msedge",
  "edge",
  "firefox",
  "brave",
  "opera",
  "vivaldi",
  "waterfox",
  "arc"
];

function isBrowserProcessName(name) {
  if (!name || typeof name !== "string") return false;
  const p = name.toLowerCase().replace(/\.exe$/i, "");
  return BROWSER_PROC.some((x) => p === x || p.includes(x));
}

/** 从浏览器窗口标题粗猜情境（读不到 URL，仅用标题关键词） */
function inferSceneFromWindowTitle(title) {
  if (!title || typeof title !== "string") return null;
  const t = title.toLowerCase();
  if (/steam|steampowered|epic\s*games|battle\.net|gog\.com|xbox\.com\/games/.test(t)) return "win_relax";
  if (
    /youtube|youtu\.be|bilibili|哔哩|b23\.tv|b站|netflix|twitch|douyin|抖音|iqiyi|youku|spotify\.com\/|music\.163|qq\.com\/music|番剧|直播间/.test(
      t
    )
  ) {
    return "win_relax";
  }
  if (
    /github|gitlab|gitee|bitbucket|stackoverflow|vscode\.dev|regex101|mdn\.|developer\.mozilla|notion\.|docs\.|wikipedia|维基|yuque|语雀|feishu|飞书|jira\.|confluence|figma\.com|csdn|淘宝|taobao|jd\.com|京东|知乎|zhihu|新闻|news/.test(
      t
    )
  ) {
    return "win_work";
  }
  if (/微博|weibo|小红书|豆瓣|twitter|x\.com/.test(t)) return "win_relax";
  return null;
}

/**
 * 根据前台进程名及安装路径 / 产品名 / 窗口标题粗分 Windows 情境（本机启发式）。
 * @param {string | null | undefined} name
 * @param {{ foregroundExePath?: string; foregroundProductName?: string; foregroundWindowTitle?: string }} [meta]
 * @returns {"none"|"win_work"|"win_relax"}
 */
function inferSceneFromProcess(name, meta) {
  const exePath = (meta?.foregroundExePath || "").toLowerCase();
  const product = (meta?.foregroundProductName || "").toLowerCase();
  const winTitle = meta?.foregroundWindowTitle || "";

  const pathHintsGame = [
    "\\steam\\",
    "\\epic games\\",
    "\\riot games\\",
    "\\battle.net\\",
    "\\ubisoft\\",
    "\\ea games\\",
    "\\zenimax\\",
    "\\xboxgames\\"
  ];
  const pathHintsWork = [
    "\\microsoft vs code\\",
    "\\cursor\\",
    "\\jetbrains\\",
    "\\github desktop\\",
    "\\slack\\",
    "\\notion\\",
    "\\zoom\\",
    "\\webex\\",
    "\\microsoft office\\",
    "\\windowsapps\\",
    "\\autodesk\\"
  ];

  if (pathHintsGame.some((x) => exePath.includes(x))) return "win_relax";
  if (pathHintsWork.some((x) => exePath.includes(x))) return "win_work";

  if (product.includes("visual studio") && !product.includes("code")) return "win_work";
  if (product.includes("autodesk") || product.includes("blender")) return "win_work";
  if (product.includes("unity")) return "win_work";

  if (!name || typeof name !== "string") return "none";
  const p = name.toLowerCase().replace(/\.exe$/i, "");

  const gamePat = [
    "steam",
    "epicgames",
    "valorant",
    "riot",
    "league",
    "roblox",
    "minecraft",
    "fortnite",
    "cs2",
    "csgo",
    "gta",
    "elden",
    "javaw",
    "overwatch",
    "battle.net",
    "galaxyclient",
    "xbox",
    "dolphin",
    "yuzu",
    "ryujinx",
    "gamingservices",
    "stardew",
    "hollow_knight"
  ];
  const workPat = [
    "devenv",
    "code",
    "cursor",
    "winword",
    "excel",
    "powerpnt",
    "outlook",
    "teams",
    "onenote",
    "acrobat",
    "figma",
    "webstorm",
    "pycharm",
    "idea64",
    "rider64",
    "dbeaver",
    "windowsterminal",
    "wt",
    "pwsh",
    "powershell",
    "slack",
    "notion",
    "obsidian",
    "zoom",
    "webex"
  ];
  const relaxPat = [
    "spotify",
    "foobar",
    "musicbee",
    "vlc",
    "mpv",
    "netflix",
    "disney",
    "audacious",
    "aimp",
    "msphotos",
    "discord",
    "telegram"
  ];

  if (gamePat.some((x) => p.includes(x))) return "win_relax";
  if (workPat.some((x) => p.includes(x))) return "win_work";
  if (relaxPat.some((x) => p.includes(x))) return "win_relax";

  const browser =
    isBrowserProcessName(p) ||
    /\\google\\chrome\\|\\microsoft\\edge\\|\\mozilla firefox\\|\\bravesoftware\\|\\vivaldi\\/.test(
      exePath
    ) ||
    /google chrome|microsoft edge|mozilla firefox|brave|vivaldi/.test(product);
  if (browser) {
    const fromTitle = inferSceneFromWindowTitle(winTitle);
    if (fromTitle) return fromTitle;
    return "win_work";
  }

  return "none";
}

const SELF_PROC = /^(electron|DongBean|咚豆|懂你|playmate-win|playmate|dongbean)$/i;

/** 仅过滤采集脚本自身抢焦点时的进程（不误伤用户正在用的 Windows Terminal / cmd） */
const SNAPSHOT_NOISE_PROC = /^(powershell|pwsh|conhost)$/i;

function isSnapshotNoiseForeground(meta) {
  if (!meta) return false;
  const fg = meta.foregroundProcess;
  if (!fg) return false;
  const p = String(fg).toLowerCase().replace(/\.exe$/i, "");
  return SNAPSHOT_NOISE_PROC.test(p);
}

/** 前台是否为 DongBean 自身窗口 */
function isPlaymateSelfForeground(meta) {
  const fg = meta?.foregroundProcess;
  if (!fg) return false;
  const p = String(fg).toLowerCase().replace(/\.exe$/i, "");
  if (SELF_PROC.test(p)) return true;
  const exePath = (meta?.foregroundExePath || "").toLowerCase();
  return (
    exePath.includes("playmate-win") ||
    exePath.includes("DongBean") ||
    exePath.includes("咚豆") ||
    exePath.includes("懂你") ||
    (exePath.includes("electron.exe") &&
      (exePath.includes("playmate") || exePath.includes("dongbean") || exePath.includes("懂你")))
  );
}

/**
 * 启动时应显示的界面：始终进入主界面（主页面）。
 * @param {{ foregroundProcess?: string; foregroundExePath?: string } | null | undefined} _snap
 * @returns {"main"}
 */
function pickStartupSurface(_snap) {
  return "main";
}

module.exports = {
  inferSceneFromProcess,
  isBrowserProcessName,
  inferSceneFromWindowTitle,
  isPlaymateSelfForeground,
  isSnapshotNoiseForeground,
  pickStartupSurface
};
