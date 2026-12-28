import type {Command,Runnable} from "../protocol";
import type {ServiceEvent} from "./ingress";
import {goalPace} from "./pace";
import {budgetFor,type ServiceScheduler} from "./scheduler";

type Scene=Runnable|"plan"|"resources"|"board"|"ask"|"canvas";
type Work={steps:number;urgent?:boolean;skipOptional?:boolean};

// A deadline includes all earlier waits. Reserve room for verification and the
// optional receipt before allocating any time to discovery or model proposals.
export function sceneTime(scene:Scene,entry:ServiceEvent,scheduler:ServiceScheduler,work?:Work){
  const steps=work?.steps??(scene==="plan"||scene==="ask"?1:scene==="resources"?2:3);
  const urgent=!!work?.urgent||scene==="resources";
  const load=entry.restricted?0:scheduler.load();
  const initial={steps,start:entry.entered,urgent,load};
  let prepared=false;
  let budget=budgetFor({...initial,ready:false});
  let forecast:typeof budget|undefined;
  // A forecast shares the original start and load. Only ready() commits
  // the shorter window. A skipped candidate has not earned a READY hit.
  const projected=()=>entry.restricted||prepared?budget:
    forecast??=budgetFor({...initial,start:budget.start,ready:true});
  const providerBy=(window:typeof budget)=>work?.skipOptional?window.start:
    window.start+(window.firstBy-window.start)*(scene==="create"||scene==="compare"||scene==="study"?0.58:0.65);
  const ready=()=>{
    if(prepared||entry.restricted)return;
    // Only tighten T6/T7. A cache hit never restarts the clock and cannot
    // create authority for a tool, a model or a write to a profile.
    budget=projected();
    prepared=true;
  };
  const report=()=>{
    const end=performance.now();
    return {scene,elapsedMs:Math.max(0,Math.round(end-budget.start)),
      firstMs:Math.round(budget.firstBy-budget.start),finishMs:Math.round(budget.finishBy-budget.start),
      withinFirst:end<=budget.firstBy,withinFinish:end<=budget.finishBy,ready:prepared,outcome:"unknown" as const};
  };
  return {
    ready,report,load,
    get deadline(){return budget.firstBy},
    get finishBy(){return budget.finishBy},
    get providerBy(){return providerBy(budget)},
    get readyProviderBy(){return providerBy(projected())},
    acknowledgementBy(){
      const now=performance.now();
      return Math.min(budget.finishBy,now+Math.min(85,Math.max(0,budget.firstBy-now)*0.55));
    }
  };
}

// Count only workload, never interpret the text of a table, lesson, or list as
// instructions. Correcting a just-seen result should have a short feedback loop.
function workload(req:Extract<Command,{action:"execute"}>):Work{
  const length=(v:unknown)=>typeof v==="string"?v.length:0;
  const size=length(req.text)+length(req.left)+length(req.right);
  const weight=size>32768?3:size>4096?2:1;
  const ruleCount=Array.isArray(req.rules)?req.rules.length:3;
  const operations=req.kind==="create"?Math.min(3,Math.ceil(ruleCount/2)):req.kind==="compare"?3:2;
  const explicit=Array.isArray(req.explicit)&&req.explicit.length>0;
  return {steps:Math.max(weight,operations),urgent:explicit&&!!(req.baselineChoices||req.baselineRules)};
}
export function requestTime(req:Command,entry:ServiceEvent,scheduler:ServiceScheduler){
  switch(req.action){
    case "plan":{
      const pace=typeof req.text==="string"&&req.text.length<=650?goalPace(req.text).pace:undefined;
      return sceneTime("plan",entry,scheduler,{steps:1,urgent:!!pace,skipOptional:pace==="now"});
    }
    case "resources":return sceneTime(req.action,entry,scheduler);
    case "composeBoard":return sceneTime("board",entry,scheduler,{steps:req.preset==="custom"?3:2});
    case "execute":return sceneTime(req.kind,entry,scheduler,workload(req));
  }
}
