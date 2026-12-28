import { assistForegroundPriority, isUsableAssistForegroundSnapshot, pickForegroundFields } from "./snapshotContext";
import type { WindowsSnapshot } from "./store";

function normProc(name?: string): string {
  return (name ?? "").toLowerCase().replace(/\.exe$/i, "");
}

/** 新快照缺标题/产品名时，从较完整的外部或上一帧前台字段补全 */
export function coalesceRicherForegroundSnap(
  prev: WindowsSnapshot | undefined,
  next: WindowsSnapshot
): WindowsSnapshot {
  if (!prev) return next;
  const prevProc = normProc(prev.foregroundProcess);
  const nextProc = normProc(next.foregroundProcess);
  if (prevProc && nextProc && prevProc !== nextProc) return next;
  const nextTitle = (next.foregroundWindowTitle ?? "").trim();
  const prevTitle = (prev.foregroundWindowTitle ?? "").trim();
  if (nextTitle || !prevTitle) return next;
  const nextRank = assistForegroundPriority(next);
  const prevRank = assistForegroundPriority(prev);
  if (prevRank >= nextRank) {
    return { ...next, ...pickForegroundFields(prev), at: next.at };
  }
  return next;
}

/** 判断前台是否变化（用于避免无意义的 state 刷新与推荐重抽） */
export function foregroundSnapshotKey(snap: WindowsSnapshot | undefined): string {
  if (!snap) return "";
  return [
    snap.foregroundProcess ?? "",
    snap.foregroundWindowTitle ?? "",
    snap.foregroundExePath ?? ""
  ].join("\0");
}

/** 前台未变时保留原 at；低优先级（终端/噪声/DongBean 自身）不覆盖高优先级桌面前台 */
export function mergeWindowsSnapshotUpdate(
  prev: WindowsSnapshot | undefined,
  next: WindowsSnapshot
): WindowsSnapshot {
  const prevUsable = prev && isUsableAssistForegroundSnapshot(prev) ? prev : undefined;
  const nextUsable = isUsableAssistForegroundSnapshot(next);
  const shouldCarry =
    prevUsable &&
    (!nextUsable || assistForegroundPriority(next) < assistForegroundPriority(prevUsable));

  if (shouldCarry && prevUsable) {
    const merged: WindowsSnapshot = {
      ...next,
      ...pickForegroundFields(prevUsable),
      at: next.at
    };
    if (prev && foregroundSnapshotKey(prev) === foregroundSnapshotKey(merged)) {
      return { ...merged, at: prev.at };
    }
    return merged;
  }

  if (prev && foregroundSnapshotKey(prev) === foregroundSnapshotKey(next)) {
    return coalesceRicherForegroundSnap(prev, { ...next, at: prev.at });
  }
  return coalesceRicherForegroundSnap(prev, next);
}
