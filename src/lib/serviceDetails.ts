import {isRuleSet,type CleanStep,type Comparison} from "./serviceDesk";

export type ReadingLayout={width:"standard"|"narrow"|"wide";hints:"shown"|"hidden"};
export type TableOrder="original"|"difference"|"name";
export type TableLayout={order:TableOrder;view:"all"|"changes"};
export type Choices=Partial<ReadingLayout & TableLayout>;
export type Defaults=Choices & {rules?:CleanStep[]};
export type DetailKind="study"|"compare"|"create";
export type DetailRow={
  key:string;
  kind:DetailKind|"workflow";
  dimension:string;
  from:string;
  value:string;
  origin:"default"|"preference"|"user"|"candidate";
  source:"tool"|"hybrid"|"model"|"manual";
  observed:{
    changes:number;keeps:number;undos:number;failures:number;completed:number;
    active:"none"|"brief"|"engaged"|"sustained";reuseDays:number;days:number;
  };
  inference:{level:"none"|"weak"|"likely"|"stable"|"explicit";value?:string};
};

export function readingLayout(value?:Choices):ReadingLayout {
  const width=value?.width;
  return {width:width==="wide"||width==="narrow"?width:"standard",
    hints:value?.hints==="hidden"?"hidden":"shown"};
}

export function tableOrder(value:unknown):TableOrder{
  return value==="difference"||value==="name"?value:"original";
}

// Copy enumerated fields only. Neither a source nor an arbitrary field from
// a preference projection should become part of a future execution request.
export function defaultsFor(kind:DetailKind, input?:Defaults):Defaults {
  if(kind==="study")return readingLayout(input);
  if(kind==="compare")return {order:tableOrder(input?.order),
    ...(input?.view==="changes"||input?.view==="all"?{view:input.view}:{})};
  return isRuleSet(input?.rules)?{rules:input.rules.slice()}:{};
}

export function orderComparison(result:Comparison,order:TableOrder):Comparison{
  if(order==="original")return result;
  const rank=(status:string)=>status==="different"?0:status==="equal"?2:1;
  const rows=result.rows.slice();
  if(order==="difference")rows.sort((a,b)=>rank(a.status)-rank(b.status));
  else rows.sort((a,b)=>a.name.localeCompare(b.name,"zh-CN",{numeric:true}));
  return {...result,rows};
}

// Accept a pulse only for an actual, foreground interaction. No event
// payload or precise timestamp leaves the renderer. The host bins elapsed time.
export function interactionPulse(){
  let last=-Infinity;
  return (now:number)=>{
    if(!Number.isFinite(now)||now-last<5000)return false;
    last=now;
    return true;
  };
}
