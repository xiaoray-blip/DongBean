/** Only remove entries belonging to these two editors. */
export function clearSessionDrafts(keepEpoch?: number) {
  try {
    const keep = keepEpoch === undefined ? "" : "db-draft-v2:" + keepEpoch + ":";
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (!key || (keep && key.startsWith(keep))) continue;
      if (/^db-(?:pocket-v1|station-v1|draft-v2):/.test(key)) sessionStorage.removeItem(key);
    }
  } catch {
    // The epoch check also protects editors in windows with blocked storage.
  }
}
