import type {AdaptiveKind,Measurement,Program} from "./assessment";
import type {Candidate} from "./proposal";
import {interval} from "./competition";

type Receipt="keep"|"export"|"solved"|"reuse"|"failed"|"accepted"|"rejected";
export type ExecutionEvidence={
  allocatorMs:number;executionMs:number;
  candidateAttempts:number;candidateFailures:number;controlAttempts:number;preparedRetries:number;
  previousFailures:number;suspended:boolean;receipt?:Receipt;timing?:"overrun"|"deferred";
};

// One temporary technical guard per installed objective. No cause, input,
// output, invocation closure, user judgement or pair of task identifiers.
type Incident={program:Program;exam:Measurement;scope:string;failures:number;until:number};
const incidents=new WeakMap<Candidate,Incident>();
export function clearFailures(slot:Candidate){incidents.delete(slot)}

export function recentFailures(slot:Candidate,exam:Measurement,scope:string){
  const row=incidents.get(slot);
  if(!row)return 0;
  if(row.program===slot.stable?.program&&row.exam===exam&&row.scope===scope&&performance.now()<row.until)
    return row.failures;
  clearFailures(slot);
  return 0;
}

// Called only for a failed installed pure implementation when the verified
// baseline actually returned for the same request, before its deadline.
export function recoveredByTool(slot:Candidate,exam:Measurement,scope:string){
  if(!slot.stable||!slot.candidateId)return;
  const failures=recentFailures(slot,exam,scope)+1;
  incidents.set(slot,{program:slot.stable.program,exam,scope,failures,until:performance.now()+interval});
  if(failures>=2){
    delete slot.ready;
    if(slot.cycle)slot.cycle={...slot.cycle,leader:undefined,prepared:false,review:undefined,
      conditional:undefined,due:0,quiet:0};
  }
}

// Facts from the most recent authorized receipt. A judgement of a ranking
// is not a completed goal, and a successful tool is not a positive vote.
export function receiptKind(kind:AdaptiveKind,event:unknown):Receipt|undefined{
  if(kind==="resources"||kind==="board"||kind==="plan")
    return event==="keep"?"accepted":event==="failed"?"rejected":undefined;
  if(event==="keep"||event==="solved"||event==="reuse"||event==="export"||event==="failed")return event;
}

export class ExecutionTrace {
  private elapsed=0;
  private attempts=0;
  failures=0;
  retries=0;
  constructor(private start:number,readonly previousFailures:number){}
  get suspended(){return this.previousFailures>=2}

  measure<T>(candidate:boolean,execute:()=>T){
    const begin=performance.now();
    if(candidate)this.attempts++;
    try{return execute()}
    finally{this.elapsed+=performance.now()-begin}
  }
  report(control:boolean):ExecutionEvidence{
    return {allocatorMs:Math.round(performance.now()-this.start),executionMs:Math.round(this.elapsed),
      candidateAttempts:this.attempts,candidateFailures:this.failures,controlAttempts:Number(control),
      preparedRetries:this.retries,previousFailures:this.previousFailures,suspended:this.suspended};
  }
}
