import {lazy, Suspense, useCallback, useEffect, useReducer, useRef, useState} from "react";
import {useProfileAccess} from "../lib/useProfileAccess";
import {PrivacySettings} from "./PrivacySettings";
import {InsideLinks} from "../space/InsideLinks";
import {shouldMeet} from "./Awakening";
import {GeneratedHost} from "./generated/GeneratedHost";
import {BeanHelp} from "./BeanHelp";
import {emergencyStopPlatform} from "./engineGateway";
import {WorldStudio} from "./world/WorldStudio";
import {Haven} from "./Haven";
import {initialScene, nextScene, type Route} from "./navigation";
import {loadAppearance} from "./personalSpace";
import {Portal} from "./Portal";
import {usePlatformSession, type CanvasControls} from "./usePlatformSession";
import "./platform.css";
import "./focusPolish.css";
import "./meadow.css";

const CanvasWorkspace = lazy(() => import("./canvas/CanvasWorkspace"));

export function PlatformRoot() {
  const {privacyMode,profileEpoch} = useProfileAccess();
  useEffect(() => { void window.playmateDesktop?.setLearningPrivacy?.(privacyMode); }, [privacyMode]);
  // Gate the whole personal shell, including its initializers and IPC probes.
  if (privacyMode) return <PrivateStart/>;
  return <PersonalPlatform key={profileEpoch}/>;
}

function PrivateStart() {
  const [opened, open] = useState(false);
  return <main className="db-load" data-private-start="">
    <h1>私密模式</h1>
    <p>个人工作区、任务记录和资源发现已暂停。</p>
    <button data-open-workspace-settings="" onClick={() => open(true)}>隐私设置</button>
    {opened && <PrivacySettings close={() => open(false)}/>}
  </main>;
}

function PersonalPlatform() {
  const [scene, dispatch] = useReducer(nextScene, initialScene);
  const [meeting, meet] = useState(shouldMeet);
  const [tucked, tuck] = useState(false);
  const canvas = useRef<CanvasControls>(null);
  const session = usePlatformSession(scene, canvas);
  const {link, retry, identity, alias, hidden, remoteQuiet, setAppearance} = session;
  const {base, overlay} = scene;
  const island = base === "island";
  const navigate = useCallback((route:Route) => dispatch({type:"open", route}), []);
  const close = useCallback(() => {
    setAppearance(loadAppearance());
    dispatch({type:"close"});
  }, [setAppearance]);

  useEffect(() => {
    function keyDown(event:KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (event.key === "Escape" && overlay?.to === "all" && !document.querySelector("dialog[open]")) close();
      if (event.ctrlKey && event.shiftKey && event.code === "KeyX") {
        event.preventDefault();
        if (canvas.current) canvas.current.stop();
        else void emergencyStopPlatform();
      }
    }
    window.addEventListener("keydown", keyDown);
    return () => window.removeEventListener("keydown", keyDown);
  }, [overlay, close]);

  return <WorldStudio quiet={remoteQuiet}>
    <GeneratedHost enabled={!(island&&meeting&&!overlay)} quiet={remoteQuiet}>
    {!(island && meeting && !overlay) && <>
      <InsideLinks/>
      <BeanHelp identity={identity} alias={alias} route={overlay?.to ?? (island ? "welcome" : "platform")}
        concealed={hidden} tucked={tucked} tuck={tuck}/>
    </>}
    {overlay && <Portal route={overlay} onClose={close} navigate={navigate} state={link} retry={retry}/>}
    {island && <Haven meeting={meeting} meet={meet} alias={alias} quiet={remoteQuiet}
      identity={hidden || tucked ? {...identity,frame:"hidden"} : identity}
      obscured={!!overlay} navigate={navigate} canvas={() => dispatch({type:"canvas"})}/>}
    {scene.visitedCanvas && <Suspense fallback={!island && <div className="db-load" role="status">
      正在打开画布…<button onClick={() => navigate({to:"welcome"})}>返回小岛</button>
    </div>}>
      <CanvasWorkspace ref={canvas} active={!island} toolOpen={island || !!overlay}
        session={session} openRoute={navigate}/>
    </Suspense>}
    </GeneratedHost>
  </WorldStudio>;
}
