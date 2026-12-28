import { useLayoutEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import {
  type AssistSnapshotPatch,
  clearAssistSnapshotMemory,
  fetchAssistSnapshotCache,
  fetchWindowsSnapshot,
  isPlaymateDesktop,
  startForegroundCollect,
  subscribeAssistSnapshot
} from "./hostBridge";
import { isUiDragging } from "./useDragMotionPause";
import {
  externalSnapshotKey,
  pickAssistSnapshot,
  shouldRefreshExternalSnapshot,
  shouldReplaceAssistExternalSnapshot,
  isUsableAssistForegroundSnapshot
} from "./snapshotContext";
import { applyWindowsBlendToUsage } from "./windowsInference";
import {
  coalesceRicherForegroundSnap,
  foregroundSnapshotKey,
  mergeWindowsSnapshotUpdate
} from "./windowsSnapshotMerge";
import {
  profileAllowsExternalSnapshot,
  sanitizeLastExternalForPersistence,
  type UserState
} from "./store";

type SetUser = Dispatch<SetStateAction<UserState>>;

type Snapshot = NonNullable<UserState["windowsSnapshot"]>;

function selectExternal(previous: Snapshot | undefined, patch: AssistSnapshotPatch) {
  const raw = patch.windowsSnapshot;
  if (raw && shouldRefreshExternalSnapshot(raw)) {
    const enriched = coalesceRicherForegroundSnap(previous, raw);
    return shouldReplaceAssistExternalSnapshot(enriched, previous) ? enriched : previous;
  }
  const external = patch.lastExternalSnapshot;
  return external && isUsableAssistForegroundSnapshot(external) ? external : previous;
}

function mergePatch(prev: UserState, patch: AssistSnapshotPatch, external?: Snapshot): UserState {
  const merged = patch.windowsSnapshot
    ? mergeWindowsSnapshotUpdate(prev.windowsSnapshot, patch.windowsSnapshot)
    : pickAssistSnapshot(prev.windowsSnapshot, external) ?? prev.windowsSnapshot;
  const persisted = external ? sanitizeLastExternalForPersistence(external) : undefined;
  if (foregroundSnapshotKey(prev.windowsSnapshot) === foregroundSnapshotKey(merged) &&
      externalSnapshotKey(prev.lastExternalSnapshot) === externalSnapshotKey(persisted) &&
      prev.windowsSnapshot?.inferredScene === merged?.inferredScene) return prev;

  const effective = pickAssistSnapshot(merged, external) ??
    (isUsableAssistForegroundSnapshot(external) ? external : merged);
  const scene = effective?.inferredScene ?? "none";
  return {
    ...prev,
    windowsSnapshot: merged,
    lastExternalSnapshot: persisted,
    scene: prev.sceneFromOs && scene !== "none" ? scene : prev.scene,
    usageSignals: prev.windowsSignalsInBlend && effective
      ? applyWindowsBlendToUsage(prev.usageSignals, scene, 0.035)
      : prev.usageSignals
  };
}

type PollOptions = {
  enabled: boolean;
  profileEpoch: number;
  privacyRevision: number;
  /** 主页面仅接收已授权的前台广播，不主动拉取或刷新整个界面。 */
  pollPaused: boolean;
  lastExternalSnapRef: MutableRefObject<UserState["windowsSnapshot"]>;
  onRefAssistUpdate: () => void;
};

/** 采集、缓存和广播共用一次授权。在撤权提交时同步切断旧回调。 */
export function useWindowsSnapshotPoll(setUser: SetUser, options: PollOptions) {
  const { enabled, profileEpoch, privacyRevision, pollPaused, lastExternalSnapRef, onRefAssistUpdate } = options;

  useLayoutEffect(() => {
    if (!isPlaymateDesktop()) return;
    const stop = () => { void clearAssistSnapshotMemory().catch(() => {}); };
    if (!enabled) {
      lastExternalSnapRef.current = undefined;
      stop();
      return;
    }

    let active = true;
    let pending = false;
    let received = false;
    let unsubscribe: (() => void) | undefined;
    let timer: number | undefined;

    const apply = (patch: AssistSnapshotPatch) => {
      if (!active) return;
      const previous = lastExternalSnapRef.current;
      const external = selectExternal(previous, patch);
      lastExternalSnapRef.current = external;
      if (pollPaused) {
        if (externalSnapshotKey(previous) !== externalSnapshotKey(external)) onRefAssistUpdate();
        return;
      }
      setUser((prev) => {
        if (!active || prev.profileEpoch !== profileEpoch || (prev.privacyRevision ?? 0) !== privacyRevision ||
            !profileAllowsExternalSnapshot(prev)) return prev;
        return mergePatch(prev, patch, external);
      });
    };

    const poll = async () => {
      if (!active || pending || isUiDragging() || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const snap = await fetchWindowsSnapshot("fast");
        if (active && snap && !isUiDragging()) apply({ windowsSnapshot: snap });
      } catch {
        // 系统采集暂不可用，等待下一轮。
      } finally {
        pending = false;
      }
    };

    const start = async () => {
      if (!(await startForegroundCollect()) || !active) return;
      unsubscribe = subscribeAssistSnapshot((patch) => {
        received = true;
        apply(patch);
      });
      if (!pollPaused) {
        timer = window.setInterval(poll, 1000);
        document.addEventListener("visibilitychange", poll);
      }
      const cached = await fetchAssistSnapshotCache();
      if (!received && cached) apply(cached);
    };
    void start().catch(() => { /* 主进程不可用或用户拒绝 */ });

    return () => {
      active = false;
      unsubscribe?.();
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      lastExternalSnapRef.current = undefined;
      stop();
    };
  }, [enabled, profileEpoch, privacyRevision, pollPaused, setUser, lastExternalSnapRef, onRefAssistUpdate]);
}
