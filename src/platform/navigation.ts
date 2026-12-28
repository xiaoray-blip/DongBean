import type {DeskEntry} from "../space/Desk36";

export type WorkMode="lab"|"projects"|"archives"|"tools"|"models";
export type Destination=DeskEntry | "welcome" | "all" | "journey" | "needs" | "cycle" | "sync" | "programs" | "desktop" | "practice" | WorkMode;
export type Route = {to:Destination; text?:string;board?:string;guided?:boolean};
export type LinkState = "checking" | "ready" | "offline" | "limited";

// One base and at most one overlay. Returning from a tool preserves the base's
// mounted session. Only an explicit trip to the canvas creates its controller.
export type Scene = {
  base: "island" | "canvas";
  visitedCanvas: boolean;
  overlay?: Route;
};
type Action = {type:"canvas"} | {type:"close"} | {type:"open"; route:Route};

export const initialScene: Scene = {base:"island", visitedCanvas:false};

export function nextScene(scene:Scene, action:Action): Scene {
  switch (action.type) {
    case "canvas": return {base:"canvas", visitedCanvas:true};
    case "open": return action.route.to === "welcome"
      ? {base:"island", visitedCanvas:scene.visitedCanvas}
      : {...scene, overlay:action.route};
    case "close": return {
      base:scene.overlay?.guided ? "island" : scene.base,
      visitedCanvas:scene.visitedCanvas
    };
  }
}
