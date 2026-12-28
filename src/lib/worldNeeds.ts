import type {ServiceKind} from "./serviceIntent";
import {projectPath} from "./service/flowForecast";

export type WorldTask=ServiceKind|"board";
export type WorldSnapshot={
  board?:string;
  plan?:WorldTask[];
  suggestion?:WorldTask;
  quiet?:boolean;
};
type WorldMemory={
  enabled:boolean;
  preferredService?:ServiceKind;
  resume?:ServiceKind;
  items?:ReadonlyArray<{service:ServiceKind;positive:number;negative:number;confidence:number}>;
};
type Options={
  snapshot?:WorldSnapshot;
  memory?:WorldMemory;
  selected?:readonly WorldTask[];
  manual?:readonly WorldTask[];
  quiet?:boolean;
  allowBoard?:boolean;
};
type WorldView<T extends WorldTask>={tools:T[];priority?:T;board?:string;reason?:string};

// Only locally implemented, inert destinations. No inference from titles,
// subjects, user text, resource names, or a suggested external operation.
const cells=new Map<string,WorldTask>([
  ["library","study"],["pad","study"],["data","compare"],["player","media"],
  ["forge","create"],["board","board"],["timer","focus"]
]);
const apps=new Map<string,WorldTask>([
  ["study","study"],["media","media"],["physics","compare"],["studio","board"]
]);
const supported=new Set<WorldTask>(["study","compare","media","create","focus","board"]);
const validId=(id:unknown):id is string=>typeof id==="string"&&/^[a-zA-Z0-9_-]{1,86}$/.test(id)&&!Object.hasOwn(Object.prototype,id);
const rows=(value:unknown):unknown[]=>Array.isArray(value)?value.slice(0,128):[];
const record=(value:unknown):Record<string,unknown>=>
  value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
function task(map:Map<string,WorldTask>,key:unknown){
  return typeof key==="string"?map.get(key):undefined;
}
function unique(values:readonly unknown[]):WorldTask[]{
  return [...new Set(values.filter((v):v is WorldTask=>supported.has(v as WorldTask)))];
}

// Match a concrete, unlocked board. Ignore template flows without a linked
// board, even when a blank profile ships with examples and default shortcuts.
export function projectWorldNeeds(statusData:unknown,contextData:unknown,spaceData:unknown):WorldSnapshot{
  const status=record(statusData),context=record(contextData),scene=record(spaceData);
  const space=record(scene.space),journey=record(context.journey);
  if(status.quiet||context.quiet||journey.quiet||record(context.experience).quiet)return {quiet:true};
  const snapshot:WorldSnapshot={};
  const current=record(context.current);
  if(Object.hasOwn(scene,"space")&&(scene.space===null||Array.isArray(space.locked))){
    const unlocked=rows(status.boards).map(record).filter(b=>validId(b.id)&&!rows(space.locked).includes(b.id));
    const exists=(id:unknown)=>validId(id)&&unlocked.some(b=>b.id===id);
    const slot=record(status.slot).id;
    const plans=rows(status.plans).map(record).filter(p=>exists(p.board));
    const moments=rows(record(status.day).moments).map(m=>record(m).id);
    const active=record(journey.round).explicit===true?journey.board:undefined;
    const candidates=[active,slot??current.board,space.current,scene.last,...moments,...plans.map(p=>p.board)];
    const board=candidates.find(id=>exists(id));
    if(validId(board)){
      snapshot.board=board;
      const plan=plans.find(p=>p.board===board);
      const stepTask=(step:Record<string,unknown>)=>step.kind===undefined
        ?task(apps,record(step.app).id):task(cells,step.kind);
      const live=current.board===board&&current.plan===plan?.id?record(current.next):{};
      const next=(plan&&stepTask(record(plan.next)))??task(apps,live.app);
      // A plan's explicit steps outrank any incidental companion panels.
      const planned=plan?rows(plan.steps).map(record).filter(step=>!step.done).map(stepTask)
        :rows(unlocked.find(b=>b.id===board)?.cells).map(kind=>task(cells,kind));
      snapshot.plan=unique([next,...planned]);
      // Suggestions may use a looser partial snapshot. A transition needs
      // one unlocked, current flow and affirmative consent in both views.
      if(status.learn===true&&context.enabled===true&&typeof status.level==="number"&&
         Number.isInteger(status.level)&&status.level>=2&&status.level<=5&&status.level===context.level&&
         slot===board&&space.current===board&&Array.isArray(space.locked)&&space.locked.length<=128&&
         Array.isArray(status.boards)&&status.boards.length<=128&&Array.isArray(status.plans)&&status.plans.length<=128&&
         unlocked.filter(b=>b.id===board).length===1&&plan&&plans.filter(p=>p.board===board).length===1)
        projectPath(snapshot,plan,current,status.level,stepTask);
    }
  }
  if(status.learn===true&&context.enabled===true&&Number(context.level)>=2&&Number(status.level)>=2){
    for(const item of rows(context.suggestions).map(record)){
      if(item.retryBoard||typeof item.confidence!=="number"||!Number.isFinite(item.confidence)||item.confidence<60)continue;
      const pick=item.kind==="study"?"study":item.kind==="tool"?"create":
        item.kind==="plan"||item.kind==="design"?rows(item.apps).map(a=>task(apps,a)).find(Boolean):undefined;
      if(pick){snapshot.suggestion=pick;break}
    }
  }
  return snapshot;
}

