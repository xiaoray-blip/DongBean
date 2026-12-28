import {assistSignal} from "./assistance/lifetime";
import {isAllocation,type Allocation} from "./adaptive/evidence";
import {hasLocalDesktopEngine,invokeBackendEngine} from "./engineGateway";
import {feedbackHost} from "../lib/unifiedFeedback";
import type {Choices} from "../lib/serviceDetails";
import type {EditorVersion} from "../lib/service/cycle/activity";
import type {WorldTask} from "../lib/worldNeeds";
import type {Card,Comparison,DeskMethod} from "../lib/serviceDesk";

import {isRuleSet,recipes,type Recipe,type CleanStep} from "../lib/serviceDesk";
export {isRuleSet,cleaningSteps,type CleanStep} from "../lib/serviceDesk";
export const stepLabels:Record<CleanStep,string>={trim:"去首尾空格",compact:"合并空白",unique:"去重",sort:"排序",number:"加序号"};
export type WorldOffer={tools:WorldTask[];priority?:WorldTask;invitation?:WorldTask;reason?:string;board?:string;
  method?:string;rules?:CleanStep[];enabled?:boolean;mastered?:boolean;ruleSource?:"kept"|"learned";scope?:"local"|"session"|"quiet"};
type WorldOptions={manual?:readonly WorldTask[];selected?:readonly WorldTask[];quiet?:boolean};
type AgentPlan={allocation?:Allocation;kind:WorldTask;resourceTopic?:string;reason:string;recipe?:Recipe;minutes?:number;lesson?:boolean;rules?:CleanStep[]};
const kinds:readonly WorldTask[]=["study","media","create","compare","board","focus"];
const valid=(k:unknown):k is WorldTask=>kinds.includes(k as WorldTask);
const label=(s:unknown)=>typeof s==="string"?s.slice(0,140):"";

// The desktop operation is local. File handles, paths and image/video bytes are never in these requests.
function ask<T>(payload:Record<string,unknown>,signal?:AbortSignal){
  return invokeBackendEngine<T&{ok:boolean;error?:string}>("serviceAgent",payload,{signal});
}
export async function agentHome(scene?:string,options:WorldOptions={}):Promise<WorldOffer|null>{
  if(!feedbackHost()||options.quiet)return null;
  const palette=["dawn","studio","city","moon","windmill","grove","linen"];
  const data=await ask<WorldOffer>({action:"home",
    ...(scene&&palette.includes(scene)?{scene}:{}),
    ...(options.selected?{selected:options.selected.filter(valid)}:{}),
    ...(options.manual?{manual:options.manual.filter(valid)}:{})});
  if(!data?.ok||!Array.isArray(data.tools)||!feedbackHost())return null;
  return {tools:[...new Set(data.tools.filter(valid))],reason:label(data.reason),enabled:data.enabled===true,
    scope:data.scope,method:data.method,mastered:data.mastered===true,ruleSource:data.ruleSource,priority:valid(data.priority)?data.priority:undefined,
    invitation:valid(data.invitation)?data.invitation:undefined,rules:isRuleSet(data.rules)?data.rules:undefined,
    board:typeof data.board==="string"&&/^[a-zA-Z0-9_-]{1,86}$/.test(data.board)?data.board:undefined};
}
export async function agentPlan(text:string,kind?:WorldTask,owner?:AbortSignal):Promise<AgentPlan|null>{
  owner?.throwIfAborted();
  if(!hasLocalDesktopEngine()||text.length>650)return null;
  const data=await ask<AgentPlan>({action:"plan",text,...(kind?{kind}:{}),...(!feedbackHost()?{private:true}:{})},owner);
  owner?.throwIfAborted();
  if(data?.ok===false)throw Error(label(data.error)||"这项任务暂时无法安全执行。");
  if(!data?.ok||!valid(data.kind))return null;
  return {kind:data.kind,allocation:isAllocation(data.allocation)?data.allocation:undefined,reason:label(data.reason),resourceTopic:label(data.resourceTopic)||undefined,
    minutes:typeof data.minutes==="number"&&Number.isInteger(data.minutes)&&data.minutes>=1&&data.minutes<=120?data.minutes:undefined,
    recipe:typeof data.recipe==="string"&&Object.hasOwn(recipes,data.recipe)?data.recipe:undefined,lesson:data.lesson===true,rules:isRuleSet(data.rules)?data.rules:undefined};
}
export type StudyPack={blocks:string[];outline:string[];cards:Card[];removed:number};
export type MadeTool={output:string;rules:CleanStep[];removed:number;tests:number};
export type AgentRun<T>={assistId?:string;assistGrant?:AbortSignal;detail?:boolean;detailSignal?:AbortSignal;allocation?:Allocation;kind:"compare"|"study"|"create";route:"existing"|"compose"|"create"|"reuse";steps:string[];
  session:string;verified:true;result:T;editorVersion?:EditorVersion};
