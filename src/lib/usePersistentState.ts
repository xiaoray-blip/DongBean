import { useEffect, useRef, useState } from "react";

import { receiveProfileChange } from "./profileAccess";
import { suspendPersonalSession } from "./personalSession";
import { initAppLocale, setAppLocale } from "./appLocale";
import {
  loadState,
  mergeStateFromStorageEvent,
  PLAYMATE_USER_STORAGE_KEY,
  resetUserProfile,
  saveState,
  type UserState
} from "./store";

const SAVE_DEBOUNCE_MS = 220;

export function usePersistentState() {
  const [user, setUser] = useState<UserState>(() => {
    const u = loadState();
    if (u.privacyMode) suspendPersonalSession();
    initAppLocale(u.uiLocale, u.uiLocaleLocked);
    return u;
  });

  const latest = useRef(user);
  latest.current = user;
  useEffect(() => {
    // Explicit settings save synchronously. Only coalesce active context updates.
    if (!user.windowsSnapshot || user.privacyMode) return;
    const timer = window.setTimeout(() => {
      try { saveState(user); } catch { /* Storage is unavailable in this window. */ }
    }, SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [user]);

  useEffect(() => {
    const onReset = (event: Event) => {
      const next = (event as CustomEvent<UserState>).detail;
      if (next?.version !== 5 || next.profileEpoch <= latest.current.profileEpoch) return;
      suspendPersonalSession();
      latest.current = next;
      setUser(next);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PLAYMATE_USER_STORAGE_KEY || !event.newValue) return;
      const raw = event.newValue;
      const previous = latest.current;
      const incoming = receiveProfileChange(previous, raw);
      if (previous === incoming) return;
      if (incoming.profileEpoch !== previous.profileEpoch || (incoming.privacyMode && !previous.privacyMode)) {
        suspendPersonalSession();
      }
      if (incoming.uiLocale !== previous.uiLocale) {
        setAppLocale(incoming.uiLocale, { resetPool: true, persistedFromUser: true });
      }
      latest.current = incoming;
      setUser(prev => prev === previous ? incoming : mergeStateFromStorageEvent(prev, raw));
    };

    window.addEventListener("playmate:profile-reset", onReset);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("playmate:profile-reset", onReset);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return [user, setUser, resetUserProfile] as const;

}
