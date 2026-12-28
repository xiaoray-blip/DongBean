import {useLayoutEffect, useRef, type MutableRefObject} from "react";
import {tr} from "../../en/tr";
import {fetchWindowsSnapshot} from "../../lib/hostBridge";
import {pickAssistSnapshot, shouldRefreshExternalSnapshot} from "../../lib/snapshotContext";
import {applyWindowsBlendToUsage} from "../../lib/windowsInference";
import {profileAllowsExternalSnapshot, type UserState} from "../../lib/store";
import type {BrowseSession} from "./useBrowseSession";

// Both the delay and the eventual bridge result expire with the initiating
// profile. A second request replaces the first, never queues another read.
export function useWindowPreview({
  user, setUser, isDesk, lastExternalSnapRef, showToast
}: BrowseSession & {lastExternalSnapRef:MutableRefObject<UserState["windowsSnapshot"]>}) {
  const allowed = isDesk && profileAllowsExternalSnapshot(user);
  const generation = useRef(0);
  const timer = useRef(0);
  useLayoutEffect(() => () => {
    generation.current++;
    window.clearTimeout(timer.current);
  }, [allowed, user.privacyMode, user.profileEpoch, user.privacyRevision]);

  async function collect(ticket:number) {
    if (!allowed || ticket !== generation.current) return;
    const snap = await fetchWindowsSnapshot("full").catch(() => undefined);
    if (ticket !== generation.current) return;
    if (!snap) {
      showToast(tr("未获取快照，请确认系统权限。", "Snapshot unavailable. Check system permissions."));
      return;
    }
    if (shouldRefreshExternalSnapshot(snap)) {
      lastExternalSnapRef.current = snap;
    }
    setUser((prev) => {
      if (ticket !== generation.current || !profileAllowsExternalSnapshot(prev) ||
          prev.profileEpoch !== user.profileEpoch || prev.privacyRevision !== user.privacyRevision) return prev;
      const eff =
        pickAssistSnapshot(snap, lastExternalSnapRef.current ?? prev.lastExternalSnapshot) ?? snap;
      let scene = prev.scene;
      if (prev.sceneFromOs && eff.inferredScene !== "none") scene = eff.inferredScene;
      let usageSignals = prev.usageSignals;
      if (prev.windowsSignalsInBlend) {
        usageSignals = applyWindowsBlendToUsage(prev.usageSignals, eff.inferredScene, 0.04);
      }
      const nu = {
        ...prev,
        windowsSnapshot: snap,
        lastExternalSnapshot: shouldRefreshExternalSnapshot(snap)
          ? snap
          : prev.lastExternalSnapshot,
        scene,
        usageSignals,
        version: 5 as const
      };
      return nu;
    });
    showToast(tr("系统快照已更新", "System snapshot updated"));
  }

  return function request() {
    if (!allowed || user.privacyMode) return;
    const ticket = ++generation.current;
    window.clearTimeout(timer.current);
    showToast(tr("请在 3 秒内切换到要查看的窗口", "Switch to the target window within three seconds"), 3200);
    timer.current = window.setTimeout(() => void collect(ticket), 3000);
  };
}
