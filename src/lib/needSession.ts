import {begin37,answer37,question37,proposal37,acceptHint37,hintRequest37,type Dialogue37,type Routine37} from "./dialogue37";
import {listen37} from "./listen37";
import {needLinks,type NeedStatus} from "./needLinks";
import type {inspectBundle} from "./environment22";
import type {needsEngine} from "./needs24";
import type {ask22} from "./livingRun";
import {parseCanvas22} from "./canvas22";
import {readIdentity} from "./identity";
import {initialScene36} from "./scenes36";
import {safeAlias} from "./setup36";
import {kinds,panels,type Kind} from "./living";
import {uid,type Flow} from "./workflows";

type State=ReturnType<typeof inspectBundle>;
type Request=Record<string,unknown>;
type Signals=ReturnType<ReturnType<typeof needsEngine>["view"]>;
type Snapshot=NeedStatus&{needs:Signals};
type Suggestion=Signals["suggestions"][number];
type Session={
  id:string;turn:number;until:number;now:Dialogue37;history:Dialogue37[];
  editing?:{id:string;before:string};source?:Suggestion;
  offered?:string[][];
};
const ttl=30*60000;
export const interviewOps=["needStart","needAnswer","needDraft","needBack","needEnd","needApply","needHint","needStudy"];
function ensure(value:unknown,msg="请检查需求会话参数。"):asserts value{if(!value)throw Error(msg)}
function fields(r:Request,...extra:string[]){
  ensure(Object.keys(r).every(k=>["op","request","private",...extra].includes(k)));
  ensure(r.private===undefined||r.private===false,"隐私会话不读取个人需求。");
}
const categories:Record<string,Kind>={study:"library",code:"dev",home:"pad",lab:"record",physics:"data",room:"talk",studio:"board",media:"player",play:"game",browse:"web"};
function fromSuggestion(s:Suggestion):Routine37{
  ensure(s.kind==="design"||s.kind==="plan","资料研究或实验工具需要单独核对。");
  const steps=s.apps.map(key=>{
    ensure(Object.hasOwn(categories,key));
    const kind=categories[key];return {kind,label:panels[kind][0]};
  });
  return {title:s.title.slice(0,42),at:s.timing?.at??"",day:s.timing?.day??0,flexible:!s.timing,approx:!!s.timing,steps,mode:s.kind==="design"?"grid":"single"};
}
function existing(state:State,id:string){
  const b=state.world.boards.find(x=>x.id===id);
  const plans=state.shelf.flows.filter(f=>f.board===id);
  const slot=state.world.personal?.moments.find(m=>m.id===id);
  ensure(b&&plans.length<=1&&slot&&!state.world.scene36?.locked.includes(id),"需选择已有且未锁定的日程空间。");
  ensure(state.world.personal?.moments.filter(m=>m.id===id).length===1,"多个时段共用此空间，请先分开对应的安排。");
  const plan=plans[0];
  const steps=plan?plan.steps.map(s=>{
    const c=b.design.cells.find(c=>c.id===s.cell);
    ensure(c&&s.kind===c.kind,"该计划没有可复用的组件。");
    return {kind:c.kind,label:s.label||c.title,cell:c.id};
  }):b.design.cells.map(c=>({kind:c.kind,label:c.title,cell:c.id}));
  ensure(steps.length>0&&steps.length<=32);
  const group:Routine37={title:plan?.name??slot.title,at:slot.at,day:slot.day,approx:false,flexible:!slot.at,mode:parseCanvas22(b.design.canvas||"").kind,steps};
  if(slot.level===0)group.quiet=true;
  return {group,slot,signature:JSON.stringify([plan?.id,group,slot.level])};
}
function prepare(s:Session,state:State){
  const d=s.now,proposal=proposal37(d),w=state.world;
  const identity=readIdentity(state.archive.identity);
  const scene=w.scene36??initialScene36();
  const first=!w.personal&&!w.boards.length&&scene.first;
  if(d.hidden===true){identity.frame="hidden";identity.presence=false}
  else if(d.hidden===false&&identity.frame==="hidden")identity.frame="round";
  const flows=proposal.flows;
  if(s.editing){
    const original=existing(state,s.editing.id);
    ensure(original.signature===s.editing.before,"原安排已有变化，请重新打开。");
    // Identify the edited group by stable cell references, never by position or title.
    const reuse=flows.find(f=>f.steps.some(step=>step.cell));
    if(reuse){
      reuse.board=s.editing.id;
      if(d.groups[flows.indexOf(reuse)].quiet===undefined)reuse.level=original.slot.level;
    }
    for(const flow of flows)if(flow!==reuse)for(const step of flow.steps)delete step.cell;
  }
  const explicitLevel=d.quiet!==undefined||d.problem==="interrupt";
  const start=first||d.layout==="last"||d.layout==="timed"?proposal.start:scene.start;
  return {flows,identity,alias:safeAlias(state.archive.alias),learn:false,
    level:first||explicitLevel?proposal.level:w.personal?.level??2,
    start,tone:scene.tone,dock:first?false:scene.dock,motion:scene.motion&&proposal.motion,
    favorites:scene.favorites.filter(k=>kinds.includes(k as Kind))};
}

