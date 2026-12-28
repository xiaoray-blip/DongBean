import {assistSignal} from "./lifetime";
import {feedbackHost} from "../../lib/unifiedFeedback";
import {invokeBackendEngine,taskSignal} from "../engineGateway";
import {isKind,validId,type EventName,type Kind,type Reply,type Topic} from "./contract";

type Fields={assistId?:string;offerId?:string;index?:number;topic?:Topic};

// Build a closed, categorical IPC message. No document data, DOM text,
// free-form prompt or resource identifier is part of an assistance request.
export async function request(kind:Kind,event:EventName,fields:Fields={},owner?:AbortSignal){
  const signal=AbortSignal.any([taskSignal(owner),assistSignal()]);
  if(signal.aborted||!feedbackHost())return;
  const {assistId,offerId,index,topic}=fields;
  const result=await invokeBackendEngine<Reply>("serviceAgent",{action:"assist",kind,event,
    ...(validId(assistId)?{assistId}:{}),...(validId(offerId)?{offerId}:{}),
    ...(kind==="study"&&(event==="blocked"||event==="answered"||event==="ask")&&Number.isSafeInteger(index)&&index!>=0?{index}:{}),
    ...(kind==="media"&&(event==="start"||event==="blocked"&&!assistId)&&topic?{topic}:{})
  },{signal});
  if(!result?.ok||result.kind!==kind||signal.aborted||!feedbackHost())return;
  return result;
}

export function anchor(kind:string){
  if(!isKind(kind)||!feedbackHost()||document.querySelector("[data-resource-shelf], [data-haven-resting], [data-service-recording=true]"))return;
  return document.querySelector<HTMLElement>('.hv-service:not([hidden]) [data-assist-anchor="'+kind+'"]')??undefined;
}

export function askHere(kind:string,topic:Topic|"ask",hide:()=>void){
  const node=anchor(kind);
  if(!node)return false;
  hide();
  requestAnimationFrame(()=>{
    if(node!==anchor(kind)||document.querySelector("dialog[open]"))return;
    node.dispatchEvent(new CustomEvent("dongbean:assist-request",{detail:topic}));
  });
  return true;
}
