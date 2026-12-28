import {stages,type Measurement,type Program,type ReviewEvidence,type Stage} from "./assessment";
import type {Candidate} from "./proposal";
import {scope} from "./preparation";
import {activeSteps,available,compareCached,compareIdle,refused,retain,signature,type Checks,type Choice} from "./selection";

// Active scenes compete once a minute or every three reuses. Changes to
// preferences, capabilities, model scores or feedback advance the review.
export const interval=60_000;
export type Cycle={
  due:number;uses:number;losses:number;preferReuse:boolean;exam:Measurement;
  conditions:string;leader?:Choice;prepared?:boolean;quiet?:number;review?:ReviewEvidence;
  conditional?:Choice[];
};

// On re-assessment, quarantine only previously delivered, public parameters.
// A new model receives no cached score, approval, outcome or candidate ID.
export function renew(slot:Candidate,sameModel=true):Candidate{
  const {rejected,degraded}=slot;
  const prior=slot.candidateId&&slot.stable?slot.stable:slot.baseline;
  const baseline=prior&&!degraded?.has(signature(prior.program))&&!refused(prior.program,rejected)?
    {program:prior.program,native:prior.native}:undefined;
  return {rejected:sameModel?rejected:new Set(),degraded:sameModel?degraded:undefined,
    baseline,goal:slot.goal,observed:{accepted:0,rejected:0}};
}

// A historical recipe cannot rescue failed discovery, an unsafe proposal,
// or a failed exam. Both options must qualify under the current conditions.
export function challenge(slot:Candidate,fresh:Choice|undefined,checks:Checks,enabled:Stage[],
  preferReuse:boolean,test:Measurement){
  const prior=slot.baseline;
  if(!fresh||!prior||signature(fresh.program)===signature(prior.program))return fresh;
  const incumbent=compareCached(checks,[{...fresh,...prior,alternatives:undefined}],enabled,
    slot.rejected,preferReuse,test);
  return incumbent?retain(incumbent,[fresh,...(fresh.alternatives??[])]):fresh;
}

function versions(slot:Candidate) {
  const current=slot.stable;
  if(!current)return [];
  const candidates=[{...current,alternatives:undefined,evidence:{...current.evidence,votes:{...slot.observed}}},
    ...(slot.history?[slot.history]:[]),...(current.alternatives??[])];
  const seen=new Set<string>();
  return candidates.filter(c=>{
    const key=signature(c.program);
    if(seen.has(key)||slot.degraded?.has(key)||refused(c.program,slot.rejected))return false;
    seen.add(key);
    return true;
  }).slice(0,8);
}

// Reserve places for newly available local steps, even with a full history.
// Local code only supplies public parameters for an existing validated stage.
// Preserve provenance so an expired local step can never re-enter as model code.
function combinations(candidates:Choice[],checks:Checks,slot:Candidate,enabled:Stage[]){
  const pool=new Map<string,Choice>();
  const active=activeSteps(checks);
  const retained=new Map(candidates.map(c=>[signature(c.program),c]));
  function include(c:Choice){
    const key=signature(c.program);
    if(pool.has(key)||pool.size>=8||slot.degraded?.has(key)||refused(c.program,slot.rejected))return;
    if(stages.every(k=>c.program[k]===undefined||active.includes(k)&&(enabled.includes(k)||c.native?.stage===k)))
      pool.set(key,c);
  }
  function add(program:Program,source:Choice,native?:Choice["native"],workflow=false){
    const prior=retained.get(signature(program));
    // Rebuilding a known recipe must not erase its provenance or history.
    include(prior??{...source,program,native,workflow,alternatives:undefined,
      evidence:{...source.evidence,votes:{accepted:0,rejected:0}}});
  }
  if(!candidates.length)return [];
  include(candidates[0]);
  const model=candidates.slice(1).find(c=>!c.native&&!c.workflow);
  if(model)include(model);
  // Reserve two slots for previously unseen cross-proposal workflows before
  // a long history or a full set of native complements exhausts the pool.
  const workflowLimit=pool.size+2;
  for(const c of candidates){
    if(c.native?.stage==="prepare"||c.program.prepare===undefined)continue;
    for(const other of candidates){
      if(pool.size>=workflowLimit)break;
      if(other.native?.stage==="finish"||other.program.finish===undefined)continue;
      const program={prepare:c.program.prepare,finish:other.program.finish};
      if(!retained.has(signature(program)))add(program,c,undefined,true);
    }
  }
  const local=checks.capability;
  const steps=local?.steps.slice(0,2)??[];
  const nativeLimit=pool.size+4;
  if(local)for(const source of candidates)for(const {stage,value} of steps){
    if(pool.size>=nativeLimit)break;
    const other=stage==="prepare"?"finish":"prepare";
    if(source.native?.stage===other||source.program[other]===undefined)continue;
    add({[other]:source.program[other],[stage]:structuredClone(value)},source,{stage,revision:local.revision});
  }
  for(const c of candidates)include(c);
  for(const c of candidates){
    for(const k of stages)if(c.native?.stage!==k&&c.program[k]!==undefined)add({[k]:c.program[k]},c);
  }
  return [...pool.values()];
}

function ahead(next:Choice,incumbent:Choice,preferReuse:boolean){
  const margin=preferReuse?1:Math.max(0.5,incumbent.rank*0.05);
  return next.sample.quality>=incumbent.sample.quality && next.rank-incumbent.rank>=margin;
}

