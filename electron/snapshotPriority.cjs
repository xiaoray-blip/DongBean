const BROWSER_PROC =
  /^(chrome|msedge|edge|firefox|brave|opera|vivaldi|waterfox|arc)$/i;

const SELF_PROC = /^(electron|DongBean|咚豆|懂你|playmate-win|playmate|dongbean)$/i;

/** 采集脚本自身抢焦点 */
const SNAPSHOT_NOISE_PROC = /^(powershell|pwsh|conhost)$/i;

/** 终端类进程（推荐优先级最低，可被浏览器/桌面软件覆盖） */
const TERMINAL_PROC = /^(pwsh|powershell|windowsterminal|wt|bash|cmd|sh)$/i;

const DESKTOP_APP_PROC =
  /^(cursor|code|devenv|webstorm|pycharm|idea|rider|clion|goland|winword|excel|powerpnt|figma|photoshop|notion|slack|teams|zoom|obs64|obs32|discord|wechat|qq|dingtalk|feishu|windsurf|zed|lapce|fleet|trae|codium|vscodium|sublime_text)$/i;

const DEV_COLLECTOR_TITLE =
  /npm|pnpm|yarn|vite|electron|concurrently|node\s|dev:electron|playmate-win|tsc|wait-on/i;

const DEV_SHELL_TITLE =
  /cmd\.exe|system32\\cmd|管理员.*cmd|npm|pnpm|yarn|vite|electron|concurrently|node\s|dev:electron|playmate-win|tsc|wait-on/i;

function normProc(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/\.exe$/i, "");
}

function isPlaymateSelfForeground(snap) {
  if (!snap) return false;
  const p = normProc(snap.foregroundProcess);
  if (SELF_PROC.test(p)) return true;
  const exe = String(snap.foregroundExePath ?? "").toLowerCase();
  return (
    exe.includes("playmate-win") ||
    exe.includes("DongBean") ||
    exe.includes("咚豆") ||
    exe.includes("懂你") ||
    (exe.includes("electron.exe") && (exe.includes("playmate") || exe.includes("dongbean") || exe.includes("懂你")))
  );
}

function isSnapshotNoiseForeground(snap) {
  const p = normProc(snap?.foregroundProcess);
  return SNAPSHOT_NOISE_PROC.test(p);
}

function isTerminalLikeForeground(snap) {
  const p = normProc(snap?.foregroundProcess);
  return TERMINAL_PROC.test(p);
}

function isDevCollectorForeground(snap) {
  if (!snap) return false;
  const p = normProc(snap.foregroundProcess);
  const title = String(snap.foregroundWindowTitle ?? "");
  const path = String(snap.foregroundExePath ?? "").toLowerCase();

  if (/^(windowsterminal|wt)$/.test(p) && DEV_SHELL_TITLE.test(title)) return true;

  if (DEV_SHELL_TITLE.test(title)) {
    if (SNAPSHOT_NOISE_PROC.test(p) || /^(cmd|conhost)$/.test(p)) return true;
  }
  if (/\\windows\\system32\\cmd\.exe$/i.test(path) && title.trim().length <= 2) return true;
  return false;
}

const IDE_BROWSER_PROC =
  /^(cursor|code|vscode|vscodium|codium|windsurf|trae|zed|fleet)$/i;

function isEmbeddedIdeBrowserTab(process, windowTitle) {
  const p = normProc(process);
  if (!IDE_BROWSER_PROC.test(p)) return false;
  const t = String(windowTitle ?? "").trim();
  if (!t) return false;
  if (/^browser tab\b/i.test(t)) return true;
  if (/\b(simple browser|browser preview|browser tab)\b/i.test(t)) return true;
  if (/\bbrowser\b/i.test(t) && /\b(cursor|visual studio code|vscode)\b/i.test(t)) return true;
  return false;
}

function isIdeHostProcess(process) {
  const p = normProc(process);
  return Boolean(p && IDE_BROWSER_PROC.test(p));
}

function isDedicatedBrowserForeground(snap) {
  if (!snap) return false;
  const p = normProc(snap.foregroundProcess);
  return BROWSER_PROC.test(p) && !isIdeHostProcess(p);
}

function isBrowserForeground(snap) {
  const p = normProc(snap?.foregroundProcess);
  if (BROWSER_PROC.test(p)) return true;
  if (isEmbeddedIdeBrowserTab(p, snap?.foregroundWindowTitle)) return true;
  const path = String(snap?.foregroundExePath ?? "").toLowerCase();
  return /\\google\\chrome\\|\\microsoft\\edge\\|\\mozilla firefox\\|\\bravesoftware\\/.test(path);
}

