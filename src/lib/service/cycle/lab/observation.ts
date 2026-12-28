import type {CycleReceipt,Design,Effort} from "../../platform/contract";
import {classify} from "../research/filter";
import type {StudyContext} from "./lessons";

export type Attribution="partial-retry"|"failed-retry"|"requested-change"|"higher-effort"|
  "lower-effort"|"same-effort"|"approval-delay"|"list-comparison"|"combined-check";
type Observation={causes:Attribution[];eligible:boolean};
const observations=new WeakMap<StudyContext,Observation>();

// Called after the primary signal, every participating domain and the
// ticket passed admission. Keep labels, never a run id, material or design.
export function bindObservation(context:StudyContext,design:Design,receipt:CycleReceipt){
  const e=receipt.evaluation,proof=classify(context.sample);
  if(!proof||!e||!receipt.canStudy||receipt.journalIncomplete||receipt.outcome!=="unknown"||
    receipt.version!==design.version||context.version!==receipt.version||e.goalVersion!==context.goalVersion||
    e.execution!=="verified"||e.feedback!=="pending"||e.expectedViews!==e.deliveredViews||
    !Number.isSafeInteger(e.attempt)||e.attempt<1||e.reason==="first"&&e.attempt!==1)return;
  const causes:Attribution[]=[];
  if(e.attempt>1){
    if(e.reason==="correction")causes.push("requested-change");
    if(e.reason==="retry"&&e.recovered)causes.push(e.recovered==="partial"?"partial-retry":"failed-retry");
  }
  // A wait for confirmation can explain a wall-clock miss only if the
  // processing clock independently met its limit. Never score it as compute.
  if(receipt.finishWithinBudget===true&&receipt.wallFinishWithinBudget===false&&
    (receipt.confirmationMs??0)>0&&(receipt.wallMs??0)>=receipt.finishMs)causes.push("approval-delay");
  // Repeated verified local list processing is an opportunity to compare
  // two existing primitives. Repetition does not establish user difficulty.
  const eligible=proof.goal!=="intent"&&!design.repeat&&design.steps.length>0&&
    design.steps.every(s=>/^local\.(?:trim|compact|split|sort|unique|number)$/.test(s.op))&&
    e.attempt>1&&(e.reason==="repeat"||causes.includes("requested-change")||causes.includes("failed-retry"));
  observations.set(context,{causes,eligible});
}

export function reportEffort(context:StudyContext,effort?:Effort){
  const row=observations.get(context);
  if(effort&&row?.causes.includes("requested-change"))
    row.causes.push(effort==="harder"?"higher-effort":effort==="easier"?"lower-effort":"same-effort");
}
export function takeObservation(context:StudyContext){
  const row=observations.get(context);
  observations.delete(context);
  return row;
}
