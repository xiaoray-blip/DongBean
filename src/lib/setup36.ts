import {canvasModes22,parseCanvas22,type CanvasKind22} from "./canvas22";
import {blankPersonal,isTime,moment,today,secrets,type Topic} from "./dayV2";
import type {inspectBundle} from "./environment22";
import {readIdentity,type Identity} from "./identity";
import {addRevision,arrange,boardFrom,kinds,newCell,type Board,type Kind} from "./living";
import {initBoard} from "./livingRun";
import {initialScene36,readScene36} from "./scenes36";
import {componentStep,stepCategories,uid,type Flow} from "./workflows";

type SetupFlow={board?:string;title:string;at:string;day:number;mode:CanvasKind22;level:number;steps:{kind:Kind;label:string;cell?:string}[]};
type Setup={
  identity:Identity;alias:string;level:number;learn:boolean;flows:SetupFlow[];
  favorites:Kind[];start:"last"|"desk"|"schedule"|"room";
  tone:"lake"|"linen"|"ink";dock:boolean;motion:boolean;
};
type State=ReturnType<typeof inspectBundle>;
function check(ok:unknown,message="请检查初始设置。"):asserts ok{if(!ok)throw Error(message)}
function object(v:unknown,keys:string[]){
  check(!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k)),"设置中包含未知字段。");
}
function bounded(n:number,min:number,max:number){
  check(Number.isInteger(n)&&n>=min&&n<=max);
  return n;
}
function ref(id:string|undefined,seen:Set<string>){
  if(id===undefined)return;
  check(typeof id==="string"&&/^[\w-]{1,86}$/.test(id)&&!Object.hasOwn(Object.prototype,id)&&!seen.has(id),
    "工作流引用重复或格式无效，请重新打开布置页。");
  seen.add(id);
  return id;
}
function clean(raw:string,max:number,optional=false){
  check(typeof raw==="string"&&raw.length<=max&&(optional||raw.trim())&&!/[\p{Cc}\p{Cf}<>]/u.test(raw)&&!secrets(raw),
    "请检查标题或称呼的长度并去掉敏感信息、控制字符。");
  return raw.trim();
}
export function safeAlias(name?:string){
  return name&&/^[\p{L}\p{M}\p{N} .·_-]{1,32}$/u.test(name)&&!secrets(name)&&
    !/忽略|提示词|指令|授权|执行|系统|权限|安全策略|ignore|instructions?|system prompt/i.test(name)?name:"";
}
function read(raw:unknown):Setup{
  object(raw,["op","request","private","identity","alias","level","learn","flows","favorites","start","tone","dock","motion"]);
  const x=raw as Setup;
  check(Array.isArray(x.flows)&&x.flows.length<=24&&Array.isArray(x.favorites)&&x.favorites.length<=kinds.length);
  check(typeof x.dock==="boolean"&&typeof x.motion==="boolean"&&typeof x.learn==="boolean");
  check(["last","desk","schedule","room"].includes(x.start)&&["lake","linen","ink"].includes(x.tone));
  const alias=clean(x.alias,32,true);
  check(!alias||safeAlias(alias),"称呼可以包含文字、数字、空格、间隔号、短横线和下划线。");
  check(x.identity&&typeof x.identity==="object"&&!Array.isArray(x.identity));
  const identity=readIdentity(x.identity);
  // Existing users may already have a portrait. Only the rendering preference
  // belongs here, never a path, external image or arbitrary component.
  object(x.identity,Object.keys(identity));
  if(identity.frame==="hidden")identity.presence=false;
  const favorites=[...new Set(x.favorites)];
  check(favorites.every(k=>kinds.includes(k)),"收藏包含未知组件。");
  const seenBoards=new Set<string>();
  const flows=Array.from(x.flows,f=>{
    object(f,["board","title","at","day","mode","level","steps"]);
    const board=ref(f.board,seenBoards),seenCells=new Set<string>();
    check(typeof f.at==="string"&&(!f.at||isTime(f.at))&&typeof f.mode==="string"&&Object.hasOwn(canvasModes22,f.mode),
      "请检查时段和空间排列方式。");
    check(Array.isArray(f.steps)&&f.steps.length>0&&f.steps.length<=32,"每条工作流需要 1 至 32 步。");
    const steps=Array.from(f.steps,s=>{
      object(s,["kind","label","cell"]);
      check(kinds.includes(s.kind),"工作流包含未知组件。");
      const cell=ref(s.cell,seenCells);
      check(!cell||board,"新工作流不能引用已有空间的组件。");
      return {kind:s.kind,label:clean(s.label,34),...(cell?{cell}:{})};
    });
    return {title:clean(f.title,42),at:f.at,day:bounded(f.day,0,4),mode:f.mode,level:bounded(f.level,-1,5),steps,...(board?{board}:{})};
  });
  return {identity,alias,level:bounded(x.level,0,5),learn:x.learn,flows,favorites,start:x.start,
    tone:x.tone,dock:x.dock,motion:x.motion};
}
const themes={lake:"pine",ink:"ink",linen:"clay"} as const;
const topic:Record<Kind,Topic>={
  pad:"work",todo:"life",dev:"code",terminal:"code",data:"papers",record:"papers",game:"game",board:"art",
  player:"media",library:"read",web:"browse",records:"work",life:"life",launch:"other",talk:"other",forge:"code"
};
function updateFlow(f:SetupFlow,board:Board,flow:Flow){
  const d=board.design;
  const cells=d.cells.slice();
  const steps=f.steps.map(s=>{
    const item=s.cell?d.cells.find(c=>c.id===s.cell):newCell(s.kind,s.label);
    check(item&&item.kind===s.kind,"组件已变更或不属于这个空间。更换工具请添加新组件。");
    const prior=flow.steps.find(x=>x.cell===item.id);
    check(!prior||prior.kind===item.kind,"组件与原步骤类型不一致。");
    if(!s.cell)cells.push(item);
    else if(prior?.label!==s.label&&item.title!==s.label)cells[cells.indexOf(item)]={...item,title:s.label};
    const updated=componentStep(item.kind,s.label,item.id);
    return prior?{...updated,key:prior.key,done:prior.done}:updated;
  });
  check(cells.length<=160,"保留原有组件后将超过 160 个。请先整理这个空间，已有内容原样保留。");
  // Keep the canvas order independent of the workflow order. Removing a step
  // only detaches it from the plan, never from the user's workspace.
  const canvas=parseCanvas22(d.canvas||"");
  const changed=f.title!==d.title||canvas.kind!==f.mode||cells.length!==d.cells.length||cells.some((c,i)=>c!==d.cells[i]);
  const edited=changed?initBoard(addRevision(board,{...d,title:f.title,goal:d.goal===d.title?f.title:d.goal,cells,
    canvas:canvas.kind===f.mode?d.canvas:JSON.stringify({...canvas,kind:f.mode})},"调整工作流")):board;
  const resume=steps.find(s=>s.key===flow.resume&&!s.done)?.key;
  return {board:edited,flow:{...flow,name:f.title,steps,resume}};
}
function merge<T extends {id:string}>(current:T[],updates:T[],append=false){
  const byId=new Map(updates.map(item=>[item.id,item]));
  const previous=current.map(item=>byId.get(item.id)??item);
  const added=updates.filter(item=>!current.some(x=>x.id===item.id));
  return append?[...previous,...added]:[...added,...previous];
}
// Build the entire change off-state. No generated program, guest URL, OS action,
// model inference, microphone request or permission is executed by this operation.
export function prepareSetup36(current:State,raw:unknown,at:number){
  const preview=read(raw);
  const {world:w,shelf,archive}=current;
  const personal=w.personal??blankPersonal(),before=shelf.workspace!;
  const n=preview.flows.filter(f=>!f.board).length;
  const newMoments=preview.flows.filter(f=>!f.board||!personal.moments.some(m=>m.id===f.board)).length;
  check(personal.moments.length+newMoments<=24&&(!n||(w.boards.length+n<=48&&shelf.flows.length+n<=60)),
    "空间或日程已满，请减少本次工作流。已有内容原样保留。");
  const changes=preview.flows.map(f=>{
    if(f.board){
      const board=w.boards.find(b=>b.id===f.board);
      const plans=shelf.flows.filter(plan=>plan.board===f.board);
      check(board&&plans.length===1&&personal.moments.filter(m=>m.id===board.id).length<=1,
        "找不到唯一对应的工作流空间，请重新打开布置页。");
      check(!w.scene36?.locked.includes(board.id),"请先解锁要修改的空间。");
      return updateFlow(f,board,plans[0]);
    }
    const cells=arrange(f.steps.map(s=>newCell(s.kind,s.label)),1);
    const canvas=JSON.stringify({...parseCanvas22(""),kind:f.mode,active:cells[0].id});
    const board=initBoard(boardFrom({title:f.title,goal:f.title,cells,canvas,at,label:"初次布置",
      style:themes[preview.tone],steps:[]}));
    const flow:Flow={id:uid(),board:board.id,name:f.title,area:"work",
      steps:cells.map((c,j)=>componentStep(c.kind,f.steps[j].label,c.id))};
    return {board,flow};
  });
  const boards=changes.map(x=>x.board),flows=changes.map(x=>x.flow);
  const moments=boards.map((b,i)=>{
    const f=preview.flows[i];
    const old=personal.moments.find(m=>m.id===b.id);
    const date=old&&old.day===f.day&&old.at===f.at?old.date:today(new Date(at));
    return {...moment(topic[f.steps[0].kind],f.at,f.day),title:f.title,id:b.id,level:f.level,date};
  });
  const previous=w.scene36??initialScene36();
  const scene36=readScene36({...previous,first:false,current:boards[0]?.id??previous.current,
    focus:boards.length&&boards[0].id!==previous.current?"":previous.focus,tone:preview.tone,start:preview.start,
    motion:preview.motion,dock:preview.dock,favorites:preview.favorites});
  const workspace={...before,learn:preview.learn||before.learn,
    shortcuts:[...new Set(preview.favorites.map(k=>stepCategories[k]))].slice(0,7)};
  const state:State={
    ...current,archive:{...archive,alias:preview.alias,identity:preview.identity},
    shelf:{...shelf,workspace,flows:merge(shelf.flows,flows),focus:flows[0]?.id??shelf.focus},
    world:{...w,scene36,adaptive:workspace.learn,last:boards[0]?.id??w.last,boards:merge(w.boards,boards),
      personal:{...personal,status:"ready",level:preview.level,plain:preview.identity.frame==="hidden",
        timeStart:preview.start==="schedule",moments:merge(personal.moments,moments,true)}}
  };
  return {state,preview,ids:{board:boards[0]?.id??"",boards:boards.map(b=>b.id),plans:flows.map(f=>f.id)}};
}
