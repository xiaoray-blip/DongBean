import {check} from "../protocol";
import type {Adapter,Capability,DataType,Design,Field,Request,View} from "./contract";

export type Catalog=ReadonlyMap<string,Adapter>;
export const supported=(a?:Adapter):a is Adapter&Required<Pick<Adapter,"run">> =>
  !!(a?.capability.available&&a.capability.permission!=="unavailable"&&a.run);
export const ports=(c:Capability)=>c.ports??(c.input==="none"?[]:[{label:"输入材料",type:c.input}]);
const id=/^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const plain=(x:unknown)=>!!x&&typeof x==="object"&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const safeKey=(x:unknown)=>typeof x==="string"&&id.test(x)&&!Object.hasOwn(Object.prototype,x)&&x!=="prototype";
const label=(x:unknown,max=64)=>typeof x==="string"&&x.trim().length>0&&x.length<=max&&!/[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(x);
export const versioned=new Set(["run","study","studyTrain","studyStatus","studyStop","precompute","discard","revise","undo","save","dismiss","next","complete","satisfied","unsatisfied","pause","resume"]);
const events=new Set([...versioned,"probe","catalog","design","list","load","forget","inspect","status","leave"]);
export function request(req:Request){
  check(events.has(req.event)&&typeof req.taskId==="string"&&uuid.test(req.taskId));
  if(versioned.has(req.event))check(Number.isSafeInteger(req.version)&&req.version!>0,"请先刷新当前模块。");
  if(req.event==="satisfied"||req.event==="unsatisfied"||req.event.startsWith("study")){
    check(typeof req.runId==="string"&&uuid.test(req.runId),"运行凭据无效。");
  }else check(req.runId===undefined);
  if(req.event==="load"||req.event==="forget")check(typeof req.moduleId==="string"&&uuid.test(req.moduleId));
  if(req.event==="dismiss"||req.event==="next")check(typeof req.suggestionId==="string"&&uuid.test(req.suggestionId));
  if(req.progressId!==undefined)check(req.event==="run"&&req.allowPartial===true&&typeof req.progressId==="string"&&uuid.test(req.progressId));
  if(req.allowPartial!==undefined)check(req.event==="run"&&typeof req.allowPartial==="boolean");
  if(req.effort!==undefined)check((req.event==="satisfied"||req.event==="unsatisfied")&&
    (req.effort==="easier"||req.effort==="same"||req.effort==="harder"));
  if(req.allowLocalModel!==undefined)check(typeof req.allowLocalModel==="boolean");
  if(req.goal!==undefined)check(typeof req.goal==="string"&&req.goal.length<=1000&&!req.goal.includes("\0"));
  if(req.source!==undefined)check(typeof req.source==="string"&&req.source.length<=65536&&!req.source.includes("\0"));
  if(req.board!==undefined)check(typeof req.board==="string"&&/^[a-z0-9_-]{1,86}$/i.test(req.board));
  if(req.active!==undefined)check(safeKey(req.active));
  if(req.cells!==undefined)check(Array.isArray(req.cells)&&req.cells.length<=32&&req.cells.every(safeKey));
  check(req.design===undefined||req.event==="revise");
  check(req.inputs===undefined&&req.rows===undefined||req.event==="run"||req.event==="precompute"&&req.rows===undefined);
}

export function compatible(out:DataType,input:DataType){
  if(out===input||input==="text")return true;
  if(input==="lines")return ["text","numbers","tasks","code","table"].includes(out);
  if(input==="numbers")return ["text","lines","number","table","chart"].includes(out);
  if(input==="table")return ["text","lines","chart"].includes(out);
  return false;
}

export const display=(type:DataType):View["type"]=>
  type==="table"||type==="chart"||type==="metrics"?type:type==="lines"||type==="tasks"?"list":"text";

export function definition(raw:Design,catalog:Catalog,version:number):Design{
  const ids=new Set<string>();
  const outputs=new Map<string,DataType>();
  const node=(record:{id:string;label:string},keys:string[])=>{
    check(plain(record)&&safeKey(record.id)&&!ids.has(record.id)&&label(record.label)&&
      Object.keys(record).every(k=>["id","label",...keys].includes(k)),"组件标识、名称或参数无效。");
    ids.add(record.id);
  };
  check(plain(raw)&&Object.keys(raw).every(k=>["title","summary","version","fields","steps","views","repeat"].includes(k))&&
    label(raw.title,80)&&label(raw.summary,400)&&(raw.repeat===undefined||typeof raw.repeat==="boolean")&&
    Array.isArray(raw.fields)&&raw.fields.length<=16&&Array.isArray(raw.steps)&&raw.steps.length>0&&raw.steps.length<=12&&
    Array.isArray(raw.views)&&raw.views.length>0&&raw.views.length<=12,"请检查名称、输入项、运行步骤与展示组件。");
  for(const field of raw.fields){
    node(field,["type","required","options"]);
    check(["text","textarea","number","date","select","checkbox"].includes(field.type)&&typeof field.required==="boolean");
    if(field.type==="select"){
      check(Array.isArray(field.options)&&field.options.length>0&&field.options.length<=24&&
        field.options.every(x=>label(x))&&new Set(field.options).size===field.options.length);
    }else check(field.options===undefined);
  }
  const fields=new Set(raw.fields.map(field=>field.id));
  const used=new Set<string>();
  for(const step of raw.steps){
    node(step,["op","from","columns"]);
    check(typeof step.op==="string"&&Array.isArray(step.from)&&step.from.length<=16);
    const adapter=catalog.get(step.op);
    check(supported(adapter),"有步骤已停用或不支持直接运行。请更换能力。");
    const inputs=ports(adapter.capability),many=step.op==="local.join",record=step.op==="local.record";
    if(step.columns!==undefined)check(["local.group","local.groupCount","local.column","local.order","local.orderDesc"].includes(step.op)&&
      Array.isArray(step.columns)&&step.columns.length===inputs.length-1&&step.columns.every(x=>label(x,32)),"请只绑定有效列名。");
    check(record?step.from.length>0&&step.from.every(x=>fields.has(x)):
      many?step.from.length>=2:step.from.length+(step.columns?.length??0)===inputs.length,"请按步骤的输入要求选择来源。");
    step.from.forEach((key,i)=>{
      check(fields.has(key)||outputs.has(key),"只能引用当前字段或前面步骤的结果。");
      if(outputs.has(key)&&!many)check(compatible(outputs.get(key)!,inputs[i].type),"前面步骤的输出类型与此步骤不匹配。");
      used.add(key);
    });
    outputs.set(step.id,adapter.capability.output);
  }
  if(raw.repeat)check(raw.steps.some(step=>step.op==="local.record")&&
    raw.steps.every(step=>step.op==="local.record"||step.from.every(id=>!fields.has(id))),
    "多条录入的字段须先汇成表格，再连接后续步骤。");
  for(const view of raw.views){
    node(view,["type","from"]);
    check(outputs.has(view.from)&&["text","list","metrics","table","chart"].includes(view.type),"请为输出组件选择有效步骤。");
    used.add(view.from);
  }
  check([...outputs.keys()].every(k=>used.has(k)),"请展示或连接每一步的输出。");
  check([...fields].every(k=>used.has(k)),"请连接输入字段，或移除未使用的字段。");
  return structuredClone({...raw,version});
}

function input(field:Field,value:unknown){
  check(typeof value==="string"&&value.length<=65536&&!value.includes("\0"),"输入过长或含无效字符。");
  if(!value.trim()){check(!field.required,"请补全必填项。");return ""}
  if(field.type==="number")check(Number.isFinite(Number(value))&&/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value.trim()),"请填写有效数值。");
  if(field.type==="date")check(/^\d{4}-\d{2}-\d{2}$/.test(value)&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString().startsWith(value),"请检查日期。");
  if(field.type==="checkbox")check(value==="true"||value==="false");
  if(field.type==="select")check(field.options?.includes(value));
  return value;
}
export function values(design:Design,req:Request){
  check(!req.rows||design.repeat&&Array.isArray(req.rows)&&req.rows.length<=500);
  const rows=req.rows?.length?req.rows:[req.inputs??{}];
  const allowed=new Set(design.fields.map(f=>f.id));
  let size=0;
  return rows.map(row=>{
    check(plain(row)&&Object.keys(row).every(k=>allowed.has(k)),"输入与当前版本不一致。");
    return Object.fromEntries(design.fields.map(field=>{
      const value=input(field,row[field.id]??"");
      size+=value.length;
      check(size<=120000,"请分批处理。");
      return [field.id,value];
    })) as Record<string,string>;
  });
}
