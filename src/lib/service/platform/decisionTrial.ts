import type {Adapter,Design,Field,Request} from "./contract";
import {builtins} from "./builtins";
import {execute} from "./execute";
import {pureImplementation} from "./registry";
import {definition,supported,type Catalog} from "./schema";
import {cell,parseTable,table} from "./tabular";

type Heading={name:string;aliases:string[]};
const plain=(name:string):Heading=>({name,aliases:[]});
function declared(value:string){
  const name=cell(value);
  // Only a declared unit suffix may be omitted. Never match a prefix or
  // guess which numeric column is the right one.
  const unit=/^(.+)[(（](?:元|个|次|分钟|公斤|吨|米|厘米|毫升|kg|mm|m|h|cm|g|%|ml|°c)[)）]$/i.exec(name);
  return {name,aliases:unit?[unit[1].trim()]:[]};
}
type Inspection={design?:Design;changed:number};

// Derive only headers guaranteed by the producer's contract. For a table
// supplied at run time the columns are unknown, never presumed missing.
// Repairs change a binding, not an operation, argument edge, or view.
export function inspectColumns(d:Design,prior?:Design,allowChange=true):Inspection{
  const headers=new Map<string,Heading[]>(),fields=new Map(d.fields.map(f=>[f.id,f.label]));
  const protectedSteps=new Set(prior?.steps.map(step=>step.id));
  const next=structuredClone(d);
  let changed=0;
  for(const step of next.steps){
    const input=headers.get(step.from[0]),columns=step.columns;
    if(input&&columns)for(let i=0;i<columns.length;i++){
      const requested=columns[i].trim();
      if(input.some(h=>h.name===requested))continue;
      if(!allowChange||protectedSteps.has(step.id))return {changed:0};
      const eligible=input.filter(h=>h.aliases.includes(requested));
      if(eligible.length!==1||eligible[0].name.length>32)return {changed:0};
      columns[i]=eligible[0].name;
      changed++;
    }
    if(step.op==="local.record"){
      headers.set(step.id,step.from.map(id=>declared(fields.get(id)!)));
    }else if(step.op==="local.group"&&columns){
      const [key,value]=columns.map(s=>s.trim());
      if(key===value)return {changed:0};
      const lookup=(name:string)=>input?.find(h=>h.name===name)??plain(name);
      const keyField=lookup(key),amount=lookup(value);
      headers.set(step.id,[keyField,{name:value+"合计",aliases:[value,...amount.aliases]}]);
    }else if(step.op==="local.groupCount"||step.op==="local.frequency"){
      headers.set(step.id,[{name:"类别",aliases:columns?[columns[0].trim()]:[]},plain("次数")]);
    }else if(input&&["local.order","local.orderDesc","local.distinct"].includes(step.op)){
      headers.set(step.id,input);
    }
    const output=headers.get(step.id);
    if(output&&new Set(output.map(h=>h.name)).size!==output.length)return {changed:0};
  }
  return {design:changed?next:d,changed};
}

export type Trial={
  state:"skipped"|"unsupported"|"inconclusive"|"checked"|"deadline";
  attempts:number;passed:number;checkedSteps:number;changed:number;
};
export const untested=():Trial=>({state:"skipped",attempts:0,passed:0,checkedSteps:0,changed:0});
type Context={signal:AbortSignal;guard?:()=>void;by:number};

// Build a sealed catalog from exact implementation identities. The executor
// handles record itself, without calling an adapter. An untrusted verifier
// or a host capability must never be invoked by this comparison.
const recorder=builtins().find(a=>a.capability.id==="local.record");
function pureCatalog(d:Design,catalog:Catalog){
  if(d.fields.some(f=>f.type==="select"))return;
  const restricted=new Map<string,Adapter>();
  for(const step of d.steps){
    const a=catalog.get(step.op);
    if(!supported(a)||a.verify||a.capability.id!==step.op||a.capability.permission!=="local")return;
    const record=step.op==="local.record"&&d.repeat&&a.capability.output==="table"&&
      a.capability.op===recorder?.capability.op&&a.capability.domain===recorder?.capability.domain;
    const run=record?recorder?.run:pureImplementation(a);
    if(!run)return;
    restricted.set(step.op,{capability:structuredClone(a.capability),run:(inputs,signal)=>{
      if(inputs.reduce((n,value)=>n+value.length,0)>4096)throw Error("trial size");
      return run(inputs,signal);
    }});
  }
  return restricted;
}

