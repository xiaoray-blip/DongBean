import type {Capability,Design,Reply,Request} from "./contract";
import {check,ValidationError} from "../protocol";
import {definition,supported,values,type Catalog} from "./schema";
import {table,parseTable} from "./tabular";
import type {ResultCache} from "../cycle/cache";
import {independentViews,trustedStep} from "../cycle/delivery";
import {DeliveryPause} from "../cycle/window";
import {viewProblem} from "./views";
import {BindingChanged} from "./hostBinding";
import {bindTurn} from "../cycle/command";

type Hooks={
  signal:AbortSignal;guard:()=>void;observed:(cap:Capability,success:boolean)=>void;
  cache?:ResultCache;reused?:()=>void;partial?:(checked:Complete)=>void;
  progress?:(checked:Complete)=>void;
  window?:import("../cycle/window").ExecutionWindow;
};
export type Complete=Required<Pick<Reply,"checks"|"outputs">>&{verified:true};
export class ViewMismatch extends Error {}

// Bind the validated design, current input and live adapters before scheduling.
// A prediction affects time allocation only. Each step still rechecks the
// branch, host, result and delivery contract under the live guard.
export function bindExecution(design:Design,input:Request,catalog:Catalog,cache?:ResultCache){
  const request=structuredClone(input);
  const d=definition(design,catalog,design.version);
  const bindings=Array.from(new Set(d.steps.map(step=>step.op)),id=>{
    const adapter=catalog.get(id)!;
    const {run,verify}=adapter;
    const signature=JSON.stringify(adapter.capability);
    return ()=>{
      if(catalog.get(id)!==adapter||adapter.run!==run||adapter.verify!==verify||
         JSON.stringify(adapter.capability)!==signature)throw new BindingChanged();
    };
  });
  const source=values(d,request);
  const hits=new Set<string>();
  const matched=cache?.matching(d,request,catalog,source[0],hits)??0;
  const validate=(host:Hooks)=>{
    host.signal.throwIfAborted();
    for(const valid of bindings)valid();
  };
  // Freeze the turn's order, capabilities and recipient together. Issuing
  // is side-effect free and cannot mint two commands from the same lookup.
  let issued=false;
  const issue=(inputHooks:Hooks)=>{
    check(!issued,"本次指令已生成。");
    issued=true;
    const host={...inputHooks};
    const guard=()=>{host.guard();validate(host)};
    // Planning has no host effects. Recheck the frozen identities here
    // and at invocation; run() owns the live host guard around every step.
    validate(host);
    const plan=host.progress&&host.window?
      host.window.choose(d,request,catalog,source[0],hits):d;
    const hooks={...host,guard};
    return bindTurn({family:"platform",scope:"module",revision:d.version,epoch:0},()=>validate(host),async()=>{
      const result=await run(plan,source,request,catalog,hooks,d);
      if(plan===d)return result;
      const order=new Map(d.steps.map((step,i)=>[step.id,i]));
      result.checks.sort((a,b)=>order.get(a.id)!-order.get(b.id)!);
      result.outputs=Object.fromEntries(d.steps.map(step=>[step.id,result.outputs[step.id]]));
      return result;
    });
  };
  return Object.freeze({matched,issue,run:async(host:Hooks)=>issue(host).invoke()});
}

export async function execute(design:Design,request:Request,catalog:Catalog,hooks:Hooks):Promise<Complete>{
  return bindExecution(design,request,catalog).run(hooks);
}