export async function review(slot:Candidate,checks:Checks,enabled:Stage[],cycle:Cycle,live:()=>boolean){
  const current=versions(slot).filter(c=>available(checks,c));
  const pool=combinations(current,checks,slot,enabled);
  const best=await compareIdle(live,checks,pool,enabled,slot.rejected,cycle.preferReuse,cycle.exam);
  // The cheapest option may score highest while losing quality. Apply
  // promotion constraints to every ranked alternative, in the same trial.
  const ranked=best?[best,...(best.alternatives??[])]:[];
  const previous=ranked.find(c=>c.program===slot.stable?.program);
  const winner=previous&&ranked.find(c=>ahead(c,previous,cycle.preferReuse));
  const leader=winner?{...winner,alternatives:undefined}:undefined;
  const prepared=!!leader&&!!cycle.leader&&signature(leader.program)===signature(cycle.leader.program)&&
    leader.native?.stage===cycle.leader.native?.stage&&leader.native?.revision===cycle.leader.native?.revision;
  const quiet=leader?0:Math.min(2,(cycle.quiet??0)+1);
  const conditional=previous?ranked.filter(c=>
    (c.sample.quality-previous.sample.quality)*(c.sample.work-previous.sample.work)>0)
    .slice(0,2).map(c=>({...c,alternatives:undefined})):[];
  const review:ReviewEvidence={
    inspected:pool.length,qualified:ranked.length,prepared:0,
    families:[...new Set(pool.map(c=>c.program===slot.stable?.program?"incumbent":
      c.native?"hybrid":c.workflow?"workflow":"model"))],
    result:prepared?"prepared":leader?"leading":conditional.length?"conditional":"retain"
  };
  // Confirm a first win on the next active use, still on the idle queue.
  const updated={...cycle,due:leader&&!prepared?0:Date.now()+interval,uses:0,leader,prepared,quiet,review,conditional};
  return {cycle:updated,previous};
}

// Check the incumbent and a prepared challenger first. A change in constraints
// invalidates the previous head-to-head comparison before the next delivery.
export function preferred(slot:Candidate,checks:Checks,enabled:Stage[],preferReuse:boolean,test:Measurement){
  const [first,...others]=versions(slot);
  if(!first)return;
  const c=slot.cycle;
  const challenger=c?.prepared&&c.preferReuse===preferReuse&&c.exam===test&&
    c.conditions===scope(checks,enabled)?c.leader:undefined;
  const best=compareCached(checks,challenger?[first,challenger]:[first],enabled,slot.rejected,preferReuse,test);
  if(!best)return compareCached(checks,others,enabled,slot.rejected,preferReuse,test);
  const previous=best.alternatives?.find(v=>v.program===first.program);
  return previous&&!ahead(best,previous,preferReuse)?previous:best;
}

export function fallbacks(slot:Candidate,checks:Checks,enabled:Stage[],preferReuse:boolean,test:Measurement,
  tried:ReadonlySet<string>){
  const c=slot.cycle;
  const extras=c?.exam===test&&c.preferReuse===preferReuse&&c.conditions===scope(checks,enabled)?c.conditional:[];
  const candidates=versions(slot),seen=new Set(candidates.map(x=>signature(x.program)));
  for(const choice of extras??[]){
    const id=signature(choice.program);
    if(!seen.has(id)&&!slot.degraded?.has(id))candidates.push(choice);
  }
  return compareCached(checks,candidates.filter(c=>!tried.has(signature(c.program))),
    enabled,slot.rejected,preferReuse,test);
}

export function install(slot:Candidate,choice:Choice,preferReuse:boolean,exam:Measurement,checks:Checks,enabled:Stage[]){
  const conditions=scope(checks,enabled);
  const changed=!slot.candidateId||!slot.stable||signature(slot.stable.program)!==signature(choice.program);
  const current=slot.cycle;
  const upgraded=changed&&current?.prepared&&current.leader?.program===choice.program;
  const rollback=slot.rollback;
  const renewed=!!slot.baseline&&signature(slot.baseline.program)===signature(choice.program);
  const prior=versions(slot);
  if(changed&&slot.candidateId)slot.history=prior[0];
  slot.stable=retain(choice,prior);
  delete slot.proposedFor;
  delete slot.rollback;
  delete slot.baseline;
  if(changed){
    slot.observed={...choice.evidence.votes};
    slot.candidateId=crypto.randomUUID();
  }
  if(changed||!current){
    // A verified rollback is itself a new review trigger. Do not leave a
    // recovered scene waiting for three more uses before considering peers.
    slot.cycle={due:renewed||rollback?0:Date.now()+interval,uses:0,losses:0,preferReuse,exam,conditions};
  }else if(current.preferReuse!==preferReuse||current.exam!==exam||current.conditions!==conditions){
    slot.cycle={due:0,uses:0,losses:current.losses,preferReuse,exam,conditions};
  }else{
    // A prepared winner that failed the final check must win twice again.
    slot.cycle={...current,uses:current.uses+1,leader:current.prepared?undefined:current.leader,prepared:false};
  }
  return {upgraded,rollback,renewed};
}

// An actual earlier delivery takes precedence over untried alternatives.
// Every fallback still passes preferred() and execution with the new input.
export function regress(slot:Candidate){
  if(!slot.stable)return;
  delete slot.ready;
  (slot.degraded??=new Set()).add(signature(slot.stable.program));
  const remaining=versions(slot).sort((a,b)=>Number(b===slot.history)-Number(a===slot.history)||
    b.evidence.votes.accepted-a.evidence.votes.accepted||b.rank-a.rank);
  const [prior,...others]=remaining;
  slot.stable=prior?retain(prior,others):undefined;
  slot.observed=prior?{...prior.evidence.votes}:{accepted:0,rejected:0};
  // The delivery cycle ends here, but its fallback is only a proposal
  // under that same exam. A sibling rule can force a new assessment.
  slot.proposedFor=slot.cycle?.exam;
  delete slot.history;
  delete slot.attempted;
  delete slot.candidateId;
  delete slot.cycle;
  slot.rollback=true;
}
