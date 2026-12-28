import {cleaningSteps,type CleanStep} from "../serviceDesk";
import {check,type Command,type Runnable} from "./protocol";
import type {VerifiedRun} from "./execution";
import type {Mode} from "./adaptive/assessment";
import type {Memory} from "./access";

type Selection=Record<string,string>;
type Execute=Extract<Command,{action:"execute"}>;
type Detail=Extract<Command,{action:"detail"}>;
export type Baseline={source:Mode;baseline:Selection;values:Selection;origins:Selection};
export type Defaults={width?:string;hints?:string;view?:string;order?:string;rules?:CleanStep[]};
const allowed:Record<Runnable,Record<string,string[]>>={
  study:{width:["standard","narrow","wide"],hints:["shown","hidden"]},
  compare:{order:["original","difference","name"],view:["all","changes"]},
  create:Object.fromEntries(cleaningSteps.map(key=>[key,["off","on"]]))
};

function choices(kind:Runnable,raw:unknown):Selection{
  if(raw===undefined)return {};
  check(raw&&typeof raw==="object"&&!Array.isArray(raw));
  const result:Selection={};
  for(const [name,value] of Object.entries(raw)){
    check(Object.hasOwn(allowed[kind],name)&&typeof value==="string"&&allowed[kind][name].includes(value));
    result[name]=value;
  }
  return result;
}
// Snapshot fields are public enums. No receipt may contain an input, path,
// arbitrary field or caller-selected model attribution.
export function exportSnapshot(kind:Runnable,raw:unknown,method:unknown){
  check(kind==="study"||kind==="compare");
  const fields=choices(kind,raw);
  check(Object.keys(allowed[kind]).every(name=>Object.hasOwn(fields,name)));
  if(kind==="compare"&&method!==undefined)check(fields.view===method);
  return fields;
}
function flags(raw:unknown):Selection{
  check(Array.isArray(raw)&&raw.length>0&&raw.length<=cleaningSteps.length&&new Set(raw).size===raw.length&&
    raw.every(step=>cleaningSteps.includes(step)));
  return Object.fromEntries(cleaningSteps.map(step=>[step,raw.includes(step)?"on":"off"]));
}
export function validateInitial(req:Execute){
  if(req.explicit!==undefined)check(Array.isArray(req.explicit)&&req.explicit.length<=5&&
    req.explicit.every(name=>typeof name==="string"&&Object.hasOwn(allowed[req.kind],name)));
  if(req.kind==="create"){
    if(req.baselineRules!==undefined)flags(req.baselineRules);
  }else{
    choices(req.kind,req.baselineChoices);
    choices(req.kind,req.choices);
  }
}

export function adjustment(req:Detail){
  const {kind,event}=req;
  check(["change","active","keep","undo","finish"].includes(event));
  const supplied=req.choices!==undefined||req.rules!==undefined;
  check(!supplied||!["active","finish"].includes(event));
  if(event==="change"||event==="keep")check(supplied);
  if(!supplied)return;
  if(kind==="create"){
    // A new list must be verified by execute before it can become a preference.
    check(req.choices===undefined&&event!=="change");
    return flags(req.rules);
  }
  check(req.rules===undefined);
  const values=choices(kind,req.choices);
  check(Object.keys(values).length>0);
  return values;
}

// The allocation describes computation, not authorship of a UI field.
// A caller cannot provide a model ID, source, inference or custom string.
export function baseline(req:Execute,run:VerifiedRun,source:Mode,memory:Memory,saved?:CleanStep[]):Baseline{
  const item=memory.items.find(row=>row.service===req.kind);
  let initial:Selection,values:Selection,prior:Selection,base:Selection;
  if(run.kind==="create"){
    base=flags(["trim","unique"]);
    prior=saved?flags(saved):{};
    initial=flags(req.baselineRules??saved??["trim","unique"]);
    values=flags(run.result.rules);
  }else{
    base=Object.fromEntries(Object.entries(allowed[req.kind]).map(([k,v])=>[k,v[0]]));
    prior=choices(req.kind,item?.defaults);
    if(req.kind==="compare"&&item?.method&&!prior.view)prior.view=item.method;
    // Missing baseline means the presented initial selection, not an edit.
    initial={...base,...prior,...choices(req.kind,req.baselineChoices??req.choices)};
    values={...initial,...choices(req.kind,req.choices)};
  }
  const origins:Selection={};
  for(const field of Object.keys(base)){
    origins[field]=Array.isArray(req.explicit)&&req.explicit.includes(field)?"user":
      initial[field]===prior[field]?"preference":initial[field]===base[field]?"default":"user";
  }
  return {source,baseline:initial,values,origins};
}
