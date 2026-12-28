import { cleaningSteps, type CleanStep } from "../../serviceDesk";
import type { ServiceKind } from "../../serviceIntent";
import type { Kind as Cell } from "../../living";
import type { Memory } from "../access";
import type { Defaults } from "../../serviceDetails";
import type { Action, Kind } from "../ongoing/offers";
import type { Profile } from "../ongoing/policy";
import type { Runnable } from "../protocol";
import type { Signal, Signals } from "../resourcePlan";

// Host replies serve several independently authorized purposes. Read known
// own data properties only, and freeze fresh output, never the host's object.
function record(raw: unknown): raw is object {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const proto = Object.getPrototypeOf(raw);
  return proto === Object.prototype || proto === null;
}
function get(raw: object, name: string | number): unknown {
  const field = Object.getOwnPropertyDescriptor(raw, name);
  return field?.enumerable && Object.hasOwn(field, "value") ? field.value : undefined;
}
function frozen<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (child && typeof child === "object" && !Object.isFrozen(child)) frozen(child);
  }
  return Object.freeze(value);
}
function count(n: unknown, max: number): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= max;
}
function choice<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : undefined;
}
const methods: Record<ServiceKind, readonly string[]> = {
  compare: ["changes", "all"], study: ["recall", "excerpt"],
  create: ["list", "stats", "csv", "budget", "unit"], focus: [], media: []
};
const services = Object.keys(methods) as ServiceKind[];
type Row = Memory["items"][number];
type Purpose = "permission" | "open" | "record" | "detail" | "home" | "resources" | Runnable;
export const noMemory: Memory = frozen({enabled:false, items:[]});

function rules(raw: unknown): CleanStep[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > cleaningSteps.length) return;
  const chosen = new Set<CleanStep>();
  for (let i=0; i<raw.length; i++) {
    const step = choice(get(raw, i), cleaningSteps);
    if (!step || chosen.has(step)) return;
    chosen.add(step);
  }
  return cleaningSteps.filter(step => chosen.has(step));
}

// Do not fabricate missing defaults. Origin tracking distinguishes a field
// explicitly saved by the user from an identical application default.
function details(service: ServiceKind, raw: unknown): Defaults | undefined {
  if (!record(raw)) return;
  const out: Defaults = {};
  if (service === "study") {
    const width = choice(get(raw,"width"), ["standard","narrow","wide"]);
    const hints = choice(get(raw,"hints"), ["shown","hidden"]);
    if (width) out.width = width;
    if (hints) out.hints = hints;
  } else if (service === "compare") {
    const order = choice(get(raw,"order"), ["original","difference","name"]);
    const view = choice(get(raw,"view"), ["all","changes"]);
    if (order) out.order = order;
    if (view) out.view = view;
  } else if (service === "create") {
    const selected = rules(get(raw,"rules"));
    if (selected) out.rules = selected;
  }
  if (Object.keys(out).length) return out;
}

type Taste = Partial<Record<"role" | "intent" | "time", string>>;
const choices = {
  role:["student","creator","professional","explorer","office_worker","freelancer","retired","custom"],
  intent:["relax","learn","work","create","discover","news"],
  time:["morning","noon","evening","weekend","anytime"]
};
export function tasteChoices(raw: unknown): Taste {
  const out: Taste = {};
  if (record(raw)) for (const name of ["role","intent","time"] as const) {
    const value = choice(get(raw,name),choices[name]);
    if (value) out[name] = value;
  }
  return frozen(out);
}

