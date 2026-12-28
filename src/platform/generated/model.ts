import type {Capability,Design,Field,View} from "../../lib/service/platform/contract";
import {viewProblem} from "../../lib/service/platform/views";
export type Values=Record<string,string>;
export type Material={inputs:Values;rows:Values[]};
export type Result={outputs:Values;verified:boolean;partial?:boolean;checks:{id:string;label:string;verified:boolean}[]};
export const fieldTypes={text:"单行",textarea:"多行",number:"数字",date:"日期",select:"下拉选择",checkbox:"勾选"};
export const viewTypes={text:"文字",table:"表格",chart:"图表",list:"清单",metrics:"指标"};
export const runnable=(cap:Capability)=>cap.available&&(cap.permission==="local"||cap.permission==="sandbox");

const validKey=(s:string)=>typeof s==="string"&&/^[a-z][a-z0-9_-]{0,47}$/i.test(s)&&!Object.hasOwn(Object.prototype,s);
export function problem(design:Design){
  if(!design.title?.trim())return "请给模块起一个名字。";
  if(!Array.isArray(design.fields)||design.fields.length>16||!Array.isArray(design.steps)||!design.steps.length||
     design.steps.length>12||!Array.isArray(design.views)||!design.views.length||design.views.length>12)
    return "最多 16 个输入、12 个步骤和 12 个结果。至少保留一步和一个结果。";
  const ids=new Set<string>();
  for(const item of [...design.fields,...design.steps,...design.views]){
    if(!validKey(item.id)||ids.has(item.id)||!item.label?.trim())return "每个项目都需要名称和独立编号。";
    ids.add(item.id);
  }
  const available=new Set<string>();
  for(const field of design.fields){
    if(!Object.hasOwn(fieldTypes,field.type)||field.type==="select"&&!field.options?.length)return "请选择有效的输入类型，补全选项。";
    available.add(field.id);
  }
  for(const step of design.steps){
    if(!step.op||!Array.isArray(step.from)||step.from.some(id=>!available.has(id)))
      return "请为「"+step.label+"」选择现有输入或前面步骤的结果。";
    available.add(step.id);
  }
  for(const view of design.views){
    if(!Object.hasOwn(viewTypes,view.type)||!design.steps.some(s=>s.id===view.from))
      return "请为「"+view.label+"」选择一个可用的结果来源。";
  }
}

export function empty(fields:Field[]):Values{
  return Object.fromEntries(fields.map(f=>[f.id,f.type==="checkbox"?"false":""]));
}
export function prefill(fields:Field[],source?:string):Values{
  const inputs=empty(fields);
  const first=fields.find(f=>f.type==="textarea")??fields.find(f=>f.type==="text");
  if(first&&source)inputs[first.id]=source;
  return inputs;
}
export function missing(fields:Field[],data:Values){
  return fields.find(f=>f.required&&!data[f.id]?.trim());
}
export function hasValue(fields:Field[],data:Values){
  const blank=empty(fields);
  return fields.some(f=>(data[f.id]??"")!==blank[f.id]);
}

function uniqueSource(previous:Design,next:Design,field:Field){
  const matches=(f:Field)=>f.type===field.type&&f.label.trim()===field.label.trim();
  const candidates=previous.fields.filter(matches);
  return candidates.length===1&&next.fields.filter(matches).length===1?candidates[0]:undefined;
}

// Revisions are structural. Preserve values only for the same input, and
// keep removed items in the owner's undo snapshot rather than reassigning them.
export function transfer(previous:Design,design:Design,material:Material,manual=false):Material{
  const remap=(row:Values)=>{
    const next=empty(design.fields);
    for(const field of design.fields){
      const old=manual?previous.fields.find(f=>f.id===field.id&&f.type===field.type):
        uniqueSource(previous,design,field);
      const value=old&&row[old.id];
      if(value!==undefined&&(field.type!=="select"||field.options?.includes(value)))next[field.id]=value;
    }
    return next;
  };
  return {inputs:remap(material.inputs),rows:design.repeat?material.rows.map(remap):[]};
}

// Keep only results whose producing step and complete dependencies are
// unchanged. A downstream edit should not erase verified upstream work.
export function retained(previous:Design,next:Design,result:Result|undefined,edited:string[]=[]):Result|undefined{
  if(!result)return;
  const changed=new Set(edited);
  for(const field of next.fields){
    const prior=previous.fields.find(f=>f.id===field.id);
    if(!prior||prior.label!==field.label||prior.required!==field.required||prior.type!==field.type||
       JSON.stringify(prior.options)!==JSON.stringify(field.options)||
       previous!==next&&uniqueSource(previous,next,field)!==prior)changed.add(field.id);
  }
  const outputs:Values={};
  for(const step of next.steps){
    const prior=previous.steps.find(s=>s.id===step.id);
    if(previous.repeat!==next.repeat||!prior||prior.op!==step.op||
       JSON.stringify(prior.columns)!==JSON.stringify(step.columns)||prior.from.join()!==step.from.join()||step.from.some(from=>changed.has(from)))changed.add(step.id);
    if(changed.has(step.id)||!Object.hasOwn(result.outputs,step.id))continue;
    if((result.partial||!result.verified)&&!result.checks.some(c=>c.id===step.id&&c.verified))continue;
    // Results are keyed by source. Every view of the retained source must
    // pass the same check as a fresh run before display, export or handoff.
    const views=next.views.filter(view=>view.from===step.id);
    if(result.partial&&views.some(view=>!previous.views.some(v=>v.from===step.id&&v.type===view.type)))continue;
    if(viewProblem({...next,views},result.outputs))continue;
    outputs[step.id]=result.outputs[step.id];
  }
  if(!Object.keys(outputs).length)return;
  const verified=result.verified&&!result.partial&&previous.version===next.version&&
    next.steps.every(s=>Object.hasOwn(outputs,s.id));
  return {outputs,...(result.partial?{partial:true}:{}),verified,
    checks:result.checks.filter(c=>Object.hasOwn(outputs,c.id))};
}
export function newKey(design:Design,prefix:"field"|"step"|"view"){
  const keys=new Set([...design.fields,...design.steps,...design.views].map(item=>item.id));
  let n=1;
  while(keys.has(prefix+n))n++;
  return prefix+n;
}
export function outputType(cap:Capability):View["type"]{
  if(cap.output==="tasks"||cap.output==="lines")return "list";
  return cap.output==="metrics"||cap.output==="table"||cap.output==="chart"?cap.output:"text";
}

// Parse quoted separators without treating any content as markup or code.
export {grid} from "../../lib/service/platform/views";
export function safeCSV(rows:string[][]){
  const cell=(text:string)=>'"'+(/^[\s\p{Cf}]*[=+\-@]/u.test(text.normalize("NFKC"))?"'":"")+text.replaceAll('"','""')+'"';
  return "\ufeff"+rows.map(row=>row.map(cell).join(",")).join("\r\n");
}