/**
 * 前台优先级：浏览器 / 桌面软件 > 通用 > 终端 > DongBean 自身 > 采集噪声
 * @returns {number}
 */
function assistForegroundPriority(snap) {
  if (!snap) return 0;
  const hasFg = Boolean(
    String(snap.foregroundProcess ?? "").trim() ||
      String(snap.foregroundExePath ?? "").trim() ||
      String(snap.foregroundProductName ?? "").trim() ||
      String(snap.foregroundWindowTitle ?? "").trim()
  );
  if (!hasFg) return 0;
  if (isDevCollectorForeground(snap) || isSnapshotNoiseForeground(snap)) return 0;
  if (isPlaymateSelfForeground(snap)) return 1;
  if (isTerminalLikeForeground(snap)) return 2;
  const p = normProc(snap.foregroundProcess);
  const path = String(snap.foregroundExePath ?? "").toLowerCase();
  if (isBrowserForeground(snap)) return 5;
  if (DESKTOP_APP_PROC.test(p)) return 4;
  if (path.includes("\\cursor\\") || path.includes("\\vscode\\") || path.includes("jetbrains")) return 4;
  if (snap.foregroundWindowTitle?.trim() || snap.foregroundProductName?.trim()) return 3;
  return 2;
}

function snapshotFreshness(snap) {
  let score = assistForegroundPriority(snap);
  if (isDedicatedBrowserForeground(snap)) score += 0.25;
  else if (isIdeHostProcess(normProc(snap.foregroundProcess))) score -= 0.1;
  return score;
}

function isUsableAssistForegroundSnapshot(snap) {
  if (!snap) return false;
  if (isPlaymateSelfForeground(snap)) return false;
  if (isDevCollectorForeground(snap) || isSnapshotNoiseForeground(snap)) return false;
  if (isTerminalLikeForeground(snap)) {
    const title = String(snap.foregroundWindowTitle ?? "").trim();
    if (title.length < 2) return false;
    if (DEV_SHELL_TITLE.test(title)) return false;
  }
  return Boolean(
    snap.foregroundProcess?.trim?.() ||
      snap.foregroundExePath?.trim?.() ||
      snap.foregroundProductName?.trim?.() ||
      snap.foregroundWindowTitle?.trim?.()
  );
}

function shouldReplaceAssistExternalSnapshot(incoming, previous) {
  if (!isUsableAssistForegroundSnapshot(incoming)) return false;
  if (!previous || !isUsableAssistForegroundSnapshot(previous)) return true;
  const inProc = normProc(incoming.foregroundProcess);
  const prevProc = normProc(previous.foregroundProcess);
  if (inProc && prevProc && inProc !== prevProc) return true;
  const inRank = snapshotFreshness(incoming);
  const prevRank = snapshotFreshness(previous);
  if (inRank > prevRank) return true;
  if (inRank < prevRank) return false;
  if (isDedicatedBrowserForeground(incoming) && !isDedicatedBrowserForeground(previous)) return true;
  if (!isDedicatedBrowserForeground(incoming) && isDedicatedBrowserForeground(previous)) return false;
  return incoming.at >= previous.at;
}

function pickBestAssistSnapshot(...candidates) {
  let best = undefined;
  let bestRank = -1;
  for (const snap of candidates) {
    if (!snap || !isUsableAssistForegroundSnapshot(snap)) continue;
    const rank = snapshotFreshness(snap);
    if (rank > bestRank) {
      best = snap;
      bestRank = rank;
    } else if (rank === bestRank && best) {
      if (isDedicatedBrowserForeground(snap) && !isDedicatedBrowserForeground(best)) {
        best = snap;
      } else if (
        isDedicatedBrowserForeground(snap) === isDedicatedBrowserForeground(best) &&
        snap.at > best.at
      ) {
        best = snap;
      }
    }
  }
  return best;
}

module.exports = {
  assistForegroundPriority,
  isBrowserForeground,
  isDevCollectorForeground,
  isPlaymateSelfForeground,
  isSnapshotNoiseForeground,
  isTerminalLikeForeground,
  isUsableAssistForegroundSnapshot,
  pickBestAssistSnapshot,
  shouldReplaceAssistExternalSnapshot
};