// The probe sees plan structure and declared headers, never request.source,
// request.inputs, request.rows, a saved result, or a tool provided by a host.
function example(d:Design,catalog:Catalog,variant:number):Request{
  const groupNames=new Set(d.steps.filter(s=>s.op==="local.group").map(s=>s.columns?.[1]));
  const numbers=variant?["10","-3","2","1"]:["3","4","8"];
  const categories=variant?["B","A","B","C"]:["A","A","B"];
  const numeric=d.steps.some(s=>catalog.get(s.op)!.capability.input==="numbers");
  const tabular=d.steps.some(s=>s.op==="local.csv"||catalog.get(s.op)!.capability.input==="table");
  const keys=[...new Set(d.steps.flatMap(s=>s.columns??[]))];
  for(const key of ["c1","c2"])if(keys.length<2&&!keys.includes(key))keys.push(key);
  const grid=table([keys,...categories.map((x,i)=>keys.map((k,j)=>
    j||groupNames.has(k)||variant&&numeric?numbers[i]:x))]);
  function value(f:Field,i:number){
    if(f.type==="number")return numbers[i];
    if(f.type==="date")return "2025-01-0"+(i+1);
    if(f.type==="checkbox")return String(!!(i%2));
    if(d.repeat)return groupNames.has(f.label)?numbers[i]:categories[i];
    if(tabular)return grid;
    if(numeric)return numbers.join("\n");
    return categories.map((x,j)=>" "+x.toLowerCase()+"  "+(j%2)+" ").join("\n");
  }
  const row=(i:number)=>Object.fromEntries(d.fields.map(f=>[f.id,value(f,i)]));
  return {action:"platform",event:"run",taskId:"trial",version:d.version,
    ...(d.repeat?{rows:categories.map((_,i)=>row(i))}:{inputs:row(0)})};
}

// A syntactically valid table is insufficient evidence for a column
// repair. Independently reconstruct the projection, ranking or aggregate
// from the probe's source rows. These outputs never leave the comparison.
function bindingsMatch(d:Design,request:Request,outputs:Record<string,string>){
  for(const s of d.steps){
    if(!s.columns)continue;
    const input=outputs[s.from[0]]??request.inputs?.[s.from[0]];
    if(!input||input.length>4096)return false;
    const [head,...rows]=parseTable(input);
    if(rows.length>32)return false;
    const [key,amount]=s.columns.map(name=>head.indexOf(name.trim()));
    const output=outputs[s.id];
    if(key<0)return false;
    if(s.op==="local.column"){
      if(rows.map(row=>row[key]).join("\n")!==output)return false;
    }else if(s.op==="local.group"||s.op==="local.groupCount"){
      const count=s.op==="local.groupCount";
      if(!count&&(!(amount>=0)||key===amount))return false;
      const keys=[...new Set(rows.map(row=>row[key]))];
      const expected=keys.map(name=>{
        const related=rows.filter(row=>row[key]===name);
        const total=count?related.length:related.reduce((sum,row)=>sum+Number(row[amount]),0);
        return [name,String(total)];
      });
      const title=count?["类别","次数"]:[head[key],head[amount]+"合计"];
      if(table([title,...expected])!==output)return false;
    }else if(s.op==="local.order"||s.op==="local.orderDesc"){
      const [titles,...ranked]=parseTable(output);
      if(table([titles])!==table([head])||ranked.length!==rows.length)return false;
      const left=rows.map(row=>JSON.stringify(row)).sort();
      const right=ranked.map(row=>JSON.stringify(row)).sort();
      if(left.some((v,i)=>v!==right[i]))return false;
      const numeric=rows.every(row=>Number.isFinite(Number(row[key])));
      const direction=s.op==="local.order"?1:-1;
      const natural=new Intl.Collator("zh",{numeric:true});
      for(let i=1;i<ranked.length;i++){
        const a=ranked[i-1][key],b=ranked[i][key];
        if(direction*(numeric?Number(a)-Number(b):natural.compare(a,b))>0)return false;
      }
    }else return false;
  }
  return true;
}

// Two small, different synthetic inputs exercise the actual delivery checks.
// Failure is inconclusive for a valid design. A new repair has no such
// incumbent status and requires positive evidence before admission.
export async function rehearse(d:Design,catalog:Catalog,context:Context):Promise<Trial>{
  const report=untested();
  let revoked=false;
  const check=()=>{
    try{context.signal.throwIfAborted();context.guard?.();context.signal.throwIfAborted()}
    catch(error){revoked=true;throw error}
  };
  const expired=()=>performance.now()>=context.by;
  const guard=()=>{check();if(expired())throw Error("deadline")};
  check();
  if(expired())return {...report,state:"deadline"};
  const local=pureCatalog(d,catalog);
  if(!local)return {...report,state:"unsupported"};
  for(let variant=0;variant<2;variant++){
    check();
    if(expired())return {...report,state:"deadline"};
    const request=example(d,local,variant);
    try{
      guard();
      report.attempts++;
      let observed=0;
      const value=await execute(d,request,local,{guard,signal:context.signal,
        observed:(_,success)=>{if(success)observed++}});
      guard();
      if(value.verified&&observed===d.steps.length&&value.checks.length===d.steps.length&&
        bindingsMatch(d,request,value.outputs)){
        guard();
        report.passed++;
        report.checkedSteps+=value.checks.length;
      }
    }catch(error){
      if(revoked)throw error;
      check();
      if(expired())return {...report,state:"deadline"};
    }
  }
  if(expired())return {...report,state:"deadline"};
  report.state=report.passed===2?"checked":"inconclusive";
  return report;
}

// I7 repeats the schema and capability checks on the live catalog after the
// asynchronous probes. A failed or ambiguous binding cannot be repaired by
// admitting a different operation or by relaxing a missing permission.
export function admitRepair(candidate:Design,catalog:Catalog,trial:Trial){
  if(trial.state!=="checked"||!pureCatalog(candidate,catalog))return;
  try{
    const d=definition(candidate,catalog,candidate.version);
    return inspectColumns(d,undefined,false).design;
  }catch{return}
}
