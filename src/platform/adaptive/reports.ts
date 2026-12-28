import {invokeBackendEngine} from "../engineGateway";
import {feedbackHost} from "../../lib/unifiedFeedback";
import {isAllocation,isCandidateId,type CapabilityKind,type Report} from "./evidence";
import type {DecisionKind} from "../../lib/service/adaptive/effects";

export async function rateDecision(kind:DecisionKind,receipt:string,signal:AbortSignal){
  if(!isCandidateId(receipt)||!feedbackHost()||signal.aborted)return;
  const result=await invokeBackendEngine<{ok:boolean;recorded:boolean;cancelled?:boolean}>(
    "serviceAgent",{action:"adaptiveOutcome",kind,receipt},{signal});
  if(!result?.ok||signal.aborted||!feedbackHost())return;
  return result.recorded?"recorded":result.cancelled?"cancelled":undefined;
}

export async function capabilities(signal:AbortSignal):Promise<Report[]|undefined>{
  if(!feedbackHost())return;
  const result=await invokeBackendEngine<{ok:boolean;reports:Report[]}>("serviceAgent",{action:"capabilities"},{signal});
  if(!result?.ok||!Array.isArray(result.reports)||signal.aborted||!feedbackHost())return;
  return result.reports.filter(r=>r&&["study","compare","board","create","plan","resources"].includes(r.kind)&&isAllocation(r.allocation));
}

export async function discardCandidate(kind:CapabilityKind,candidateId:string,signal:AbortSignal) {
  if(!isCandidateId(candidateId)||!feedbackHost())return false;
  const result=await invokeBackendEngine<{ok:boolean;discarded:boolean}>("serviceAgent",{action:"discardCandidate",kind,candidateId},{signal});
  return !!(result?.ok&&result.discarded&&!signal.aborted&&feedbackHost());
}