function project(raw: unknown, purpose: Purpose | "preferences"): Memory {
  if (!record(raw) || get(raw,"enabled") !== true) return noMemory;
  const source = get(raw,"items");
  if (!Array.isArray(source) || source.length > services.length) return noMemory;
  const out: Memory = {enabled:true,items:[]};
  const acknowledgement = purpose === "record" || purpose === "open" || purpose === "detail";
  const permissionOnly = acknowledgement || purpose === "permission";
  const general = purpose === "home" || purpose === "resources" || purpose === "preferences";
  const execution = purpose === "study" || purpose === "compare" || purpose === "create";
  const useDetails = (execution || purpose === "home" || purpose === "open" || purpose === "detail") &&
    get(raw,"detailMemory") === true;
  if (acknowledgement) out.changed = (purpose !== "detail" || useDetails) && get(raw,"changed") === true;
  if (useDetails && purpose !== "home") out.detailMemory = true;
  if (general) {
    const resume = choice(get(raw,"resume"), services);
    const preferred = choice(get(raw,"preferredService"), services);
    if (resume) out.resume = resume;
    if (preferred) out.preferredService = preferred;
  }
  const seen = new Set<ServiceKind>();
  for (let i=0; i<source.length; i++) {
    const item = get(source,i);
    if (!record(item)) return noMemory;
    const service = choice(get(item,"service"), services);
    if (!service || seen.has(service)) return noMemory;
    seen.add(service);
    if (permissionOnly || !general && purpose !== service) continue;
    const positive = get(item,"positive"), negative = get(item,"negative"), confidence = get(item,"confidence");
    if (!count(positive,365) || !count(negative,365) || typeof confidence !== "number" ||
        !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return noMemory;
    const row: Row = {service,positive,negative,confidence};
    if (purpose === "preferences") row.kept = get(item,"kept") === true;
    const includeTools = purpose !== "resources" && purpose !== "preferences";
    if (useDetails && (purpose !== "home" || service === "create")) {
      const defaults = details(service,get(item,"defaults"));
      if (defaults) row.defaults = defaults;
    }
    if (!negative) {
      const method = choice(get(item,"method"), methods[service]);
      if (method && (!row.defaults?.view || row.defaults.view === method)) row.method = method;
      if (includeTools && service === "study" && get(item,"mastered") === true) row.mastered = true;
    }
    if (includeTools && service === "create") {
      const mask = get(item,"recipeV1"), origin = choice(get(item,"ruleSource"), ["kept","learned"]);
      // An explicit saved recipe remains manually available after a decline.
      // A pinned service by itself grants no such exception to an inferred rule.
      if (count(mask,31) && mask && (!negative || origin === "kept")) {
        row.recipeV1 = mask;
        if (origin) row.ruleSource = origin;
      }
    }
    out.items.push(row);
  }
  return frozen(out);
}
export function serviceMemory(raw: unknown, purpose: Purpose): Memory {
  return project(raw,purpose);
}
export function homeMemory(raw: unknown) {
  const memory = project(raw,"preferences");
  const taste = tasteChoices(memory.enabled && record(raw) ? get(raw,"taste") : undefined);
  return frozen({...memory,taste,items:memory.items.map(row => ({...row,kept:row.kept === true}))});
}

const actions: Record<Kind, Action[]> = {
  study:["practice","excerpt","resources"], compare:["review","changes","resources"],
  create:["list","save","resources"], media:["first","subtitle","clip","resources"]
};
export function assistanceMemory(raw: unknown, kind: Kind) {
  if (!record(raw) || !Object.hasOwn(actions,kind)) return;
  const source = get(raw,"assistance");
  if (!record(source)) return;
  const level = get(source,"level"), paused = get(source,"paused"), persistent = get(source,"persistent");
  const table = get(source,"actions");
  if (!count(level,5) || typeof paused !== "boolean" || typeof persistent !== "boolean" ||
      persistent !== get(raw,"enabled") || !record(table)) return;
  // The host can authorize one-session help with no persistence or history.
  const profile: Profile = {level,paused,persistent,actions:{}};
  if (persistent) for (const code of actions[kind]) {
    const entry = get(table,code);
    if (!record(entry)) continue;
    const accepted = get(entry,"accepted"), dismissed = get(entry,"dismissed");
    if (count(accepted,30) && count(dismissed,30)) profile.actions[code] = {accepted,dismissed};
  }
  return frozen({profile,changed:persistent && get(raw,"changed") === true});
}

const cells: readonly Cell[] = ["library","dev","terminal","forge","data","record","records","talk","player",
  "game","board","pad","life","todo","web","launch"];
const sources = ["public","network","index","app"];
const roles = ["practice","guide","media","example","tool","data","reference"];
function signal(raw: unknown, today: number): Signal | undefined {
  if (!record(raw)) return;
  const day = get(raw,"day"), uses = get(raw,"uses");
  if (day !== undefined && (!count(day,today+1) || !day)) return;
  const out: Signal = {};
  if (typeof day === "number" && today-day>45) return get(raw,"kept") === true ? {kept:true} : undefined;
  for (const key of ["kept","dismissed","useful"] as const) {
    const value = get(raw,key);
    if (value === undefined) continue;
    if (typeof value !== "boolean") return;
    out[key] = value;
  }
  if (uses !== undefined) {
    if (!count(uses,8)) return;
    out.uses = uses;
  }
  if (typeof day === "number") out.day = day;
  if (Object.keys(out).length) return out;
}
export function resourceSignals(table: object, cell?: Cell): Signals {
  const signals: Signals = {};
  // A receipt check needs the grant and revision only. Ranking can address
  // at most 28 public keys, independent of the size of a host's table.
  if (cell && cells.includes(cell)) {
    const today = Math.floor(Date.now()/86400000);
    for (const source of sources) for (const role of roles) {
      const bucket = [cell,source,role].join("/");
      const value = signal(get(table,bucket),today);
      if (value) signals[bucket] = value;
    }
  }
  return frozen(signals);
}
export function resourceMemory(raw: unknown, cell?: Cell) {
  if (!record(raw) || get(raw,"enabled") !== true) return;
  const version = get(raw,"version"), table = get(raw,"resources");
  if (!count(version,Number.MAX_SAFE_INTEGER) || !record(table)) return;
  return frozen({signals:resourceSignals(table,cell),version,changed:get(raw,"changed") === true});
}
