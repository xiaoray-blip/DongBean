import type { UserState } from "./store";

export type SnapshotPermission = Pick<UserState, "privacyMode" | "sceneFromOs" | "windowsSignalsInBlend">;

/** 仅显式选择的系统情境功能可以使用快照。 */
export function profileAllowsExternalSnapshot(state: SnapshotPermission): boolean {
  return !state.privacyMode && (state.sceneFromOs === true || state.windowsSignalsInBlend === true);
}
