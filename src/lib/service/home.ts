import { waitUntil } from "./cycle/limits";
import { worldNeeds, type WorldTask } from "../worldNeeds";
import { noMemory, savedTool, type ServiceAccess } from "./access";
import { choices, type Payload } from "./protocol";
import {forecastScope,type ForecastScope} from "./flowForecast";

function firstInvitation(scene: unknown): WorldTask {
  switch (scene) {
    case "studio": return "create";
    case "moon": return "focus";
    case "city": return "media";
    default: return "study";
  }
}

export async function homeOffer(req: Payload, access: ServiceAccess, dismissed: ReadonlySet<WorldTask>,
  window={signal:new AbortController().signal,until:performance.now()+120},
  prepare?:(priority:WorldTask,scope?:ForecastScope)=>void) {
  const selected = choices(req.selected);
  const manual = choices(req.manual);
  // These reads share a single deadline. If the scene cannot be established,
  // showing an invitation would treat missing context as a new user.
  const snapshot = await waitUntil(window.signal,window.until,s=>access.snapshot(s))
    .catch((): import("../worldNeeds").WorldSnapshot => ({quiet:true}));
  access.guard();
  const learned = snapshot.quiet ? noMemory : await access.suggestions(window);
  access.guard();
  const quiet = access.restricted() || snapshot.quiet || performance.now()>window.until;
  const memory = quiet ? noMemory : learned;
  const view = worldNeeds({ snapshot, memory, manual, selected, quiet });

  const muted = new Set(dismissed);
  for (const row of memory.items) if (row.negative) muted.add(row.service);
  const priority = view.priority && !muted.has(view.priority) ? view.priority : undefined;
  const tools = view.tools.filter(kind => !muted.has(kind) || manual?.includes(kind) || selected?.includes(kind));
  const invite = !priority && !quiet && !manual && !tools.length && !muted.size;
  if(!quiet&&priority)prepare?.(priority,manual===undefined&&!selected?.length?
    forecastScope(snapshot,memory,dismissed):undefined);
  return {
    ok: true, tools, board: view.board, priority,
    reason: priority ? view.reason : undefined,
    invitation: invite ? firstInvitation(req.scene) : undefined,
    method: memory.items.find(row => row.service === priority)?.method,
    ...savedTool(memory),
    mastered: memory.items.some(row => row.service === "study" && row.mastered && !row.negative),
    enabled: memory.enabled,
    scope: quiet ? "quiet" : memory.enabled ? "local" : "session"
  };
}