async function run(d:Design,source:ReturnType<typeof values>,request:Request,catalog:Catalog,hooks:Hooks,declared:Design):Promise<Complete>{
  const outputs:Record<string,string>={},checks:Complete["checks"]=[];
  const reuse=hooks.cache?.begin(d,request);
  const successes:Capability[]|undefined=request.allowPartial===true?[]:undefined;
  let partial=successes?hooks.partial:undefined;
  let bytes=0;
  for(const step of d.steps){
    hooks.guard();
    const adapter=catalog.get(step.op);
    check(supported(adapter),"能力已变更，请刷新。");
    if(partial&&!trustedStep(step,adapter))partial=undefined;
    const cap=adapter.capability;
    const list=step.from.map(key=>outputs[key]??source[0][key]);
    if(step.columns)list.push(...step.columns);
    const record=step.op==="local.record";
    const slot=reuse?.lookup(step,adapter,list);
    if(hooks.window){
      hooks.signal.throwIfAborted();
      hooks.window.before(d,request,catalog,step,checks,outputs,slot?.text!==undefined);
      if(hooks.progress){
        const ready=hooks.window.stage(d,request,catalog,checks,outputs);
        if(ready){
          hooks.guard();
          hooks.progress(ready);
        }
        // Copying the view and notifying the host can themselves spend the
        // remaining budget. A suppressed late stage can be just as expensive.
        hooks.signal.throwIfAborted();
        hooks.guard();
        hooks.window.before(d,request,catalog,step,checks,outputs,slot?.text!==undefined);
      }
    }
    let text:string;
    // Guards and third-party verifier exceptions are never evidence that
    // just one result failed validation. A verifier must explicitly reject.
    let phase:"run"|"guard"|"output"|"verify"|"limit"="run";
    try{
      if(record){
        const fields=step.from.map(key=>d.fields.find(f=>f.id===key)!.label);
        const rows=source.map(row=>step.from.map(key=>row[key]));
        text=table([fields,...rows]);
        check(new Set(fields).size===fields.length&&text.split("\n").length===rows.length+1&&
          rows.every(row=>row.some(value=>value.trim())),"每条记录需要实际内容，列名不能重复。");
      }else{
        const invoke=(signal:AbortSignal,confirming?:import("../cycle/commit").Confirming)=>adapter.run!([...list],signal,confirming);
        text=await (slot?.text??(hooks.window&&cap.permission==="sandbox"?
          hooks.window.invoke(hooks.signal,d.steps.length-checks.length,invoke):invoke(hooks.signal)));
      }
      phase="guard";
      hooks.guard();
      phase="output";
      check(typeof text==="string"&&!!text.trim()&&text.length<=140000&&!text.includes("\0"),"请检查材料规模或格式。");
      if(adapter.verify){
        phase="verify";
        const passed=adapter.verify(text,list);
        if(passed===false)phase="output";
        check(passed,"该步骤的结果未通过验证。");
        phase="output";
      }
      if(cap.output==="chart")check(parseTable(text).slice(1).every(row=>row.slice(1).every(v=>Number.isFinite(Number(v)))));
      if(cap.output==="metrics")check(text.split("\n").every(row=>Number.isFinite(Number(row.split(" ").at(-1)))));
      phase="limit";
      bytes+=text.length;
      check(bytes<=500000,"结果总量过大，请分批处理。");
    }catch(error){
      hooks.guard();
      if(error instanceof DeliveryPause||error instanceof BindingChanged)throw error;
      if(error instanceof Error&&/取消|未获授权|权限已撤回/.test(error.message))throw Error("本次操作已取消。");
      hooks.observed(cap,false);
      if(partial&&!hooks.signal.aborted&&error instanceof ValidationError&&(phase==="run"||phase==="output")){
        const checked=independentViews(d,request,catalog,step,checks,outputs);
        if(checked){
          hooks.guard();
          if(!hooks.signal.aborted)partial(checked);
        }
      }
      // Never echo provider, file system, source, sandbox or worker messages.
      const detail=cap.id.startsWith("local.")&&error instanceof Error&&
        /^[\p{Script=Han}，。、0-9 ]{2,100}$/u.test(error.message)?error.message:"请核对输入、权限与来源。";
      throw Error("第 "+(declared.steps.indexOf(step)+1)+" 步未完成。"+detail);
    }
    slot?.accept(text);
    if(slot?.text!==undefined)hooks.reused?.();
    outputs[step.id]=text;
    checks.push({id:step.id,label:cap.label,verified:true});
    if(successes)successes.push(cap);
    else hooks.observed(cap,true);
  }
  const problem=viewProblem(d,outputs);
  if(problem){
    if(partial&&!hooks.signal.aborted){
      const bad=d.steps.filter(step=>{
        const views=d.views.filter(view=>view.from===step.id);
        return views.length&&viewProblem({...d,views},outputs);
      });
      const checked=independentViews(d,request,catalog,bad,checks,outputs);
      if(checked){
        hooks.guard();
        if(!hooks.signal.aborted)partial(checked);
      }
    }
    throw new ViewMismatch(problem);
  }
  if(successes)for(const cap of successes)hooks.observed(cap,true);
  if(request.event==="precompute")hooks.guard();
  reuse?.commit();
  return {verified:true,checks,outputs};
}
