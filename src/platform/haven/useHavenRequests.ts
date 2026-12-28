import {useEffect, useRef} from "react";
import {feedbackHost} from "../../lib/unifiedFeedback";
import type {WorldTask} from "../../lib/worldNeeds";
import type {Request} from "../WorldRequest";
import {isAllocation} from "../adaptive/evidence";
import {validPreset} from "../world/intent";
import {stations} from "../HavenWorld";

type Actions = {
  enter: (kind: WorldTask, details?: Omit<Request, "kind">) => void;
  schedule: (text: string) => void;
  forge: (text: string) => void;
  take: (files: File[]) => void;
};
function isTask(value: unknown): value is WorldTask {
  return typeof value === "string" && Object.hasOwn(stations, value);
}
function fileList(value: unknown): value is File[] {
  return Array.isArray(value) && value.every(f => f instanceof File);
}

// The island alone accepts these requests. An open service, a confirmation
// or a hidden island must never have its work replaced by another surface.
export function useHavenRequests(active: boolean, actions: Actions) {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    if (!active) return;
    function serve(event: Event) {
      const detail = (event as CustomEvent<Request | WorldTask>).detail;
      if (isTask(detail)) return latest.current.enter(detail);
      if (!detail || !isTask(detail.kind)) return;
      const {files, goal, lesson, minutes, resourceTopic,scene} = detail;
      if(scene!==undefined&&(!validPreset(scene)||detail.kind!=="board"))return;
      if (files && !fileList(files) || resourceTopic !== undefined && typeof resourceTopic !== "string" || goal !== undefined && typeof goal !== "string") return;
      const allocation=isAllocation(detail.allocation)?detail.allocation:undefined;
      latest.current.enter(detail.kind, {files, goal, lesson, minutes, resourceTopic,scene,allocation});
    }
    function schedule(event: Event) {
      if (!feedbackHost()) return;
      const goal = (event as CustomEvent<unknown>).detail;
      latest.current.schedule(typeof goal === "string" ? goal.slice(0, 650) : "");
    }
    function forge(event: Event) {
      const text = (event as CustomEvent<unknown>).detail;
      if (feedbackHost() && typeof text === "string" && text.trim() && text.length <= 800) latest.current.forge(text);
    }
    function receive(event: Event) {
      const files = (event as CustomEvent<unknown>).detail;
      if (fileList(files)) latest.current.take(files);
    }
    window.addEventListener("dongbean:serve", serve);
    window.addEventListener("dongbean:schedule", schedule);
    window.addEventListener("dongbean:forge", forge);
    window.addEventListener("dongbean:files", receive);
    return () => {
      window.removeEventListener("dongbean:serve", serve);
      window.removeEventListener("dongbean:schedule", schedule);
      window.removeEventListener("dongbean:forge", forge);
      window.removeEventListener("dongbean:files", receive);
    };
  }, [active]);
}
