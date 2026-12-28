import type { BrowserPageHints } from "./browserPageHints";
import { isEditorDesktopApp, type DesktopFeatureContext } from "./desktopAppFeature";
import type { WindowsSnapshot } from "./store";
import {
  isPlaymateSelfForegroundSnap,
  isUsableAssistForegroundSnapshot,
  pickBestAssistSnapshot,
} from "./snapshotPriority";

function normProc(name?: string): string {
  return (name ?? "").toLowerCase().replace(/\.exe$/i, "");
}

export {
  assistForegroundPriority,
  isDedicatedBrowserForeground,
  isDevCollectorForegroundSnap,
  isPlaymateSelfForegroundSnap,
  isSnapshotNoiseForegroundSnap,
  isTerminalLikeForegroundSnap,
  isUsableAssistForegroundSnapshot,
  pickBestAssistSnapshot,
  shouldReplaceAssistExternalSnapshot
} from "./snapshotPriority";

/** @deprecated 使用 isPlaymateSelfForegroundSnap */
export function isPlaymateSelfForeground(snap: WindowsSnapshot | undefined): boolean {
  return isPlaymateSelfForegroundSnap(snap);
}

/** @deprecated 使用 isSnapshotNoiseForegroundSnap */
export function isSnapshotNoiseForeground(snap: WindowsSnapshot | undefined): boolean {
  const p = (snap?.foregroundProcess ?? "").toLowerCase().replace(/\.exe$/i, "");
  return /^(powershell|pwsh|conhost)$/.test(p);
}

export function pickForegroundFields(
  snap: WindowsSnapshot
): Pick<
  WindowsSnapshot,
  | "foregroundProcess"
  | "foregroundExePath"
  | "foregroundProductName"
  | "foregroundWindowTitle"
  | "inferredScene"
> {
  return {
    foregroundProcess: snap.foregroundProcess,
    foregroundExePath: snap.foregroundExePath,
    foregroundProductName: snap.foregroundProductName,
    foregroundWindowTitle: snap.foregroundWindowTitle,
    inferredScene: snap.inferredScene
  };
}

/** 辅助推荐是否应随此外部快照更新而刷新 UI */
export function assistSnapshotKey(snap: WindowsSnapshot | undefined): string {
  if (!snap) return "";
  const p = normProc(snap.foregroundProcess);
  const t = (snap.foregroundWindowTitle ?? "").slice(0, 120).toLowerCase();
  const prod = (snap.foregroundProductName ?? "").toLowerCase();
  return `${p}|${prod}|${t}|${snap.inferredScene}`;
}

/**
 * 辅助功能列表重置键：IDE 内换文件不重置；浏览器按域名/进程区分。
 * （完整 assistSnapshotKey 含标题，Cursor 一切文件就清空列表导致空白与卡顿）
 */
export function assistFeatureListResetKey(
  snap: WindowsSnapshot | undefined,
  desktopFeature?: DesktopFeatureContext | null,
  pageHints?: Pick<BrowserPageHints, "isBrowser" | "hosts">
): string {
  if (!snap) return "";
  if (desktopFeature && isEditorDesktopApp(desktopFeature.app)) {
    return `${normProc(snap.foregroundProcess)}|${desktopFeature.app}|${desktopFeature.feature}|${snap.inferredScene ?? "none"}`;
  }
  if (pageHints?.isBrowser) {
    const hosts = pageHints.hosts.slice(0, 2).join("|");
    return `${normProc(snap.foregroundProcess)}|${hosts}|${snap.inferredScene ?? "none"}`;
  }
  return assistSnapshotKey(snap);
}

/** 推荐/辅助用的有效快照：浏览器 / 桌面软件优先于终端与采集噪声 */
export function pickAssistSnapshot(
  current: WindowsSnapshot | undefined,
  lastExternal: WindowsSnapshot | undefined,
  maxAgeMs = 15 * 60 * 1000
): WindowsSnapshot | undefined {
  const candidates: WindowsSnapshot[] = [];

  if (isUsableAssistForegroundSnapshot(current)) candidates.push(current);

  if (lastExternal && isUsableAssistForegroundSnapshot(lastExternal)) {
    if (Date.now() - lastExternal.at <= maxAgeMs) candidates.push(lastExternal);
    else if (current && isPlaymateSelfForegroundSnap(current)) candidates.push(lastExternal);
  }

  const best = pickBestAssistSnapshot(...candidates);
  if (best) {
    return best;
  }

  if (
    lastExternal &&
    isUsableAssistForegroundSnapshot(lastExternal) &&
    current &&
    isPlaymateSelfForegroundSnap(current)
  ) {
    return lastExternal;
  }

  return undefined;
}

export function shouldRefreshExternalSnapshot(snap: WindowsSnapshot | undefined): boolean {
  return isUsableAssistForegroundSnapshot(snap);
}

/** 外部快照是否变化（进程 + 标题前缀，用于避免 ref/state 不同步时误跳过更新） */
export function externalSnapshotKey(snap: WindowsSnapshot | undefined): string {
  if (!snap) return "";
  return [
    normProc(snap.foregroundProcess),
    (snap.foregroundWindowTitle ?? "").slice(0, 120),
    snap.inferredScene ?? "none"
  ].join("|");
}
