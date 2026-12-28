import { clearSessionDrafts } from "./draftStorage";
import { loadState, PLAYMATE_USER_STORAGE_KEY } from "./store";

let watching = false;

// Keep watching after the editor unmounts. sessionStorage is private to a
// window, so a profile reset in another window cannot erase these keys itself.
function watchDraftResets() {
  if (watching || typeof window === "undefined") return;
  window.addEventListener("storage", event => {
    if (event.key === PLAYMATE_USER_STORAGE_KEY || event.key === null) {
      if (!event.newValue) clearSessionDrafts();
      else clearSessionDrafts(loadState().profileEpoch);
    }
  });
  watching = true;
}

export function openSessionDraft(type: "pocket" | "station", id: string) {
  watchDraftResets();
  const initial = loadState();
  const epoch = initial.profileEpoch;
  const revision = initial.privacyRevision ?? 0;
  const key = "db-draft-v2:" + epoch + ":" + type + ":" + id;
  const enabled = !!id && !initial.privacyMode;
  clearSessionDrafts(epoch);

  function current() {
    if (!enabled) return false;
    const next = loadState();
    return !next.privacyMode && next.profileEpoch === epoch && (next.privacyRevision ?? 0) === revision;
  }

  return {
    enabled,
    read(): string | null {
      try { return current() ? sessionStorage.getItem(key) : null; }
      catch { return null; }
    },
    write(value: string | null): boolean {
      if (!current()) return false;
      try {
        if (value === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, value);
        return true;
      } catch { return false; }
    }
  };
}
