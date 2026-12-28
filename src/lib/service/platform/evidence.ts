import type {CycleReceipt,Design,Evaluation,EventName,Request} from "./contract";
import type {Complete} from "./execute";
import {EffortWindow} from "./comparison";

// Keep the original output contract separate from extra views offered by a
// new plan. Only validated step references live here, never material or text.
export function bindGoal(design:Design){
  return {version:design.version,at:Date.now(),targets:design.views.map(view=>view.from)};
}
type BoundGoal=ReturnType<typeof bindGoal>;

// One summary per active revision. Passive reads, edits that fail validation,
// previews and discarded requests do not count as operational evidence.
export class EvaluationState {
  readonly effort=new EffortWindow();
  private miss?:Evaluation["recovered"];
  private attempts=0;
  private losses=0;
  // Count explicit answers to different runs in the same design. Changing
  // the input or simply closing a suggestion never creates a negative vote.
  get versionAdvice(){return this.losses>=2}
  private attention:Evaluation["attention"]="observe";
  private readonly origin:Evaluation["origin"];
  constructor(event:EventName){
    this.origin=event==="load"||event==="revise"||event==="next"||event==="undo"||event==="inspect"?event:"design";
  }
  get quiet(){return this.attention==="quiet"}
  get correcting(){return this.attention==="adjust"}
  reset(){this.attempts=0;this.losses=0;this.attention="observe";this.miss=undefined;this.effort.reset()}

  evaluate(goal:BoundGoal,req:Request,startedAt:number,receipt:CycleReceipt,execution:Evaluation["execution"],delivered?:Complete):Evaluation{
    // A check alone is not a delivery. Count only outputs actually released,
    // excluding hidden ancestors and branches withheld after a failed step.
    const verified=new Set(delivered?.checks.filter(check=>check.verified&&
      Object.hasOwn(delivered.outputs,check.id)).map(check=>check.id));
    const deliveredViews=goal.targets.filter(id=>verified.has(id)).length;
    const complete=execution==="verified"&&deliveredViews===goal.targets.length;
    const reason=this.correcting?"correction":this.attention==="retry"?"retry":this.attempts?"repeat":"first";
    const recovered=complete&&reason==="retry"?this.miss:undefined;
    this.miss=complete?undefined:execution==="failed"?"failed":"partial";
    if(!complete){this.attention="retry";this.effort.reset()}
    else if(!this.quiet)this.attention="observe";
    const began=Math.max(goal.at,startedAt);
    return {
      goalVersion:goal.version,goalAt:goal.at,startedAt:began,evaluatedAt:Math.max(began,Date.now()),
      origin:this.origin,attempt:++this.attempts,reason,...(recovered?{recovered}:{}),
      material:req.rows?.length?"rows":req.inputs&&Object.keys(req.inputs).length?"fields":"none",
      expectedViews:goal.targets.length,deliveredViews,
      execution,
      feedback:complete?"pending":"unavailable",attention:this.attention,
      withinBudget:receipt.finishWithinBudget??(receipt.elapsedMs<=receipt.finishMs)
    };
  }
  answer(previous:Evaluation,met:boolean,effort?:Evaluation["effort"]):Evaluation{
    this.losses=met?0:Math.min(2,this.losses+1);
    this.attention=met?"quiet":"adjust";
    return {...previous,attention:this.attention,feedback:met?"met":"unmet",...(effort?{effort}:{}),
      answeredAt:Math.max(previous.evaluatedAt,Date.now())};
  }
}
