import {useEffect, useState} from "react";
import {deskAllowed, forgetDesk, lastDesk} from "../../lib/deskContinuity";
import type {DeskMode} from "../../lib/serviceDesk";

// A user-chosen checkpoint is independent of recommendations and quiet hours.
// Private sessions must not open the database even to discover its desk type.
export function useSavedDesk(active: boolean) {
  const [saved, setSaved] = useState<DeskMode>();
  useEffect(() => {
    if (!active) return;
    let revision = 0;
    async function refresh() {
      const current = ++revision;
      const mode = deskAllowed() ? await lastDesk() : undefined;
      if (revision === current) setSaved(mode);
    }
    void refresh();
    const events = ["dongbean:checkpoint", "storage", "focus"];
    for (const event of events) window.addEventListener(event, refresh);
    return () => {
      revision++;
      for (const event of events) window.removeEventListener(event, refresh);
    };
  }, [active]);

  async function clearDesk() {
    await forgetDesk();
    setSaved(undefined);
  }
  return {checkpoint: deskAllowed() ? saved : undefined, clearDesk};
}
