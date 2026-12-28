import type {Design,Field,Suggestion} from "../../lib/service/platform/contract";
import type {CoachProps} from "./CoachProps";

type Guidance=CoachProps;
export type GuidePoint={
  title:string;
  text:string;
  target:"field"|"row"|"run"|"step"|"result"|"edit"|"save"|"revise";
  key?:string;
};
const instructions:Record<Field["type"],string>={
  text:"填写一项内容。",textarea:"可以粘贴多行内容，保留原有的分行。",
  number:"只填数值，单位按字段说明。",date:"用日期选择器选择日期。",
  select:"从现有选项中选择一项。",checkbox:"勾选表示是，不勾选表示否。"
};
const names=(items:{label:string}[])=>items.slice(0,3).map(x=>x.label).join("、")+
  (items.length>3?"等 "+items.length+" 项":"");
export function buildGuide(design:Design,verified:boolean):GuidePoint[]{
  const labels=new Map(design.fields.map(f=>[f.id,f.label]));
  const points:GuidePoint[]=design.fields.map(f=>{
    const uses=design.steps.filter(s=>s.from.includes(f.id));
    return {title:(f.required?"填写":"可选")+"「"+f.label+"」",text:instructions[f.type]+
      (uses.length?"这项输入会用于"+names(uses)+"。":""),target:"field",key:f.id};
  });
  if(design.repeat)points.push({target:"row",title:"确认这一条记录",text:"有多条时，每填完一条就添加一行。核对已加入的记录后再一起运行。"});
  points.push({target:"run",title:"运行并核对",text:"依次执行"+names(design.steps)+"。核验通过后会显示"+names(design.views)+"。"});
  if(!verified)return points;
  for(const step of design.steps){
    const sources=step.from.map(key=>labels.get(key)).filter(Boolean);
    labels.set(step.id,step.label);
    points.push({target:"step",key:step.id,title:"检查「"+step.label+"」",
      text:(sources.length?"来源为"+sources.join("、")+"。":"")+"展开这一步核对中间结果。"});
  }
  for(const [i,view] of design.views.entries())points.push({target:"result",key:String(i),title:"核对「"+view.label+"」",
    text:"来自「"+labels.get(view.from)+"」。确认后可以导出，也可以把结果交给下一个模块。"});
  return points;
}

type Situation={manual:boolean;muted:boolean;paused:boolean;level:number;available:boolean};
export type Action="guide"|"hint"|"offer"|"reuse"|"none";
// Ranking and proposals belong to the engine. This only controls when a
// locally actionable hint is visible, never what a module may execute.
export function appropriate({stage,mode,attempts,completed,suggestion}:Pick<Guidance,
    "stage"|"mode"|"attempts"|"completed"|"suggestion">,s:Situation):Action{
  if(s.paused)return "none";
  const offer=stage==="verified"&&suggestion&&suggestion.mode!=="silent";
  if(s.manual)return offer?"offer":"guide";
  if(!s.available||s.muted||s.level<1)return "none";
  if(mode==="guide"&&(stage==="ready"||stage==="revised"))return "guide";
  if(s.level<2)return "none";
  if(stage==="blocked")return attempts>1&&s.level>=3?"guide":"hint";
  if(stage!=="verified"||s.level<3)return "none";
  if(offer&&suggestion.mode!=="prepare")return "offer";
  if(!suggestion&&s.level>=4&&completed===2)return "reuse";
  return "none";
}
export const goals:Record<Suggestion["goal"],string>={
  immediate:"先把这一步做完",experience:"省去重复操作",discovery:"还可以这样用"
};
export function startAt(points:GuidePoint[],stage:Guidance["stage"],problemField?:string){
  if(stage==="verified")return Math.max(0,points.findIndex(p=>p.target==="step"));
  if(stage==="blocked"){
    const field=points.findIndex(p=>p.target==="field"&&p.key===problemField);
    if(field>=0)return field;
    if(problemField==="pending-row"){
      const row=points.findIndex(p=>p.target==="row");
      if(row>=0)return row;
    }
    return 0;
  }
  return stage==="revised"?Math.max(0,points.findIndex(p=>p.target==="run")):0;
}
