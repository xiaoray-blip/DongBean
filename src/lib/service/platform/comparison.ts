import type {CycleReceipt,Design,Effort,Evaluation} from "./contract";
import {researchAllowed,type Signal} from "./improve";
import {classify,type Aggregate} from "../cycle/research/filter";

type Scope={key:number;version:number;goal:number;day:string};
type Continuation={prior:Design;live:()=>boolean};
const revisions=new WeakMap<Design,Continuation>();

// Internal, one-call binding. Neither a design copied from the UI nor a
// provider response can carry evidence into a different selection.
export function bindContinuation(base:Design,prior:Design,live:()=>boolean){
  revisions.set(base,{prior,live});
}
export function takeContinuation(base:Design,prior:Design){
  const entry=revisions.get(base);
  revisions.delete(base);
  if(entry?.prior===prior)return entry.live;
}

// One owner per design revision. This is a voluntary comparison of effort,
// distinct from completion, approval, task satisfaction and long-term settings.
export class EffortWindow{
  private prior?:Scope;
  private latest?:Evaluation;
  private response?:Effort;
  private next?:Effort;
  clearHandoff(){this.next=undefined}
  reset(){this.prior=undefined;this.latest=undefined;this.response=undefined;this.next=undefined}

  private match(receipt:CycleReceipt,key:number){
    const s=this.prior;
    return s&&s.version===receipt.version&&s.goal===receipt.evaluation?.goalVersion&&
      s.key===key&&s.day===new Date().toDateString();
  }
  complete(receipt:CycleReceipt,profile:Signal|undefined,foreground:boolean){
    const e=receipt.evaluation;
    const proof=foreground&&receipt.canStudy&&researchAllowed(profile)&&profile.researchSample?
      classify(profile.researchSample):undefined;
    if(!proof||!e||e.feedback!=="pending"||e.execution!=="verified"||
      !e.expectedViews||e.deliveredViews!==e.expectedViews){this.reset();return}
    const same=this.match(receipt,proof.key);
    this.next=same&&e.reason==="correction"?this.response:undefined;
    this.response=undefined;
    this.prior={key:proof.key,version:receipt.version,goal:e.goalVersion,day:new Date().toDateString()};
    this.latest=e;
    if(same&&e.attempt>1)receipt.canCompareEffort=true;
  }

  eligible(receipt:CycleReceipt,profile:Signal){
    const proof=researchAllowed(profile)&&profile.researchSample&&classify(profile.researchSample);
    return !!proof&&receipt.evaluation===this.latest&&receipt.canCompareEffort===true&&
      receipt.canStudy===true&&this.match(receipt,proof.key)===true;
  }
  // A positive comparison is meaningful only on the very receipt the
  // user marked solved. Do not infer independence, learning or retention.
  continuation(receipt:CycleReceipt|undefined,prior:Design,read:()=>Aggregate|undefined){
    const e=receipt?.evaluation,scope=this.prior;
    if(!scope||!e||!receipt||receipt.version!==prior.version||receipt.outcome!=="met"||
      e.feedback!=="met"||e.effort!=="easier"||e.execution!=="verified"||
      e.attempt<2||!e.expectedViews||e.deliveredViews!==e.expectedViews)return;
    const sample=read(),proof=sample&&classify(sample);
    if(proof?.goal!=="continuity"||!this.match(receipt,proof.key))return;
    return ()=>this.prior===scope&&this.match(receipt,scope.key)===true;
  }
  answer(receipt:CycleReceipt,met:boolean,value?:Effort){
    delete receipt.canCompareEffort;
    this.latest=undefined;
    this.next=undefined;
    this.response=met?undefined:value;
  }

  // Only the next corrected run can carry an explicit report into one
  // freshly qualified study. No text, user material or saved setting.
  consume(receipt:CycleReceipt,key:number){
    const value=this.next;
    this.next=undefined;
    if(receipt.evaluation===this.latest&&this.match(receipt,key))return value;
  }
}
