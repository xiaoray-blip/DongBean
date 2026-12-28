import type {WorldSnapshot,WorldTask} from "../worldNeeds";
import type {Memory} from "./access";

type Row=Record<string,unknown>;
type Position={task:WorldTask;stamp:string};
type Path=Position&{following?:Position};
type Leg={key:string;cell:string;kind:string;done:boolean;task:WorldTask};
const projected=new WeakMap<WorldSnapshot,Path>();
const id=(s:unknown):s is string=>typeof s==="string"&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(s);
const row=(x:unknown):x is Row=>!!x&&typeof x==="object"&&!Array.isArray(x);

// Do not guess order from the deduplicated home tools. Check two independent
// projections of the active plan. Only opaque IDs, known categories and
// completion flags distinguish this bounded in-memory revision.
export function projectPath(snapshot:WorldSnapshot,plan:Row,current:Row,level:number,
  resolve:(step:Row)=>WorldTask|undefined){
  const {board}=snapshot,{steps,next}=plan;
  if(!id(board)||!id(plan.id)||plan.board!==board||current.plan!==plan.id||current.board!==board||
     !Array.isArray(steps)||steps.length<2||steps.length>12||steps.length!==plan.total||current.total!==plan.total||
     !row(next)||!row(current.next)||current.next.key!==next.key||current.next.cell!==next.cell)return;
  const legs:Leg[]=[],keys=new Set<string>();
  for(const item of steps){
    if(!row(item)||!id(item.key)||!id(item.cell)||keys.has(item.key)||typeof item.kind!=="string"||
       typeof item.done!=="boolean")return;
    const task=resolve(item);
    if(!task)return;
    keys.add(item.key);
    legs.push({key:item.key,cell:item.cell,kind:item.kind,task,done:item.done});
  }
  const at=legs.findIndex(step=>step.key===next.key);
  if(at<0||legs[at].done||next.done!==false||next.kind!==legs[at].kind||next.cell!==legs[at].cell||
     plan.completed!==current.completed||plan.completed!==legs.filter(step=>step.done).length||
     snapshot.plan?.[0]!==legs[at].task)return;

  const position=(i:number):Position=>({task:legs[i].task,
    stamp:JSON.stringify([board,plan.id,level,i,legs.map(s=>[s.key,s.cell,s.kind,s.done])])});
  const path:Path=position(at);
  // Match finishStep: take the next unfinished leg, wrapping once. If
  // it needs the same category the ordinary current preview already covers it.
  legs[at].done=true;
  const tail=legs.findIndex((s,i)=>i>at&&!s.done);
  const following=tail<0?legs.findIndex(s=>!s.done):tail;
  if(following>=0&&legs[following].task!==path.task)path.following=position(following);
  projected.set(snapshot,path);
}

export type ForecastScope={path:Path;allowed:(task:WorldTask)=>boolean};
export function forecastScope(snapshot:WorldSnapshot,memory:Memory,muted?:ReadonlySet<WorldTask>):ForecastScope|undefined{
  const path=projected.get(snapshot);
  if(!path||snapshot.quiet||!memory.enabled||memory.resume||memory.preferredService)return;
  const declined=new Set<WorldTask>(memory.items.filter(r=>r.negative>0).map(r=>r.service));
  const allowed=(task:WorldTask)=>!muted?.has(task)&&!declined.has(task);
  if(allowed(path.task))return {path,allowed};
}
