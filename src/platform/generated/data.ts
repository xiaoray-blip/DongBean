import {feedbackHost} from "../../lib/unifiedFeedback";
import type {Design,Request,Reply} from "../../lib/service/platform/contract";
import {invokeBackendEngine,taskSignal} from "../engineGateway";

export type Operation=Omit<Request,"action"|"taskId">;
export type Revision={design:Design;goalVersion:number};
// The service issues both numbers. A new goal starts at its design revision.
// Accepting an extra step keeps the goal, undo restores its earlier goal.
export function bindRevision(event:Operation["event"],design:Design,goalVersion:number|undefined,
  current?:Revision,prior?:Revision):Revision{
  const expected=event==="next"?current?.goalVersion:event==="undo"?prior?.goalVersion:
    event==="design"||event==="load"||event==="revise"?design.version:undefined;
  if(!Number.isSafeInteger(design.version)||design.version<1||
     current&&design.version<=current.design.version||
     !goalVersion||!Number.isSafeInteger(goalVersion)||goalVersion<1||goalVersion!==expected)
    throw Error("未能核对目标与方案版本。请重新打开模块。");
  return {design,goalVersion};
}

// Check before accepting any outputs or exposing a feedback control. A
// private calculation can be delivered without an evaluation or feedback ID.
function checkReceipt(op:Operation,goalVersion:number|undefined,reply:Reply){
  const run=op.event==="run",answer=op.event==="satisfied"||op.event==="unsatisfied";
  if(!run&&!answer)return;
  const r=reply.cycle,e=r?.evaluation;
  if(!r&&!reply.ok&&!reply.partial)return;
  const stale=()=>Error("本次回执与目标或方案不符，请重新运行。");
  if(!r||!Number.isSafeInteger(op.version)||r.version!==op.version)throw stale();
  if(!e){
    if(answer||r.runId||r.canStudy||r.canCompareEffort)throw stale();
    return;
  }
  if(!goalVersion||e.goalVersion!==goalVersion)throw stale();
  if(answer){
    const outcome=op.event==="satisfied"?"met":"unmet";
    if(!op.runId||op.runId!==r.runId||r.outcome!==outcome||e.feedback!==outcome||e.execution!=="verified")throw stale();
  }else if(reply.ok){
    if(!reply.verified||reply.partial||e.execution!=="verified"||r.outcome!=="unknown"||
       e.feedback!=="pending"||!r.runId)throw stale();
  }else if(e.execution!==(reply.partial?"partial":"failed")||e.feedback!=="unavailable"||
           r.runId||r.canStudy||r.canCompareEffort)throw stale();
}
// A failed run can still supply timing and counts. Carry just that receipt
// with the error. Do not convert an unsuccessful reply into a delivery.
export class FailedRun extends Error{
  constructor(message:string,readonly reason:string,readonly receipt:NonNullable<Reply["cycle"]>){super(message)}
}
export async function perform(taskId:string,operation:Operation,quiet:boolean,owner?:AbortSignal,
  goalVersion=operation.version,platformDesign?:Design):Promise<Reply>{
  const signal=taskSignal(owner);
  if(signal.aborted||!feedbackHost())throw Error("当前会话已停止。");
  const request:Request={...operation,action:"platform",taskId,...(quiet?{quiet:true}:{})};
  const reply=await invokeBackendEngine<Reply>("serviceAgent",request,{signal,platformDesign});
  if(signal.aborted||!feedbackHost())throw Error("任务已停止。");
  if(reply?.taskId!==undefined&&reply.taskId!==taskId)throw Error("本次回执属于其他任务，请重新运行。");
  if(reply?.taskId===taskId)checkReceipt(operation,goalVersion,reply);
  if(operation.event==="run"&&operation.allowPartial===true&&reply?.taskId===taskId&&
     reply.ok===false&&reply.partial===true&&reply.verified===false&&reply.outputs&&reply.checks?.length)return reply;
  if(!reply?.ok||reply.taskId!==taskId){
    const message=reply?.error||"无法核对这次操作。当前内容未变。";
    if(operation.event==="run"&&reply?.taskId===taskId&&reply.ok===false&&reply.verified===false&&
       !reply.partial&&!reply.outputs&&reply.cycle?.evaluation?.execution==="failed"&&
       reply.cycle.evaluation.feedback==="unavailable"&&reply.cycle.evaluation.deliveredViews===0)
      throw new FailedRun(message,reply.reason||message,reply.cycle);
    throw Object.assign(Error(message),{reason:reply?.reason||message});
  }
  return reply;
}
