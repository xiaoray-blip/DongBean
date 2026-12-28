import {buildMissing,isAdmitted,limits,matches,matchesBuild,spacingGap,type AdmittedRecipe} from "../cycle/research/workflow";
import type {ResearchRuntime} from "../cycle/research/runtime";
import {workflowSource,type WorkflowPreparation} from "../adaptive/workflowPreparation";
import type {Capability,Design} from "./contract";
import {assess,researchAllowed,type Improvement,type Signal,type edges} from "./improve";
import {pureImplementation} from "./registry";
import {definition,type Catalog} from "./schema";

type Eligible=ReturnType<typeof edges>;

// Only refine an offer that has independently passed the existing minimum
// score. All constituent edges must have survived the live planner, its
// context exclusions and its time budget. The learner never sees any text.
export async function refine(base:Improvement,recipe:AdmittedRecipe|undefined,d:Design,catalog:Catalog,
  queue:Eligible,profiles:Map<string,Signal>,signal:AbortSignal,expired:()=>boolean,runtime?:ResearchRuntime,
  modules?:WorkflowPreparation):Promise<Improvement>{
  if((recipe?!isAdmitted(recipe):!runtime)||expired()||d.steps.length+2>limits.maxSteps||d.views.length>=12||
     base.suggestion.goal==="immediate"||queue.some(x=>x.goal==="immediate"))return base;
  const from=base.proposal.steps.at(-1)?.from[0];
  const source=queue.find(x=>x.from===from&&x.cap.id===base.cap.id);
  if(!from||!source||source.text.length>limits.maxChars||source.source.output!=="lines"||
     source.source.domain!==base.cap.domain||!researchAllowed(profiles.get(source.source.id)))return base;
  const split=d.steps.length===1&&source.source.id===limits.source;
  const eligible=(name:string)=>{
    const id="local."+name,port=queue.find(x=>x.from===from&&x.cap.id===id);
    const adapter=catalog.get(id),profile=profiles.get(id);
    const cap=adapter?.capability,history=cap&&profile?.actions[cap.op];
    return !!(adapter&&cap&&cap.id===id&&cap.domain===base.cap.domain&&
      cap.input==="lines"&&cap.output==="lines"&&pureImplementation(adapter)&&
      port?.text===source.text&&researchAllowed(profile)&&
      profile.level>=3&&!history?.dismissed&&!history?.failed);
  };
  const next=structuredClone(d),parts:Capability[]=[];
  const key=()=>"n"+crypto.randomUUID().replaceAll("-","").slice(0,12);
  let input=from,value=source.text;
  try{
    signal.throwIfAborted();
    const tool=split?runtime?.tool(source.text,eligible,expired):undefined;
    // A generated tool and a workflow have independent revocation keys.
    const origin=workflowSource(d);
    const canBuild=origin?.id===from&&origin.op===source.source.id&&d.steps.every(step=>{
      const adapter=catalog.get(step.op);
      return adapter&&pureImplementation(adapter)&&researchAllowed(profiles.get(step.op));
    });
    const gap=!tool&&recipe?.question==="continuity"&&canBuild
      ?spacingGap(source.text,runtime?.unique.bind(runtime)):undefined;
    const built=gap&&recipe?buildMissing(recipe,gap,signal,source.source.id):undefined;
    if(gap&&!built)return base;
    const ids=(tool?.steps??built?.program??recipe?.program)?.map(x=>"local."+x);
    if(!ids?.includes(base.cap.id)||d.steps.length+ids.length>limits.maxSteps)return base;
    const prepared=!tool&&recipe&&canBuild?modules?.lookup(recipe,built??recipe,d,from,catalog):undefined;
    for(const id of ids){
      if(expired())return base;
      signal.throwIfAborted();
      const port=queue.find(x=>x.from===from&&x.cap.id===id);
      const adapter=catalog.get(id),profile=profiles.get(id);
      if(!port||port.text!==source.text||!adapter||!researchAllowed(profile)||profile.level<3)return base;
      const cap=adapter.capability,run=pureImplementation(adapter);
      const history=profile.actions[cap.op];
      if(!run||cap.id!==id||cap.domain!==base.cap.domain||cap.input!=="lines"||cap.output!=="lines"||
         history?.dismissed||history?.failed)return base;
      const output=await run([value],signal);
      const sorting=tool&&id==="local.sort";
      if(expired()||!output.trim()||output.includes("\0")||
        (sorting?output.length!==value.length||output===value:output.length>=value.length))return base;
      const step=prepared?.steps[parts.length]??{id:key(),label:cap.label,op:id,from:[input]};
      next.steps.push(step);
      input=step.id;
      value=output;
      parts.push(cap);
    }
    signal.throwIfAborted();
    if(expired()||!(tool?tool.matches(value):recipe&&
      (built?matchesBuild(recipe,built,source.text,value,source.source.id):matches(recipe,source.text,value))))return base;
    const label=prepared?.view.label??parts.map(x=>x.label).join(" → ");
    next.views.push(prepared?.view??{id:key(),from:input,label,type:"list"});
    next.summary=next.steps.map(x=>x.label).join(" → ").slice(0,380);
    const proposal=definition(next,catalog,d.version+1);
    const assessment=assess(base.cap,profiles.get(base.cap.id)!,proposal,false,base.suggestion.goal);
    if(expired()||assessment.score<base.assessment.score)return base;
    return {...base,proposal,parts,...(tool?{tool:runtime}:{recipe}),assessment,suggestion:{...base.suggestion,
      label:"组合整理「"+label+"」",detail:tool?
        "本机清单工具已和逐步处理结果核对。采纳后才会增加按自然顺序排序的去重清单，原结果保留。":built?
        "仅在新视图中合并行内空格并删除重复行，保留首次出现。原结果保留，采纳后再次运行才会显示。":
        "两步都能进一步精简清单。原结果保留，采纳后再次运行可查看新清单。"}};
  }catch{
    signal.throwIfAborted();
    return base;
  }
}
