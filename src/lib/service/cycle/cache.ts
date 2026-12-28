import type { Adapter, Design, Request, Step } from "../platform/contract";
import { pureImplementation } from "../platform/registry";

const lifetime = 5 * 60_000;
const maxChars = 128 * 1024;
const maxEntries = 12;
type Entry = {
  implementation: NonNullable<Adapter["run"]>;
  signature: string;
  parents: (Entry | undefined)[];
  text: string;
};
type ResultCacheTicket = { cancel: () => void; guard?: () => void };
type Branches = Map<string, Entry>;
const chars = (entry: Entry) => entry.signature.length + entry.text.length;

// O9 -> X6 -> X22. The last formal run is the fallback. Identical branches
// already reference that run, including their parent objects. Among possible
// additions prefer more reusable steps, then the smaller retention cost.
// A preview has at most six steps, hence at most 64 dependency-closed trials.
function compete(formal: Branches, checked: Branches) {
  const extra = Array.from(checked).filter(([id, entry]) => formal.get(id) !== entry);
  let best: Branches = new Map();
  if (!extra.length || extra.length > 6) return best;
  const available = new Set(formal.values());
  let room = maxChars;
  for (const entry of available) room -= chars(entry);
  let smallest = Infinity;
  candidate: for (let mask = 1; mask < (1 << extra.length); mask++) {
    const trial: Branches = new Map();
    const selected = new Set(available);
    let cost = 0;
    for (const [i, [id, entry]] of extra.entries()) {
      if (!(mask & (1 << i))) continue;
      if (entry.parents.some(parent => parent && !selected.has(parent))) continue candidate;
      trial.set(id, entry);
      selected.add(entry);
      cost += chars(entry);
    }
    if (cost > room || trial.size + formal.size > maxEntries) continue;
    if (trial.size > best.size || (trial.size === best.size && cost < smallest)) {
      best = trial;
      smallest = cost;
    }
  }
  return best;
}

// Per task revision, share one non-sliding lifetime and one retention budget.
// No entry, preference or input goes to the renderer or a feedback journal.
export class ResultCache {
  #formal: Branches = new Map();
  #preview: Branches = new Map();
  #scope?: string;
  #until = 0;
  #timer?: ReturnType<typeof setTimeout>;
  #ticket?: ResultCacheTicket;
  #generation = 0;

  constructor(private readonly now = () => performance.now()) {}

  // Presence only. The check discloses no material, key or match.
  needsPolicy(shared:boolean){
    return this.#preview.size>0||shared&&this.#formal.size>0;
  }