// A home refresh must never consume a turn, replace an interview, apply a
// suggestion, register an event or execute a service. The host owns consent.
export async function readWorldNeeds(invoke:(op:string)=>Promise<unknown>,required=false):Promise<WorldSnapshot>{
  // Missing state cannot authorize resource collection. An optional home
  // suggestion may still choose the existing anonymous empty projection.
  const missing=():WorldSnapshot=>required?{quiet:true}:{};
  const absent=(value:unknown)=>!value||required&&(typeof value!=="object"||Array.isArray(value));
  try{
    // The desktop bridge permits a single outstanding operation. Stop here on
    // cancellation instead of issuing another request into the next session.
    const status=await invoke("status");
    if(absent(status))return missing();
    if(record(status).quiet)return {quiet:true};
    const context=await invoke("needContext");
    if(absent(context))return missing();
    if(record(context).quiet)return {quiet:true};
    const scene=await invoke("spaceRead");
    if(absent(scene))return missing();
    return record(scene).quiet?{quiet:true}:projectWorldNeeds(status,context,scene);
  }catch{return missing()}
}

export function worldNeeds(input:Options&{allowBoard:false}):WorldView<ServiceKind>;
export function worldNeeds(input?:Options):WorldView<WorldTask>;
export function worldNeeds(input:Options={}):WorldView<WorldTask>{
  const {snapshot={},memory,manual}=input;
  const allowed=(value:WorldTask)=>input.allowBoard!==false||value!=="board";
  const fixed=manual===undefined?undefined:unique(manual).filter(allowed);
  const selected=unique(input.selected??[]).filter(allowed);
  if(input.quiet||snapshot.quiet)return {tools:fixed??selected};
  const board=validId(snapshot.board)?snapshot.board:undefined;
  const learned=memory?.enabled?memory:undefined;
  const evidence=learned?.items??[];
  const muted=new Set(evidence.filter(row=>row.negative>0).map(row=>row.service));
  const available=(value:WorldTask)=>allowed(value)&&(value==="board"||!muted.has(value));
  const plan=unique(board?snapshot.plan??[]:[]).filter(available);
  const stable:WorldTask[]=evidence.filter(row=>row.positive>=2&&row.confidence>=.6).map(row=>row.service);
  const anticipated=unique([learned?.resume,...plan,learned?.preferredService,snapshot.suggestion,...stable]).filter(available);
  // Explicit curation (including choosing an empty room) always wins.
  // Direct actions do not by themselves count as positive learning evidence.
  const tools=fixed??unique([...selected,...anticipated]);
  const priority=anticipated.find(kind=>tools.includes(kind));
  const reason=!priority?undefined:priority===learned?.resume?"已固定":
    plan.includes(priority)?"接着上次的安排":stable.includes(priority)?"沿用常用方式":"按你的偏好";
  return {tools,...(priority?{priority,reason}:{}),...(board?{board}:{})};
}