type Inputs={
  compare:{left:string;right:string;choices?:Choices;baselineChoices?:Choices;explicit?:(keyof Choices)[]};
  study:{text:string;choices?:Choices;baselineChoices?:Choices;explicit?:(keyof Choices)[]};
  create:{text:string;appliedOfferId?:string;rules?:CleanStep[];baselineRules?:CleanStep[];explicit?:CleanStep[]};
};
type Outputs={compare:Comparison;study:StudyPack;create:MadeTool};
export async function executeAgent<K extends keyof Inputs>(kind:K,input:Inputs[K],opts:{demo?:boolean;restored?:boolean;quiet?:boolean}={},detailSignal?:AbortSignal):Promise<AgentRun<Outputs[K]>|null>{
  if(!hasLocalDesktopEngine())return null;
  const allowed=feedbackHost();
  const grant=assistSignal();
  const assist=allowed&&!opts.demo&&!opts.restored&&!opts.quiet&&!detailSignal?.aborted;
  const data=await ask<AgentRun<Outputs[K]>>({action:"execute",kind,...input,...opts,
    ...(assist?{assist:true}:{}),...(!allowed?{private:true}:{})});
  if(!data)throw Error("本机服务已停止。材料仍在这里，可以再试一次。");
  if(!data.ok)throw Error(label(data.error)||"这次没有得到可以交付的结果。");
  if(!data.verified||data.kind!==kind||!data.result||!Array.isArray(data.steps))throw Error("结果未通过本机核对。");
  return {...data,assistGrant:grant,assistId:assist&&!grant.aborted&&!detailSignal?.aborted&&feedbackHost()?data.assistId:undefined,
    ...(data.detail&&detailSignal?{detailSignal}:{})};
}
type Evidence="solved"|"success"|"export"|"reuse"|"undo"|"failed"|"keep"|"unkeep"|"resetHints"|"resetMethod"|"forget"|"dismiss";
export async function reportAgent(run:Pick<AgentRun<unknown>,"session"|"kind"|"detailSignal">,event:Evidence,method?:DeskMethod,snapshot?:Choices,artifact?:"tool"){
  if(run.detailSignal?.aborted||!feedbackHost()||!run.session&&!(["forget","resetMethod","resetHints"] as Evidence[]).includes(event))return false;
  const data=await ask<{recorded:boolean}>({action:"outcome",kind:run.kind,event,...(run.session?{session:run.session}:{}),...(method?{method}:{}),...(event==="export"&&snapshot?{snapshot}:{}),...(event==="export"&&artifact?{artifact}:{})});
  return !!(data?.ok&&data.recorded);
}
export async function agentDismiss(kind:WorldTask){
  if(!feedbackHost())return false;
  const data=await ask<{recorded:boolean}>({action:"outcome",kind,event:"dismiss"});
  return !!(data?.ok&&data.recorded);
}
