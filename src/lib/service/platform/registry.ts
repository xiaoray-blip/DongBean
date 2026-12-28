import {previewable} from "../cycle/previewable";
import {protect,publicCapability} from "./hostBinding";
import { capabilities39, capability39 } from "../../capabilities39";
import { benchV2 } from "../../labBench";
import { playV2 } from "../../playV2";
import { checkClaims } from "../../growthV2";
import type { Host } from "../access";
import { check } from "../protocol";
import type { Adapter, Capability, Design, ModuleRef, Port } from "./contract";
import { builtins } from "./builtins";

type Context={board?:string;signal:AbortSignal;confirming?:import("../cycle/commit").Confirming};

// The desktop host provides these closures. No operation name or execution
// method is taken from renderer JSON, an imported program or a model.
export type PlatformHost={
  inventory?:(context:Context)=>Promise<Capability[]>;
  run?:(id:string,values:string[],context:Context)=>Promise<string>;
  list?:()=>Promise<ModuleRef[]>;
  save?:(design:Design,signal?:AbortSignal,confirming?:import("../cycle/commit").Confirming)=>Promise<ModuleRef>;
  load?:(id:string)=>Promise<Design>;
  forget?:(id:string,signal?:AbortSignal,confirming?:import("../cycle/commit").Confirming)=>Promise<boolean>;
  propose?:(goal:string,catalog:Capability[],signal:AbortSignal,hint?:{sequence:number;prepare:boolean},
    confirming?:()=>()=>void)=>Promise<unknown>;
};

const number=(raw:string)=>{
  check(raw.trim()&&Number.isFinite(Number(raw)),"需要填写有效数字。");
  return Number(raw);
};
function nativeAdapters():Adapter[]{
  const local=(id:string,op:string,label:string,description:string,ports:Port[],run:(input:string[])=>string):Adapter=>({
    capability:{id:"local."+id,op,label,description,domain:capabilities39[op].domain,
      available:true,permission:"local",ports,input:ports[0].type,output:"text"},
    run(values,signal){
      signal.throwIfAborted();
      check(values.length===ports.length&&values.every(x=>typeof x==="string"&&x.trim()&&x.length<=30000));
      return run(values);
    },
    verify:(text,values)=>text.length>0&&run(values)===text
  });
  return [
    local("fit","bench","直线拟合","每行两个数，计算最小二乘回归直线和拟合误差。",
      [{label:"横纵坐标",type:"table"}],([data])=>benchV2({kind:"fit",data}).summary),
    local("trajectory","bench","模拟抛体轨迹","根据初速度、角度、重力和阻力求射程、最高点和飞行时间。",
      ["初速度（米每秒）","角度（度）","重力加速度","阻力系数"].map(label=>({label,type:"number"})),
      ([speed,angle,gravity,drag])=>benchV2({kind:"trajectory",speed:number(speed),angle:number(angle),
        gravity:number(gravity),drag:number(drag)}).summary),
    local("replay","play","四子连珠复盘","按 1 到 7 的列号重放对局，检查是否胜出并给出下一手建议。",
      [{label:"按顺序落子的列号",type:"numbers"}],([moves])=>
        playV2(moves.trim().split(/[\s,，、]+/u).map(number),"hint").summary),
    local("claims","study","核查文中数字","对照草稿与参考资料，查找未出现的数值。只核查数字是否出现。",
      [{label:"待核对草稿",type:"text"},{label:"参考资料",type:"text"}],([draft,text])=>{
        const {ledger,missing}=checkClaims(draft,[{tag:"S1",id:"1",name:"参考资料",start:0,text}]);
        check(ledger.length>0,"草稿中没有可供核对的数字。");
        return "已核对 "+ledger.length+" 个不同数值（最多 80 个）。"+
          (missing.length?"资料中未找到 "+missing.join("、")+"。":"资料中均有出现。");
      })
  ];
}

