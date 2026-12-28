import {waitUntil} from "./cycle/limits";
import {feedbackGuard} from "./cycle/acknowledgement";
import {noMemory, serviceMemory} from "./cycle/memory";
import { demoTables, studyExample } from "../serviceDesk";
import type { ServiceKind } from "../serviceIntent";
import { readWorldNeeds, type WorldSnapshot } from "../worldNeeds";
import { decodeRecipe } from "./listTool";
import type { Command, Payload, Runnable } from "./protocol";
import type { ResourceHost, Signals } from "./resourcePlan";

export type Memory = {
  enabled: boolean;
  detailMemory?: boolean;
  assistance?: import("./ongoing/policy").Profile;
  platform?: import("./platform/improve").Signal;
  resume?: ServiceKind;
  preferredService?: ServiceKind;
  items: {
    service: ServiceKind;
    defaults?: import("../serviceDetails").Defaults;
    positive: number;
    negative: number;
    confidence: number;
    kept?: boolean;
    method?: string;
    recipeV1?: number;
    mastered?: boolean;
    ruleSource?: "kept" | "learned";
  }[];
  changed?: boolean;
  resources?: Signals;
  version?: number;
};

export type Host = {
  base?:import("./cycle/basePreparation").BaseHost;
  progress?:(message:import("./platform/contract").Progress)=>boolean|void;
  confirmSyntheticTraining?:(signal:AbortSignal)=>Promise<boolean>;
  confirmTrainingReview?:(signal:AbortSignal)=>Promise<import("./cycle/research/trainingReview").ReadReview|undefined>;
  rateDecision?:(kind:import("./adaptive/effects").DecisionKind,signal:AbortSignal,compareBoard?:boolean)=>
    Promise<import("./adaptive/effects").Answer|undefined>;
  assess?: import("./adaptive/assessment").Assess;
  platform?: import("./platform/registry").PlatformHost;
  resources?: ResourceHost;
  blocked: () => boolean;
  foreground?: () => boolean;
  afterDownload?: () => (tool:boolean) => boolean;
  guard: () => void;
  read: (op: string) => Promise<unknown>;
  // Trusted host callback. Recheck after any queue wait, just before commit.
  feedback: (req: Payload, beforeWrite?:()=>void) => Promise<Memory>;
  id: () => string;
  sensitive: (s: string) => boolean;
};

// No caller-supplied document, answer or output may enter a journal event.
export type Evidence = {
  event: "open" | "success" | "solved" | "reuse" | "export" | "failed" | "keep" |
    "unkeep" | "forget" | "undo" | "resetHints" | "resetMethod";
  service: Runnable;
  snapshot?: Record<string,string>;
  detail?: import("./detail").Baseline;
  // Manual forget/reset commands carry no receipt. Every run event has one.
  session?: string;
  method?: "list" | "changes" | "all" | "recall" | "excerpt";
  recipeV1?: number;
};

const normalized = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
const examples = new Set([studyExample, ...demoTables].map(normalized));

export function skipMaterial(value: unknown, sensitive: Host["sensitive"]) {
  if (typeof value !== "string" || value.length > 65536 || examples.has(normalized(value))) return true;
  // Overlapping bounded windows cover boundary-spanning tokens without
  // splitting a surrogate pair or scanning a long run of letters at once.
  const lowSurrogate = /[\uDC00-\uDFFF]/;
  for (let i = 0; i < value.length; i += 256) {
    const start = i && lowSurrogate.test(value[i]) ? i - 1 : i;
    const end = i + 320;
    if (sensitive(value.slice(start, lowSurrogate.test(value[end]) ? end + 1 : end))) return true;
  }
  return false;
}

function isolated(req: Command, host: Host) {
  if (host.blocked() || req.private || req.quiet || req.demo || req.restored) return true;
  if (req.action !== "execute") return false;
  const materials = req.kind === "compare" ? [req.left, req.right] : [req.text];
  return materials.some(value => skipMaterial(value, text => host.sensitive(text)));
}

export { noMemory };

// Home and execution share one selection rule. Explicit choices remain
// available manually after a negative vote suppresses automatic suggestions.
export function savedTool(memory: Memory) {
  const item = memory.items.find(row =>
    row.service === "create" && (!row.negative || row.ruleSource === "kept"));
  const rules = item?.defaults?.rules??decodeRecipe(item?.recipeV1);
  return { rules, ruleSource: rules ? item?.ruleSource??"learned" : undefined };
}

function journalEvent({ event, service, session, method, recipeV1, detail, snapshot }: Evidence) {
  return {
    action: "experience", agent: true, event, service,
    ...(snapshot?{snapshot}:{}),
    ...(detail?{detail}:{}),
    ...(session === undefined ? {} : { session }),
    ...(method === undefined ? {} : { method }),
    ...(recipeV1 === undefined ? {} : { recipeV1 })
  };
}

// The capability is bound to one request. Hosts and credentials are never
// installed in shared state. A stop or window change must escape even when
// an optional journal call fails or an underlying snapshot read is cancelled.
export function serviceAccess(req: Command, host: Host, guard: () => void, blockedAtEntry=false) {
  // A later change to a less restrictive setting applies to a new request.
  // Once this turn has seen a denial it cannot regain a capability mid-flight.
  let localOnly = blockedAtEntry || isolated(req, host);
  const restricted = () => (localOnly ||= host.blocked());

  type Wait={signal:AbortSignal;until:number;current?:()=>boolean};
  async function feedback(event?: Evidence,wait?:Wait): Promise<Memory> {
    guard();
    if (restricted()) return noMemory;
    let memory: Memory;
    try {
      const call=async (signal?:AbortSignal)=>{
        const current=()=>{
          guard();
          if(restricted()||wait?.current?.()===false)throw Error("本次反馈已失效。");
        };
        const raw=await host.feedback(event ? journalEvent(event) : { action: "suggestions" },
          signal&&wait?feedbackGuard(signal,wait.until,current):current);
        if(signal?.aborted || restricted())return noMemory;
        const purpose=event ? (event.event==="open" ? "open" : "record") :
          req.action==="execute" ? req.kind : req.action==="home" || req.action==="resources" ? req.action : "permission";
        return serviceMemory(raw,purpose);
      };
      memory = wait?await waitUntil(wait.signal,wait.until,call):await call();
    } catch {
      guard();
      restricted();
      return noMemory;
    }
    guard();
    return restricted() ? noMemory : memory;
  }

  async function snapshot(signal?:AbortSignal): Promise<WorldSnapshot> {
    guard();
    if (restricted()) return {};
    const view = await readWorldNeeds(async op => {
      guard();
      signal?.throwIfAborted();
      if (restricted()) return null;
      const response = await host.read(op);
      signal?.throwIfAborted();
      guard();
      return response;
    },req.action==="resources");
    guard();
    return restricted() ? {} : view;
  }

  return {
    guard, restricted, snapshot,
    id: () => host.id(),
    suggestions: (wait?:Wait) => feedback(undefined,wait),
    record: (event: Evidence,wait?:Wait) => feedback(event,wait)
  };
}

export type ServiceAccess = ReturnType<typeof serviceAccess>;
