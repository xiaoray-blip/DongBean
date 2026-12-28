import { setRealtimeCrawlerClientEnabled } from "./crawlClientPolicy";
import { canDiscover, consentRevision } from "./networkConsent";
import { stopRenderQuality } from "./renderQuality";
import {
  loadState, mergeStateFromStorageEvent, PROFILE_ACCESS_EVENT, PLAYMATE_USER_STORAGE_KEY, type UserState
} from "./store";

export function profileAccess(state: UserState = loadState()) {
  const { privacyMode, profileEpoch, realtimeCrawlerPrefs, webProxyPrefs } = state;
  return {
    profileEpoch,
    privacyMode,
    privacyRevision: state.privacyRevision ?? 0,
    online: canDiscover(realtimeCrawlerPrefs, webProxyPrefs, privacyMode),
    crawlerRevision: consentRevision(realtimeCrawlerPrefs),
    proxyRevision: consentRevision(webProxyPrefs),
    webProxyPrefs
  };
}

export type ProfileAccess = ReturnType<typeof profileAccess>;

export function stopNetworkSession() {
  setRealtimeCrawlerClientEnabled(false);
  stopRenderQuality();
}

function networkChanged(previous: UserState, next: UserState): boolean {
  return previous.profileEpoch !== next.profileEpoch || previous.privacyMode !== next.privacyMode ||
    previous.realtimeCrawlerPrefs !== next.realtimeCrawlerPrefs || previous.webProxyPrefs !== next.webProxyPrefs;
}

// Called in the storage listener before enqueueing a React update. A pending
// bridge response and any active networking must expire in this same turn.
export function receiveProfileChange(previous: UserState, raw: string): UserState {
  const next = mergeStateFromStorageEvent(previous, raw);
  if (networkChanged(previous, next)) stopNetworkSession();
  return next;
}

export function subscribeProfileAccess(current: ProfileAccess, update: (next: ProfileAccess) => void) {
  const refresh = () => {
    const next = profileAccess();
    const changed = current.profileEpoch !== next.profileEpoch || current.privacyMode !== next.privacyMode ||
      current.crawlerRevision !== next.crawlerRevision || current.proxyRevision !== next.proxyRevision ||
      current.online !== next.online || current.webProxyPrefs.enabled !== next.webProxyPrefs.enabled;
    if (!changed && current.privacyRevision === next.privacyRevision) return;
    if (changed && !next.online) stopNetworkSession();
    current = next;
    update(next);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === PLAYMATE_USER_STORAGE_KEY || event.key === null) refresh();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(PROFILE_ACCESS_EVENT, refresh);
  window.addEventListener("playmate:profile-reset", refresh);
  refresh();
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(PROFILE_ACCESS_EVENT, refresh);
    window.removeEventListener("playmate:profile-reset", refresh);
  };
}
