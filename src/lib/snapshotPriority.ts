import {
  isBrowserProcessName,
  isEmbeddedIdeBrowserTab,
  isIdeHostProcess
} from "./browserPageHints";
import type { WindowsSnapshot } from "./store";

const SELF_PROC = /^(electron|DongBean|咚豆|懂你|playmate-win|playmate|dongbean)$/i;

/** 采集脚本自身抢焦点 */
const SNAPSHOT_NOISE_PROC = /^(powershell|pwsh|conhost)$/i;

/** 终端类进程（推荐优先级最低，可被浏览器/桌面软件覆盖） */
const TERMINAL_PROC = /^(pwsh|powershell|windowsterminal|wt|bash|cmd|sh)$/i;

const DESKTOP_APP_PROC =
  /^(cursor|code|devenv|webstorm|pycharm|idea|rider|clion|goland|winword|excel|powerpnt|figma|photoshop|notion|slack|teams|zoom|obs64|obs32|discord|wechat|qq|dingtalk|feishu|windsurf|zed|lapce|fleet|trae|codium|vscodium|sublime_text)$/i;

/** WT 内嵌 cmd / 系统 cmd 窗口标题（dev 实锤：管理员: C:\Windows\system32\cmd.exe） */
const DEV_SHELL_TITLE =
  /cmd\.exe|system32\\cmd|管理员.*cmd|npm|pnpm|yarn|vite|electron|concurrently|node\s|dev:electron|playmate-win|tsc|wait-on/i;

function normProc(name?: string): string {
  return (name ?? "").toLowerCase().replace(/\.exe$/i, "");
}

/** Chrome / Firefox 等独立浏览器（非 Cursor/VS Code 内嵌 Browser Tab） */
export function isDedicatedBrowserForeground(snap: WindowsSnapshot | undefined): boolean {
  if (!snap) return false;
  const p = normProc(snap.foregroundProcess);
  return isBrowserProcessName(p) && !isIdeHostProcess(p);
}

export function isPlaymateSelfForegroundSnap(snap: WindowsSnapshot | undefined): boolean {
  if (!snap) return false;
  const p = normProc(snap.foregroundProcess);
  if (SELF_PROC.test(p)) return true;
  const path = (snap.foregroundExePath ?? "").toLowerCase();
  return (
    path.includes("playmate-win") ||
    path.includes("DongBean") ||
    path.includes("咚豆") ||
    path.includes("懂你") ||
    (path.includes("electron.exe") && (path.includes("playmate") || path.includes("dongbean") || path.includes("懂你")))
  );
}

export function isSnapshotNoiseForegroundSnap(snap: WindowsSnapshot | undefined): boolean {
  return SNAPSHOT_NOISE_PROC.test(normProc(snap?.foregroundProcess));
}

export function isTerminalLikeForegroundSnap(snap: WindowsSnapshot | undefined): boolean {
  return TERMINAL_PROC.test(normProc(snap?.foregroundProcess));
}

/** npm / vite / dev 用的 cmd 窗口，不算真实用户前台 */
export function isDevCollectorForegroundSnap(snap: WindowsSnapshot | undefined): boolean {
  if (!snap) return false;
  const p = normProc(snap.foregroundProcess);
  const title = snap.foregroundWindowTitle ?? "";
  const path = (snap.foregroundExePath ?? "").toLowerCase();

  if (/^(windowsterminal|wt)$/.test(p) && DEV_SHELL_TITLE.test(title)) return true;

  if (DEV_SHELL_TITLE.test(title)) {
    if (SNAPSHOT_NOISE_PROC.test(p) || /^(cmd|conhost)$/.test(p)) return true;
  }
  if (/\\windows\\system32\\cmd\.exe$/i.test(path) && title.trim().length <= 2) return true;
  return false;
}

/** 前台优先级：浏览器 / 桌面软件 > 通用 > 终端 > DongBean 自身 > 采集噪声 */
export function assistForegroundPriority(snap: WindowsSnapshot | undefined): number {
  if (!snap) return 0;
  const hasFg = Boolean(
    snap.foregroundProcess?.trim() ||
      snap.foregroundExePath?.trim() ||
      snap.foregroundProductName?.trim() ||
      snap.foregroundWindowTitle?.trim()
  );
  if (!hasFg) return 0;
  if (isDevCollectorForegroundSnap(snap) || isSnapshotNoiseForegroundSnap(snap)) return 0;
  if (isPlaymateSelfForegroundSnap(snap)) return 1;
  if (isTerminalLikeForegroundSnap(snap)) return 2;
  const p = normProc(snap.foregroundProcess);
  const path = (snap.foregroundExePath ?? "").toLowerCase();
  if (
    isBrowserProcessName(p) ||
    isEmbeddedIdeBrowserTab(p, snap.foregroundWindowTitle) ||
    /\\google\\chrome\\|\\microsoft\\edge\\|\\mozilla firefox\\|\\bravesoftware\\/.test(path)
  ) {
    return 5;
  }
  if (DESKTOP_APP_PROC.test(p)) return 4;
  if (path.includes("\\cursor\\") || path.includes("\\vscode\\") || path.includes("jetbrains")) return 4;
  if (snap.foregroundWindowTitle?.trim() || snap.foregroundProductName?.trim()) return 3;
  return 2;
}

function snapshotFreshness(snap: WindowsSnapshot): number {
  let score = assistForegroundPriority(snap);
  if (isDedicatedBrowserForeground(snap)) score += 0.25;
  else if (isIdeHostProcess(normProc(snap.foregroundProcess))) score -= 0.1;
  return score;
}

export function isUsableAssistForegroundSnapshot(
  snap: WindowsSnapshot | undefined
): snap is WindowsSnapshot {
  if (!snap) return false;
  if (isPlaymateSelfForegroundSnap(snap)) return false;
  if (isDevCollectorForegroundSnap(snap) || isSnapshotNoiseForegroundSnap(snap)) return false;
  if (isTerminalLikeForegroundSnap(snap)) {
    const title = (snap.foregroundWindowTitle ?? "").trim();
    if (title.length < 2) return false;
    if (DEV_SHELL_TITLE.test(title)) return false;
  }
  return Boolean(
    snap.foregroundProcess?.trim() ||
      snap.foregroundExePath?.trim() ||
      snap.foregroundProductName?.trim() ||
      snap.foregroundWindowTitle?.trim()
  );
}

export function shouldReplaceAssistExternalSnapshot(
  incoming: WindowsSnapshot | undefined,
  previous: WindowsSnapshot | undefined
): boolean {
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

export function pickBestAssistSnapshot(
  ...candidates: (WindowsSnapshot | undefined)[]
): WindowsSnapshot | undefined {
  let best: WindowsSnapshot | undefined;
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
      } else if (isDedicatedBrowserForeground(snap) === isDedicatedBrowserForeground(best) && snap.at > best.at) {
        best = snap;
      }
    }
  }
  return best;
}
