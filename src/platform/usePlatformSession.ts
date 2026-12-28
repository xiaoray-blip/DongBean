import {useEffect, useState, type RefObject} from "react";
import {readIdentity} from "../lib/identity";
import {invokeBackendEngine} from "./engineGateway";
import type {LinkState,Scene} from "./navigation";
import {loadAppearance} from "./personalSpace";

export interface CanvasControls {
  busy(): boolean;
  stop(): void;
}

export function usePlatformSession(scene:Scene, canvas:RefObject<CanvasControls | null>) {
  const base = scene.base;
  const overlay = scene.overlay?.to;
  const [remoteQuiet, setRemoteQuiet] = useState(false);
  const [link, setLink] = useState<LinkState>("checking");
  const [epoch, probe] = useState(0);
  const [appearance, setAppearance] = useState(loadAppearance);
  const [engineAlias, setEngineAlias] = useState("咚豆");
  const [engineIdentity, setEngineIdentity] = useState(() => readIdentity());

  // Probe the newly compiled runtime as well as the desktop bridge. A missing
  // IPC endpoint or an old engine must never be reported as connected.
  useEffect(()=>{
    if (overlay && overlay !== "all") return;
    let live=true;
    void (async()=>{
      const status=await invokeBackendEngine("status");
      if(!live)return;
      if(!status){setLink("offline");return}
      if(typeof status.alias==="string"&&status.alias)setEngineAlias(status.alias);
      if(status.identity)setEngineIdentity(readIdentity(status.identity));
      const session=await invokeBackendEngine("humanStatus");
      if(live){
        setRemoteQuiet(session?.quiet===true);
        setLink(session&&Array.isArray(session.methods)?"ready":"limited");
      }
    })();
    return ()=>{live=false};
  },[epoch,overlay,base]);
  useEffect(()=>{
    if (overlay || link !== "ready") return;
    let live=true;
    const id=window.setInterval(()=>{
      if(document.hidden || canvas.current?.busy())return;
      void invokeBackendEngine("humanStatus").then(h=>{if(live&&h)setRemoteQuiet(h.quiet===true)});
    },30000);
    return ()=>{live=false;clearInterval(id)};
  },[overlay,base,link,canvas]);

  function retry() {
    setLink("checking");
    probe(value => value + 1);
  }
  return {
    appearance, setAppearance, retry, link, remoteQuiet,
    alias: appearance.alias || engineAlias,
    identity: appearance.identity || engineIdentity,
    hidden: appearance.hidden ?? (engineIdentity.frame === "hidden")
  };
}

export type PlatformSession = ReturnType<typeof usePlatformSession>;