// One ephemeral interview per trusted engine. No raw transcript, model replies,
// permissions or turn handles are serialized into world, checkpoint or sync data.
export function createInterview(clock:()=>number){
  let live:Session|undefined;
  function clear(){live=undefined}
  function get(req:Request){
    if(live&&live.until<=clock())clear();
    ensure(live&&live.id===req.sessionId&&live.turn===req.turn,"这轮对话已结束、超时或被更新。");
    return live;
  }
  function active(s:Session,turn:number){return s===live&&s.turn===turn&&clock()<s.until}
  function valid(s:Session,turn:number){
    ensure(active(s,turn),"对话已过期，请重新预览。");
  }
  function checkSuggestion(s:Session,status:Snapshot){
    if(s.source)ensure(status.needs.suggestions.some(v=>v.id===s.source!.id&&v.retryBoard===s.source!.retryBoard),"这条建议已经更新或暂停。");
  }
  function response(s:Session,state:State,status:Snapshot,note=""){
    const d=s.now,setup=prepare(s,state);
    const q=question37(d);
    // Optional first replies, never a preset plan. Reuse only recommendations
    // already released by the engine under the user's discovery settings.
    if(q.id==="begin"&&!d.groups.length&&!d.pending&&!s.source&&!s.editing){
      const vocabulary:Record<string,string>={study:"看资料",code:"写代码",home:"做笔记",
        lab:"记录实验",physics:"做表格",room:"聊一聊",studio:"画画",media:"看视频",play:"下棋",browse:"查资料"};
      const nearby=status.needs.enabled?status.needs.suggestions.flatMap(item=>item.apps)
        .filter(app=>Object.hasOwn(vocabulary,app)).map(app=>vocabulary[app]):[];
      const replies=[...new Set([...nearby,"查资料","做笔记","看视频"])].slice(0,3);
      q.choices=[...replies,...q.choices];
    }
    if(!s.turn&&s.editing)q.text="你想把「"+d.groups[0].title+"」的哪一步调得更顺手？";
    if(!s.turn&&s.source)q.text=s.source.reason+"。要按这个顺序试试吗？也可以说说哪里想调整。";
    const links=needLinks(d.groups,status);
    s.offered=links.map(l=>l.resources.slice());
    return {sessionId:s.id,turn:s.turn,expiresAt:s.until,question:q,ready:d.ready,
      note:note||d.note,canUndo:s.history.length>0,
      draft:{flows:setup.flows,level:setup.level,start:setup.start,dock:setup.dock,motion:setup.motion,reasons:proposal37(d).reasons},
      links,sourceId:s.source?.id};
  }
  function advance(s:Session,d:Dialogue37,state:State,status:Snapshot,back=false){
    const updated={...s,now:d,turn:s.turn+1,until:clock()+ttl,
      history:back?s.history.slice(0,-1):[...s.history.slice(-15),s.now]};
    const result=response(updated,state,status);
    live=updated;return result;
  }
  async function exchange(req:Request,state:State,status:Snapshot,ask:typeof ask22,signal:AbortSignal){
    if(req.op==="needStart"){
      fields(req,"suggestionId","board");
      ensure(req.board===undefined||req.suggestionId===undefined);
      const s:Session={id:uid(),turn:0,until:clock()+ttl,history:[],now:begin37()};
      if(req.board!==undefined){
        ensure(typeof req.board==="string");
        const old=existing(state,req.board);
        s.editing={id:req.board,before:old.signature};s.now.groups=[old.group];s.now.ready=true;
      }
      if(req.suggestionId!==undefined){
        const source=status.needs.suggestions.find(v=>v.id===req.suggestionId);
        ensure(source,"建议不存在、未授权或已过期。");
        if(source.retryBoard){
          const old=existing(state,source.retryBoard);
          s.editing={id:source.retryBoard,before:old.signature};
          old.group.mode=old.group.mode==="grid"?"single":"grid";
          s.now.groups=[old.group];
        }else s.now.groups=[fromSuggestion(source)];
        s.source=source;s.now.ready=true;
      }
      const result=response(s,state,status);live=s;return result;
    }
    const s=get(req);
    const extras=req.op==="needAnswer"?["text"]:req.op==="needHint"?["index"]:[];
    fields(req,"sessionId","turn",...extras);
    if(req.op==="needEnd"){clear();return {ended:true}}
    if(req.op==="needBack"){
      const d=s.history.at(-1);ensure(d,"还没有可以撤回的回答。");return advance(s,d,state,status,true);
    }
    if(req.op==="needDraft"){
      ensure(!s.now.edit,"需要先确认要修改的时段。");
      return advance(s,{...s.now,ready:true},state,status);
    }
    if(req.op==="needAnswer"){
      const text=req.text;
      ensure(typeof text==="string"&&text.trim()&&text.length<=650);
      if(listen37(text).sensitive)return response(s,state,status,"这句话可能包含私人信息，没有加入草稿。");
      return advance(s,answer37(s.now,text),state,status);
    }
    ensure(req.op==="needHint");
    const index=req.index??s.now.focus;
    ensure(typeof index==="number"&&Number.isInteger(index)&&s.now.groups[index]);
    const g=s.now.groups[index],turn=s.turn;
    ensure(g.steps.length<32&&!g.omitHint&&!s.now.edit,"这组安排暂时不需要额外步骤。");
    let step;
    try{
      const msg=await ask("仅返回列表中一个工具的英文代号。",hintRequest37(g,g.problem??s.now.problem),true,signal);
      step=acceptHint37(g,msg);
    }catch{signal.throwIfAborted()}
    signal.throwIfAborted();valid(s,turn);
    if(!step)return response(s,state,status,"暂无合适的新步骤，保留原方案。");
    const d=structuredClone(s.now);d.groups[index].hint=step;d.focus=index;
    return advance(s,d,state,status);
  }
  function apply(req:Request,state:State,status:Snapshot){
    fields(req,"sessionId","turn");
    const s=get(req),turn=s.turn;
    ensure(s.now.ready&&!s.now.edit&&s.now.groups.length,"请先形成并核对一份安排。");
    checkSuggestion(s,status);
    const setup=prepare(s,state);
    if(s.editing)ensure(setup.flows.some(f=>f.board===s.editing?.id),"移除整条安排请单独确认。");
    // Old guide schedules were stored as boards without a Flow. Supply a
    // transient link for setup validation only. updateFlow will reuse cell IDs.
    let base=state;
    if(s.editing&&!state.shelf.flows.some(f=>f.board===s.editing!.id)){
      ensure(state.shelf.flows.length<60,"工作流已满，请先整理。");
      const flow:Flow={id:uid(),board:s.editing.id,steps:[],name:"已有安排",area:"work"};
      base={...state,shelf:{...state.shelf,flows:[...state.shelf.flows,flow]}};
    }
    return {base,setup,source:s.source,active:()=>active(s,turn)};
  }
  function study(req:Request,status:Snapshot){
    fields(req,"sessionId","turn","index","ids");
    const s=get(req),{index,ids}=req;
    ensure(typeof index==="number"&&Number.isInteger(index)&&Array.isArray(ids)&&ids.length===2&&ids[0]!==ids[1]&&ids.every(id=>typeof id==="string"));
    const offered=needLinks(s.now.groups,status)[index];
    ensure(offered?.capabilities.includes("study")&&ids.every(id=>offered.resources.includes(id)&&s.offered?.[index]?.includes(id)),"请先核对本轮列出的两份资料。");
    const scope={...status,resources:status.resources.filter(v=>ids.includes(v.id))};
    const link=needLinks(s.now.groups,scope)[index];
    ensure(link?.capabilities.includes("study")&&ids.every(id=>link.resources.includes(id)),"请先核对两份相关资料。");
    const turn=s.turn;
    return {request:{op:"study",ids,text:"对照两份已选择的资料，区分已有证据和尚需验证的结论。"},active:()=>active(s,turn)};
  }
  return {exchange,apply,study,clear};
}