// Only the bundled, input-only transforms below can participate in reuse.
// Keep their implementation identities stable across fresh catalogs, while
// isolating each catalog's editable metadata. No host descriptor can opt in.
const templates=builtins();
const approved=new WeakMap<Adapter,Adapter>();
function bundledAdapters():Adapter[]{
  return templates.map(template=>{
    const adapter={...template,capability:structuredClone(template.capability)};
    if(previewable(template.capability.id))approved.set(adapter,template);
    return adapter;
  });
}

// The preparation and experiment workers can never enumerate host tools.
export function localTransforms(){
  return new Map(bundledAdapters().filter(a=>pureImplementation(a)).map(a=>[a.capability.id,a]));
}

export function pureImplementation(adapter:Adapter){
  const template=approved.get(adapter),cap=adapter.capability;
  if(template&&template.run===adapter.run&&cap.available&&cap.permission==="local"&&
     cap.id===template.capability.id&&cap.op===template.capability.op&&
     cap.input===template.capability.input&&cap.output===template.capability.output)return template.run;
}

// Catalog membership is descriptive. Every runnable entry requires a real,
// typed adapter. Unknown new capabilities appear without execution rights.
function reference(op:string):Adapter{
  const {domain,kind,label}=capabilities39[op];
  const hidden=kind==="approval"||kind==="background"||["backup","restore","train","selectModel","unlock"].includes(op);
  const note=hidden?"仅由原宿主调度或核准。":kind==="observe"?"需在原任务中读取，避免引入无关资料。":
    kind==="control"?"由本人在对应设置或任务中操作。":"需回到原任务选择参数并按原流程授权。";
  return {capability:{id:"engine."+op,op,label,domain,input:"none",output:"none",
    permission:hidden?"unavailable":"confirm",available:false,description:note}};
}

export async function registry(host:Host,context:Context):Promise<Adapter[]>{
  context.signal.throwIfAborted();
  host.guard();
  const result=[...bundledAdapters(),...nativeAdapters()];
  const ids=new Set(result.map(a=>a.capability.id));
  check(ids.size===result.length,"能力编号重复。");
  const bridge=host.platform;
  if(!host.blocked()&&bridge?.inventory&&bridge.run){
    const inventory=bridge.inventory,invoke=bridge.run;
    const rows=await bridge.inventory(context);
    context.signal.throwIfAborted();host.guard();
    const current=()=>host.platform===bridge&&bridge.run===invoke&&bridge.inventory===inventory;
    check(!host.blocked()&&current()&&Array.isArray(rows)&&rows.length<=256);
    for(const source of rows){
      const cap=publicCapability(source);
      const meta=capability39(cap.op);
      check(meta&&meta.domain===cap.domain&&!ids.has(cap.id)&&/^host\.[a-zA-Z0-9._:-]{1,92}$/.test(cap.id));
      ids.add(cap.id);
      const callable=cap.available&&cap.permission==="sandbox"&&["action","observe"].includes(meta.kind);
      if(!callable){
        result.push({capability:{...cap,available:false}});continue;
      }
      const key=cap.id,signature=JSON.stringify(cap);
      const adapter:Adapter={capability:cap,async run(values,signal,confirming){
        const live=AbortSignal.any([context.signal,signal]);
        live.throwIfAborted();host.guard();check(!host.blocked());guard();
        const value=await invoke.call(bridge,key,[...values],{board:context.board,signal:live,confirming});
        live.throwIfAborted();host.guard();check(!host.blocked());guard();
        return value;
      },verify:out=>typeof out==="string"&&!!out.trim()&&out.length<=48000};
      const guard=protect(adapter,()=>current()&&JSON.stringify(publicCapability(source))===signature&&
        JSON.stringify(cap)===signature);
      result.push(adapter);
    }
  }
  const implemented=new Set(result.filter(a=>a.run&&a.capability.available).map(a=>a.capability.op));
  for(const op of Object.keys(capabilities39))if(!implemented.has(op))result.push(reference(op));
  return result;
}
