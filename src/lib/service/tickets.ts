import type { WorldTask } from "../worldNeeds";
import type { Evidence, ServiceAccess } from "./access";
import type { VerifiedRun } from "./execution";
import { exportSnapshot } from "./detail";
import { encodeRecipe } from "./listTool";
import { check, type Command, type Runnable } from "./protocol";

type Outcome = Extract<Command, { action: "outcome" }>;
type FinalEvent = Exclude<Evidence["event"], "open">;
const events: readonly FinalEvent[] = [
  "success", "solved", "reuse", "export", "failed", "keep", "unkeep", "forget", "undo", "resetHints", "resetMethod"
];
const manual = new Set<unknown>(["forget", "dismiss", "resetHints", "resetMethod"]);
const terminal = new Set<FinalEvent>(["forget", "failed", "undo"]);
const ttl = 30 * 60 * 1000;

function validate(req: Outcome): asserts req is Outcome & {
  kind: Runnable; event: FinalEvent; method?: Evidence["method"];
} {
  const { event, kind, method } = req;
  check(events.includes(event as FinalEvent));
  check(kind === "study" || kind === "compare" || kind === "create");
  if (event === "solved") check(kind === "study" && method === "recall");
  if (event === "resetHints") check(kind === "study");
  if (event === "keep" || event === "unkeep" || event === "reuse") check(kind === "create");
  if (method === undefined) return;
  check(event === "success" || event === "solved" || event === "reuse" || event === "export");
  switch (kind) {
    case "study": return check(method === "recall" || method === "excerpt");
    case "compare": return check(method === "changes" || method === "all");
    case "create": return check(method === "list");
  }
}

// A slot is either an in-flight computation or an active receipt, never both.
// Its identity invalidates late replies without retaining inputs, answers,
// generated results, filenames, or even their digests.
type Pending = { phase: "pending"; kind: Runnable };
type Receipt = {
  phase: "active";
  id: string;
  expires: number;
  reused: boolean;
  hasCards: boolean;
  recipeV1?: number;
  events: Set<string>;
};

export class ServiceTickets {
  private readonly slots = new Map<WorldTask, Pending | Receipt>();
  private readonly dismissed = new Set<WorldTask>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  get muted(): ReadonlySet<WorldTask> { return this.dismissed; }

  revoke(kind?: WorldTask) {
    if (kind === undefined) this.slots.clear();
    else this.slots.delete(kind);
  }

  reset() {
    this.revoke();
    this.dismissed.clear();
  }

  begin(kind: Runnable): Pending {
    const pending: Pending = { phase: "pending", kind };
    this.slots.set(kind, pending);
    return pending;
  }

  current(task: Pending) {
    return this.slots.get(task.kind) === task;
  }

  finish(task: Pending) {
    if (this.current(task)) this.slots.delete(task.kind);
  }

  issue(task: Pending, session: string, run: VerifiedRun) {
    if (!this.current(task) || task.kind !== run.kind || !run.verified) return false;
    this.slots.set(task.kind, {
      phase: "active", id: session, expires: this.now() + ttl,
      reused: run.route === "reuse",
      hasCards: run.kind === "study" && run.result.cards.length > 0,
      recipeV1: run.kind === "create" ? encodeRecipe(run.result.rules) : undefined,
      events: new Set()
    });
    return true;
  }

  accepts(kind:Runnable,session:unknown){
    return typeof session==="string"&&this.lookup(kind)?.id===session;
  }

  private lookup(kind: WorldTask) {
    const slot = this.slots.get(kind);
    if (slot?.phase !== "active") return;
    if (this.now() < slot.expires) return slot;
    this.slots.delete(kind);
  }

  async report(req: Outcome, access: Pick<ServiceAccess, "record" | "restricted" | "guard">) {
    if (access.restricted()) return false;
    const receipt = this.lookup(req.kind);
    const control = req.session === undefined && manual.has(req.event);
    if (!control && (!receipt || receipt.id !== req.session)) return false;

    if(req.snapshot!==undefined)check(req.event==="export");
    if (req.event === "dismiss") {
      check(req.method === undefined);
      const changed = !this.dismissed.has(req.kind);
      this.dismissed.add(req.kind);
      return changed;
    }

    validate(req);
    const { kind, event, method } = req;
    const snapshot=req.snapshot===undefined?undefined:exportSnapshot(kind,req.snapshot,method);
    if (event === "reuse" && !receipt?.reused) return false;
    if (event === "solved" && !receipt?.hasCards) return false;

    // A second export view is a conflicting method vote. The journal caps
    // total service evidence at one positive per day across all receipts.
    const key = event === "export" && method ? event + ":" + method : event;
    if (!control && receipt?.events.has(key)) return false;
    if (!control) receipt?.events.add(key);
    if (terminal.has(event)) this.slots.delete(kind);

    const mask = (event === "keep" || event === "unkeep" || event === "export") && receipt?.recipeV1;
    const result = await access.record({
      event, service: kind, ...(snapshot?{snapshot}:{}), session: control ? undefined : receipt!.id,
      ...(mask ? { recipeV1: mask } : {}), ...(method ? { method } : {})
    });
    access.guard();
    if (!result.enabled || access.restricted()) {
      if (this.slots.get(kind) === receipt) this.slots.delete(kind);
      return false;
    }
    if (result.changed !== true) return false;
    if (event === "forget") this.dismissed.add(kind);
    if (event === "keep") receipt?.events.delete("unkeep");
    if (event === "unkeep") receipt?.events.delete("keep");
    return true;
  }
}
