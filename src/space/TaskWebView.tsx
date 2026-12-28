import { forwardRef, useState } from "react";
import { useProfileAccess } from "../lib/useProfileAccess";

// Each mounted guest gets a fresh, in-memory Electron session. Navigation
// within that guest keeps sign-in state. Closing it retires the partition.
export const TaskWebView = forwardRef<HTMLElement, { src:string; visible:boolean }>(
  function TaskWebView({ src, visible }, ref) {
    const profile = useProfileAccess();
    const [owner] = useState(() => ({
      partition: "dongbean-apps-" + crypto.randomUUID(),
      epoch: profile.profileEpoch,
      privateMode: profile.privacyMode
    }));
    if (owner.epoch !== profile.profileEpoch || owner.privateMode !== profile.privacyMode) return null;
    return <webview ref={ref} partition={owner.partition} src={src}
      style={{ visibility: visible ? "visible" : "hidden" }} />;
  }
);
