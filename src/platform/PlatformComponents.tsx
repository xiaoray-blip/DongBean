import {lazy, Suspense} from "react";
import type {ComponentInstance} from "./protocol";
import type {PlatformActionCallbacks} from "./canvas/contracts";
import Start from "./canvas/Start";

export type {PlatformActionCallbacks} from "./canvas/contracts";

const SavedReference = lazy(() => import("./canvas/SavedReference"));
const PaperReader = lazy(() => import("./canvas/PaperReader"));
const CodeWorkbench = lazy(() => import("./canvas/CodeWorkbench"));
const Waveform = lazy(() => import("./canvas/Waveform"));
const DataTable = lazy(() => import("./canvas/DataTable"));
const CreativeCanvas = lazy(() => import("./canvas/CreativeCanvas"));
const ExperimentLog = lazy(() => import("./canvas/ExperimentLog"));
const GameStage = lazy(() => import("./canvas/GameStage"));
const NativeCollaborator = lazy(() => import("./canvas/NativeCollaborator"));
const Applet = lazy(() => import("./canvas/Applet"));

// Keep panel boundaries local so opening a new tool cannot suspend sibling
// panels, their guest webviews, or the demonstration and undo controls.
export function renderRegisteredComponent(instance:ComponentInstance, cb:PlatformActionCallbacks) {
  const panel = () => {
    switch (instance.kind) {
      case "omni-start": return <Start cb={cb}/>;
      case "web-isolated": return <SavedReference instance={instance}/>;
      case "paper-reader": return <PaperReader instance={instance} cb={cb}/>;
      case "code-workbench": return <CodeWorkbench instance={instance} cb={cb}/>;
      case "waveform-chart": return <Waveform instance={instance} cb={cb}/>;
      case "data-table": return <DataTable instance={instance} cb={cb}/>;
      case "creative-canvas": return <CreativeCanvas instance={instance}/>;
      case "experiment-log": return <ExperimentLog instance={instance} cb={cb}/>;
      case "media-game": return <GameStage cb={cb}/>;
      case "native-bridge": return <NativeCollaborator/>;
      case "dynamic-applet": return <Applet key={instance.id} instance={instance} cb={cb}/>;
    }
  };
  return <Suspense fallback={<div role="status">正在打开{instance.title}…</div>}>
    {panel()}
  </Suspense>;
}