  trackPreview(cancel: () => void) {
    this.discardPreview();
    if (this.#until && this.now() >= this.#until) this.reset();
    const ticket: ResultCacheTicket = { cancel };
    this.#ticket = ticket;
    return {
      current: () => this.#ticket === ticket,
      verify: (guard: () => void) => { ticket.guard = guard; },
      finish: () => { if (this.#ticket === ticket) this.#ticket = undefined; }
    };
  }

  cancelPreview() {
    const ticket = this.#ticket;
    this.#ticket = undefined;
    ticket?.cancel();
  }

  discardPreview() {
    this.cancelPreview();
    if (!this.#preview.size) return;
    this.#generation++;
    this.#preview.clear();
    if (!this.#formal.size) this.reset();
  }

  reset() {
    this.cancelPreview();
    this.#generation++;
    this.#formal.clear();
    this.#preview.clear();
    this.#scope = undefined;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#until = 0;
  }

  // A user accepted an extra step under the *same* task and goal. Rebind
  // only a dependency-closed prefix of verified pure work into a new cache.
  // No preview, host grant, control, feedback receipt or timer is inherited.
  // The new run must still present identical inputs and verify every result.
  continueGoal(target:ResultCache,taskId:string,prior:Design,next:Design,catalog:ReadonlyMap<string,Adapter>){
    const scope=JSON.stringify([taskId,prior.version]);
    if(target.#scope||target.#ticket||target===this||prior.repeat||next.repeat||prior.version>=next.version||
       this.#scope!==scope||this.now()>=this.#until||JSON.stringify(prior.fields)!==JSON.stringify(next.fields))return;
    const after=JSON.stringify([taskId,next.version]);
    const mapped=new Map<Entry,Entry>();
    const copied:Branches=new Map();
    let room=maxChars;
    for(const step of next.steps){
      const previous=prior.steps.find(x=>x.id===step.id);
      const record=this.#formal.get(step.id);
      const adapter=catalog.get(step.op);
      if(!record||!previous||!adapter||pureImplementation(adapter)!==record.implementation||
         JSON.stringify(previous)!==JSON.stringify(step)||record.parents.some(p=>p&&!mapped.has(p)))continue;
      const signature=JSON.parse(record.signature);
      if(signature[0]!==scope||signature[1]!==step.op)continue;
      signature[0]=after;
      const update={...record,parents:record.parents.map(p=>p?mapped.get(p):undefined),signature:JSON.stringify(signature)};
      if(chars(update)>room)continue;
      room-=chars(update);
      mapped.set(record,update);
      copied.set(step.id,update);
    }
    const left=this.#until-this.now();
    if(!copied.size||left<=0)return;
    target.#formal=copied;
    target.#scope=after;
    target.#until=Math.min(this.#until,target.now()+left);
    target.#timer=setTimeout(()=>target.reset(),Math.max(1,Math.ceil(target.#until-target.now())));
    target.#timer.unref?.();
  }

  // Read-only preflight. Walk the same dependency identities as lookup,
  // skipping every unknown ancestor. Never publish a prediction as a hit.
  matching(design:Design, request:Request, catalog:ReadonlyMap<string,Adapter>, source:Record<string,string>,
    matches?:Set<string>) {
    if (request.event!=="run" || request.private || request.quiet || design.repeat ||
        request.version!==design.version || !this.#until || this.now()>=this.#until) return 0;
    const scope=JSON.stringify([request.taskId,design.version]);
    if (this.#scope!==scope) return 0;
    const known=new Map<string,Entry>();
    for (const step of design.steps) {
      const adapter=catalog.get(step.op);
      if (!adapter || step.from.some(key=>!Object.hasOwn(source,key)&&!known.has(key))) continue;
      const inputs=step.from.map(key=>known.get(key)?.text??source[key]);
      if (step.columns) inputs.push(...step.columns);
      const hit=this.lookup(scope,known,step,adapter,inputs)?.hit;
      if(hit)known.set(step.id,hit);
    }
    if(this.now()>=this.#until)return 0;
    if(matches)for(const id of known.keys())matches.add(id);
    return known.size;
  }

  private lookup(scope:string, previous:Branches, step:Step, adapter:Adapter, inputs:string[]){
    const implementation=pureImplementation(adapter);
    if(!implementation||adapter.capability.id!==step.op||
       inputs.reduce((sum,value)=>sum+value.length,0)>maxChars)return;
    const parents=step.from.map(id=>previous.get(id));
    const signature=JSON.stringify([scope,step.op,step.from,step.columns,inputs]);
    const match=(entry?:Entry)=>entry&&entry.implementation===implementation&&
      entry.signature===signature&&parents.every((parent,i)=>entry.parents[i]===parent)?entry:undefined;
    // The formal version wins exact ties. A preview may contribute an
    // independent branch, never a child of a different parent identity.
    const hit=this.now()<this.#until?
      match(this.#formal.get(step.id))??match(this.#preview.get(step.id)):undefined;
    return {implementation,parents,signature,hit};
  }

  begin(design: Design, request: Request) {
    if (request.private || request.quiet) {
      this.reset();
      return;
    }
    const preview = request.event === "precompute";
    if ((!preview && request.event !== "run") || request.version !== design.version) return;
    if (this.#until && this.now() >= this.#until) this.reset();
    const scope = JSON.stringify([request.taskId, design.version]);
    if (this.#scope !== undefined && this.#scope !== scope) {
      if (preview) return;
      this.reset();
    }
    if (!preview) this.cancelPreview();
    const ticket = this.#ticket;
    if (preview && !ticket?.guard) return;
    const generation = ++this.#generation;
    const live = () => generation === this.#generation && (!preview || this.#ticket === ticket);
    const fields = new Set(design.fields.map(field => field.id));
    const next: Branches = new Map();
    let size = 0;

    return {
      lookup: (step: Step, adapter: Adapter, inputs: string[]) => {
        if(!live()||step.from.some(id=>!fields.has(id)&&!next.has(id)))return;
        const slot=this.lookup(scope,next,step,adapter,inputs);
        if(!slot)return;
        const {implementation,parents,signature,hit}=slot;
        return {
          text: hit?.text,
          accept(text: string) {
            const cost = signature.length + text.length;
            if (cost > maxChars || (!preview && size + cost > maxChars) || next.size >= maxEntries) return;
            size += cost;
            next.set(step.id, hit ?? { implementation, signature, parents, text });
          }
        };
      },
      commit: () => {
        if (!live()) return;
        const additions = preview ? compete(this.#formal, next) : undefined;
        ticket?.guard?.();
        if (!live()) return;
        if (this.#until && this.now() >= this.#until) return this.reset();
        if (additions) {
          if (!additions.size) return;
          this.#preview = additions;
        } else {
          if (!next.size) return this.reset();
          this.#formal = next;
          this.#preview.clear();
        }
        this.#generation++;
        this.#scope = scope;
        if (this.#timer === undefined) {
          this.#until = this.now() + lifetime;
          this.#timer = setTimeout(() => this.reset(), lifetime);
          this.#timer.unref?.();
        }
      }
    };
  }
}
