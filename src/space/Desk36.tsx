import {useCallback,useEffect,useRef,useState,type CSSProperties,type DragEvent} from "react";
import {PrivacySettings} from "../platform/PrivacySettings";
import {loadState} from "../lib/store";
import {days} from "../lib/dayV2";
import {readIdentity} from "../lib/identity";
import {addRevision,arrange,back,boardFrom,kinds,newCell,panels,recipe,type Board,type Cell,type Kind} from "../lib/living";
import {err22,initBoard} from "../lib/livingRun";
import {initialCanvas22,parseCanvas22,canvasModes22,type CanvasKind22} from "../lib/canvas22";
import {initialScene36,readScene36,type Scene36} from "../lib/scenes36";
import {reportNumbers} from "../lib/livingRun";
import {Canvas22} from "../components/Canvas22";
import {IslandWorld} from "../platform/IslandWorld";
import {Companion3D} from "../platform/Companion3D";
import {loadAppearance} from "../platform/personalSpace";
import {Partner36} from "./Partner36";
import {Room36} from "./Room36";
import {Tools36} from "./Tools36";
import {useVideoSources} from "./videoSources";
import {First36} from "./First36";
import {Icon,Bean} from "./Art36";
import {WorkSources} from "./WorkCell";
import {Launch37} from "./Launch37";
import {activity,Flows36,Needs36,Library36,Preferences36,dragCell,readFile36} from "./Panels36";
import {useBus36,Modal36} from "./bus36";
import "./desk36.css";
import "./Surface37.css";
import "./Ceramic37.css";

const tabs={home:"桌面",apps:"应用",spaces:"空间",flows:"工作流",files:"文件",partner:"咚豆",room:"房间",settings:"偏好",forge:"创造工具",design:"设计空间"};
type Pane=keyof typeof tabs;
type RoomEntry = "study" | "growth" | "desk";
export type DeskEntry = Pane | RoomEntry | "guide";
type DeskProps = { initialPane?: DeskEntry; initialBoard?: string; onReturn?: () => void; initialText?: string };
const nav:Pane[]=["home","apps","spaces","flows","files","partner","room"];
const appOrder:Kind[]=["pad","library","dev","game","data","record","web","board","life","todo","player","records","terminal","forge","talk","launch"];
const colors=["#cce4d9","#f7dfbf","#d9e3ef","#ede1f5","#f8d9cc","#cee5e6"];
function selected(){
  const input=document.activeElement;
  if(input instanceof HTMLTextAreaElement)return input.value.slice(input.selectionStart,input.selectionEnd).slice(0,4000);
  if(input?.closest("input,[contenteditable]"))return "";
  return window.getSelection()?.toString().trim().slice(0,4000)||"";
}
function toggle(a:string[],v:string){return a.includes(v)?a.filter(x=>x!==v):[v,...a].slice(0,100)}
function newBoard(kind:Kind,text=""){
  const c=newCell(kind);
  const cells=arrange([c],0);
  const b=initBoard(boardFrom({title:c.title,style:"pine",goal:c.title,label:"打开应用",at:Date.now(),steps:recipe(cells),cells,canvas:initialCanvas22("沉浸")}));
  if(text&&["pad","library","data","todo"].includes(kind))b.values[c.id]=text;
  return b;
}
function Note({cell,value,edit,emit}:{cell:Cell;value:string;edit:(s:string)=>void;emit:(n:string,t:string)=>void}){
  const todo=cell.kind==="todo";
  return <div className="d36-section">
    <textarea className="d36-note d36-paper" placeholder={todo?"每行一件事…":"从一个想法开始…"} value={value} onChange={e=>edit(e.target.value)} maxLength={120000}/>
    {todo&&value.split("\n").slice(0,100).map((line,i)=>line.trim()&&<label key={i} className="d36-check">
      <input type="checkbox" checked={line.startsWith("✓ ")} onChange={()=>edit(value.split("\n").map((v,k)=>k===i?(v.startsWith("✓ ")?v.slice(2):"✓ "+v):v).join("\n"))}/>{line.replace(/^✓ /,"")}</label>)}
    <div className="d36-row"><small>{value.length} 字</small><button disabled={!value.trim()} onClick={()=>emit(cell.title,value)}>收进资料库</button></div>
  </div>
}
export function Desk36({initialPane, initialBoard, onReturn, initialText = ""}: DeskProps = {}){
  const entry = useRef(initialPane);
  const boardEntry = useRef(initialBoard);
  const [guidedBoard, setGuidedBoard] = useState("");
  const [showTools, setShowTools] = useState(false);
  const [roomEntry, startRoom] = useState<RoomEntry>();
  const [leaving, setLeaving] = useState(false);
  const [exitError, setExitError] = useState("");
  const [toast,message]=useState(""),timer=useRef(0);
  const notice=useCallback((s:string)=>{clearTimeout(timer.current);message(s);timer.current=window.setTimeout(()=>message(""),4200)},[]);
  const {send,status,busy,save,flush,saved,stop,approval}=useBus36(notice);
  const [pref,setPref]=useState(initialScene36),prefs=useRef(pref);
  const [board,setBoard]=useState<Board>(),live=useRef<Board>();
  // First entry defers mounting editors. Later visits keep their drafts and the same island.
  const [view,setView]=useState<"island"|"canvas"|"parked">("island");
  const onIsland=!!board&&view!=="canvas";
  const guided = !!board && board.id === guidedBoard;
  const focusedDesk = onIsland || (guided && !showTools);
  const [preferences,settings]=useState(false);
  const [pane,panel]=useState<Pane>();
  const isOnIsland=onIsland&&!pane&&!approval&&!leaving;
  const [safeMode,safe]=useState(false);
  const [sourceCell,setSourceCell]=useState("");
  const videoOptions=useVideoSources(board,safeMode,!!status?.learn&&!!status?.needs?.enabled);
  const [ready,loaded]=useState(false),[failed,fault]=useState(""),[continuous,hold]=useState(false);
  const [newName,rename]=useState("");
  const [query,setQuery]=useState(""),search=useRef<HTMLInputElement>(null),[model,useModel]=useState(false);
  const [guiding,intro]=useState(true),[designText,draft]=useState(()=>initialPane === "design" ? initialText.slice(0,800) : ""),[editMode,modify]=useState(false);
  const [filter,find]=useState(""),[recording,record]=useState(false),[steps,setRecord]=useState<string[]>([]);
  const [clip,pick]=useState(""),[snippet,select]=useState(""),[summary,stats]=useState("");
  const [dock,pop]=useState(false),[appAdd,choose]=useState(false),[focus,focusCell]=useState("");
  const transferId=useRef(""),dragId=useRef(""),seen=useRef(""),loading=useRef(0);
  const run=useCallback((promise:Promise<any>)=>{void promise.catch(e=>notice(err22(e)))},[notice]);
  const check=useCallback(async()=>{hold(!!(await send("continuity")).persistence)},[send]);
  function display(b?:Board){live.current=b;setBoard(b)}
  function update(p:Partial<Scene36>,b?:Board){
    prefs.current={...prefs.current,...p};setPref(prefs.current);save(prefs.current,b);
  }
  function show(b?:Board){
    setSourceCell("");
    if (b?.id !== initialBoard) setGuidedBoard("");
    if (live.current?.id !== b?.id) { setView("island"); setShowTools(false); pop(false); }
    display(b);panel(undefined);find("");pick("");select("");stats("");focusCell("");seen.current="";
  }
  const boot=useCallback(async()=>{
    const requested = entry.current;
    if(loadState().privacyMode)throw Error("私密模式下，个人工作台已暂停。");
    if (!window.dongBeanEngine) throw Error("请在咚豆桌面端打开本机工作台。");
    await window.playmateDesktop?.setLearningPrivacy?.(false);
    const recovery=(await send("recovery36")).safeStart;safe(recovery);
    const s=await send("status"),d=await send("spaceRead");
    await check();
    const p=d.space?readScene36(d.space):initialScene36();
    // A direct entry is one-shot. Preserve the user's saved start and current board.
    if (requested) {
      const id = requested === "home" ? boardEntry.current : undefined;
      let target: Board | undefined;
      if (id && s.boards.some((b: {id: string}) => b.id === id)) {
        // A board may disappear between the status check and the read.
        const board = await send("board", {board: id}).catch(() => undefined);
        if (board?.id === id) target = board;
      }
      entry.current = undefined;
      boardEntry.current = undefined;
      show(target);
      setGuidedBoard(target?.id || "");
      prefs.current = p;
      setPref(p);
      fault("");
      loaded(true);
      intro(requested === "guide");
      if (requested === "study" || requested === "growth" || requested === "desk") {
        startRoom(requested);
        panel("room");
      } else if (requested !== "home" && requested !== "guide") {
        panel(requested);
      }
      return;
    }
    const active=p.start==="schedule"?s.slot?.id:(d.space?p.current:d.last);
    const b=(p.start==="last"||p.start==="schedule")&&s.boards.some((v:any)=>v.id===active)?await send("board",{board:active}):undefined;
    show(b);prefs.current=p;setPref(p);fault("");loaded(true);
    intro(!recovery&&p.first&&!b&&!s.day&&!s.boards.length&&!s.plans.length);
    if(p.start==="room")panel("room");
  },[send,check]);
  useEffect(()=>{void boot().catch(e=>fault(err22(e)))},[boot]);
  useEffect(()=>{
    function leave(e:BeforeUnloadEvent){
      if(saved==="ready")return;
      e.preventDefault();e.returnValue=false;
      void flush().catch(e=>notice(err22(e)));
    }
    window.addEventListener("beforeunload",leave);
    return ()=>window.removeEventListener("beforeunload",leave);
  },[saved,flush,notice]);
  function visit(k:Kind){
    const a=activity[k];if(!a)return;
    if(recording)setRecord(xs=>xs.at(-1)===a?xs:[...xs,a].slice(0,32));
    if(status?.learn)run(send("visit",{app:a}));
  }
  const showCanvas=useCallback(()=>{
    setSourceCell("");
    focusCell("");setView("canvas");setShowTools(false);pop(false);
  },[]);
  function backToIsland(){
    setSourceCell("");
    setView("parked");setShowTools(false);pop(false);select("");stats("");
  }
  const chooseObject=useRef<(cellId:string)=>void>(()=>{});
  chooseObject.current=(cellId)=>{
    if(!isOnIsland)return;
    const cell=live.current?.design.cells.find(c=>c.id===cellId);
    if(!cell){notice("此组件已变化，请重新选择。");return}
    setSourceCell(cell.kind==="player"?"":cell.id);
    focusCell(cell.id);setView("canvas");setShowTools(false);pop(false);
    seen.current=cell.id;visit(cell.kind);
  };
  const onChoose=useCallback((id:string)=>chooseObject.current(id),[]);
  function enter(b:Board,fresh=false,cell?:string){
    setQuery("");modify(false);show(b);update({current:b.id,first:false},fresh?b:undefined);
    const target=cell&&b.design.cells.find(c=>c.id===cell);
    if(target){setView("canvas");focusCell(target.id);setSourceCell(target.id);seen.current=target.id;visit(target.kind)}
  }
  function open(id:string,cell?:string){
    const n=++loading.current;
    run(send("board",{board:id}).then(b=>{if(n===loading.current)enter(b,false,cell)}));
  }
  function change(b:Board){
    if(b.id!==live.current?.id)return;
    display(b);
    const {preferredLayout:_view,...payload}=b as Board&{preferredLayout?:CanvasKind22};
    update({},payload);
  }
  function patch(id:string,text:string){
    const b=live.current;if(!b||!b.design.cells.some(c=>c.id===id))return;
    change({...b,values:{...b.values,[id]:text}});
  }
  const locked=!!board&&pref.locked.includes(board.id);
  function revise(cells:Cell[],label:string,canvas?:string){
    const b=live.current;if(!b||locked){notice("空间已锁定。");return}
    if(!cells.length){notice("至少保留一个组件。");return}
    if(cells.length>40){notice("请将更多组件放入新的空间。");return}
    const d={...b.design,cells:arrange(cells,1),canvas:canvas??b.design.canvas};
    change(initBoard(addRevision(b,d,label)));focusCell("");
  }
  function launch(k:Kind,text="",append=false){
    const b=live.current;
    if(append&&b&&!locked){
      if(b.design.cells.length>=40){notice("请在另一个空间中加入。");return}
      const c=newCell(k);revise([...b.design.cells,c],"加入"+c.title,"");
      if(text)patch(c.id,text);panel(undefined);visit(k);return;
    }
    const existing=!text&&status.boards.find((v:any)=>v.cells.length===1&&v.cells[0]===k&&!status.plans.some((p:any)=>p.board===v.id));
    if(existing){open(existing.id);return}
    if(status.boards.length>=48){notice("空间已满，请在已有空间中添加组件。");return}
    run(flush().then(()=>{enter(newBoard(k,text),true);return send("status")}));
  }
  function go(id?:Pane,add=false){
    pop(false);find("");choose(add);rename(live.current?.design.title||"");
    if (id === "room") startRoom(undefined);
    if(id==="home"){loading.current++;show();modify(false);update({first:false,current:""});return}

    panel(id);if(id==="spaces"||id==="flows")run(send("status"));
  }
  function layout(text:string,edit=!!board&&!locked){
    draft(text);modify(edit);go("design");
  }
  async function generate(text:string){
    if(!text.trim())return;
    const r=await send("design",{text,model,...(editMode&&board&&!locked?{board:board.id}:{})});
    open(r.board);setQuery("");
  }
  function key(e:React.KeyboardEvent){
    if(e.defaultPrevented||e.nativeEvent.isComposing)return;
    if(e.ctrlKey&&e.shiftKey&&e.code==="KeyX"){e.preventDefault();run(stop());return}
    if(document.querySelector("dialog[open]"))return;
    if(e.key==="Escape"){
      if(pane)go();
      else if(snippet)select("");
      else if(showTools)setShowTools(false);
      else if(board&&!onIsland)backToIsland();
      return;
    }
    if(e.ctrlKey&&e.code==="KeyK"){e.preventDefault();if(!board&&search.current){search.current.focus();search.current.select()}else go("apps")}
  }
  async function drop(e:DragEvent,target?:Cell){
    e.preventDefault();e.stopPropagation();
    const b=live.current;
    if(e.dataTransfer.files.length){
      const v=await readFile36(e.dataTransfer.files[0],send);
      if(live.current?.id===b?.id)launch("library",v.text,!!b);
      if(v.truncated)notice("仅导入了部分内容。");return;
    }
    const id=e.dataTransfer.getData("application/x-dongbean");
    if(id==="resource"&&transferId.current){
      const r=await send("read",{resource:transferId.current});pick(r.text);
      launch(target?.kind==="data"?"data":"library",r.text,!!b);
    }else if(id===dragId.current&&b&&target&&id!==target.id){
      const from=b.design.cells.find(c=>c.id===id);
      if(!from)return;
      const cells=b.design.cells.filter(c=>c!==from);cells.splice(b.design.cells.indexOf(target),0,from);
      revise(cells,"移动组件");
    }
  }
  async function returnToPlatform() {
    if (!onReturn || leaving || busy || approval) return;
    setExitError("");
    setLeaving(true);
    try {
      await flush();
      onReturn();
    } catch (error) {
      setLeaving(false);
      setExitError("暂时无法返回，工作台仍保持打开。" + err22(error));
    }
  }
  const backButton = onReturn && (
    <button type="button" className="s37-back" data-return-platform=""
      disabled={leaving || busy || !!approval} onClick={() => void returnToPlatform()}>
      <Icon id="go" n={16}/>{leaving ? "保存中…" : initialBoard ? "返回安排" : "返回工作区"}
    </button>
  );
  const exitWarning = exitError && <div role="alert" className="s37-return-error">{exitError}
    <button type="button" aria-label="关闭提示" onClick={() => setExitError("")}>×</button>
  </div>;
  if(!ready)return <main className="desk36 d36-boot surface37">
    <Bean/><span role={failed ? "alert" : "status"}>{failed || "正在打开咚豆…"}</span>
    {failed && <div className="d36-row">
      <button onClick={()=>{fault("");void boot().catch(e=>fault(err22(e)))}}>重试</button>

    </div>}
    {backButton}{exitWarning}
  </main>;
  const common={send,status,notice},paths={launch,open,run};
  const appearance = loadAppearance();
  const identity = appearance.identity ?? readIdentity(status.identity);
  const hidden = appearance.hidden ?? (identity.frame === "hidden");
  const transfer=(id:string)=>{transferId.current=id};
  function emit(name:string,text:string){run(send("resource",{name,text}).then(()=>notice("已加入资料库。")))}
  function appGrid(append:boolean){
    const fav=pref.favorites;
    const list=appOrder.filter(k=>panels[k][0].includes(filter)||k.includes(filter.toLowerCase())).sort((a,b)=>Number(fav.includes(b))-Number(fav.includes(a)));
    return <div className="d36-grid">{list.map(k=><div key={k}>
      <button data-cell={k} onClick={()=>launch(k,"",append)}><i style={{background:colors[kinds.indexOf(k)%6]}}><Icon id={k} n={23}/></i>{panels[k][0]}</button>
      <button aria-label={"收藏"+panels[k][0]} aria-pressed={fav.includes(k)} onClick={()=>update({favorites:toggle(fav,k)})}><Icon id="star" n={15}/></button>
    </div>)}</div>
  }
  const partner=<Partner36 {...common} selection={snippet||clip.slice(0,4000)} busy={busy} layout={layout}/>;
  const room=(forge=false)=><Room36 inline={!!board&&!pane} {...common} send={async(op,args)=>{
    if(op==="enableContinuity"){go("settings");return {canceled:true}}
    return send(op,args);
  }} start={forge?"forge":roomEntry} initialGoal={forge&&initialPane==="forge"?initialText:undefined} onBoard={open}/>;
  const library=(current?:string,edit?:(t:string)=>void)=><Library36 {...common} {...{pick,transfer,current,edit}} add={(k,s)=>launch(k,s,!!board)}/>;
  const needs=<Needs36 {...common} {...paths} choose={()=>go("settings")}/>;
  const currentPlan=board&&status.plans.find((p:any)=>p.board===board.id);
  const mode=(board as (Board&{preferredLayout?:CanvasKind22})|undefined)?.preferredLayout;
  const original=parseCanvas22(board?.design.canvas||"");
  const canvas=mode&&Object.hasOwn(canvasModes22,mode)&&!locked?{...original,kind:mode}:original;
  function card(c:Cell){
    const b=board!,value=b.values[c.id]||"",edit=(text:string)=>patch(c.id,text);
    const visible=focus?focus===c.id:canvas.max?canvas.max===c.id:canvas.kind==="single"?(canvas.active||b.design.cells[0]?.id)===c.id:true;
    const active=visible&&!pane&&!onIsland&&!approval&&!leaving;
    const content=(usingWeb:boolean)=>{
      switch(c.kind){
        case "pad":case "todo":return <Note {...{value,cell:c,edit,emit}}/>;
        case "launch":return <div className="d36-section">{guided
          ? <details className="s37-fold"><summary>添加应用到当前空间</summary>{appGrid(true)}</details>
          : appGrid(true)}</div>;
        case "talk":return partner;
        case "library":return library(value,edit);
        case "forge":return room(true);
        default:return <Tools36 {...common} {...{value,cell:c,edit,emit,board:b,privateMode:false,input:clip,active:active&&!usingWeb}}
          video={c.kind==="player"?{choices:videoOptions(c),key:b.id+"|"+c.id}:undefined}/>;
      }
    };
    return <section className="d36-cell" data-cell-kind={c.kind} data-shared={!!clip} onPointerDownCapture={()=>{if(seen.current!==c.id){seen.current=c.id;visit(c.kind)}}}
      onDragOver={e=>e.preventDefault()} onDrop={e=>run(drop(e,c))} onMouseUp={e=>{
        if(e.target instanceof Element&&e.target.closest("button,.db-finder"))return;
        const s=selected();if(s){select(s);stats("")}
      }}>
      <header draggable={!locked&&!focusedDesk} onDragStart={e=>{dragId.current=c.id;dragCell(e,c.id)}}>
        <Icon id={c.kind} n={16}/><b>{c.title}</b>
        {(!focusedDesk||b.design.cells.length>1||focus)&&<button onClick={()=>{setSourceCell(focus?"":c.id);focusCell(focus?"":c.id)}}>{focus?"还原":"聚焦"}</button>}
        {!focusedDesk&&!locked&&b.design.cells.length>1&&!currentPlan?.steps.some((s:any)=>s.cell===c.id)&&<button aria-label={"移出"+c.title} onClick={()=>revise(b.design.cells.filter(v=>v!==c),"移出"+c.title)}>×</button>}
      </header>
      <WorkSources cell={c} board={b.id} active={active} safeMode={safeMode}
        render={(kind,value,edit)=>{
          const tool:Cell={...c,kind,title:panels[kind][0]};
          if(kind==="todo")return <Note cell={tool} {...{value,edit,emit}}/>;
          if(kind==="library")return <Library36 {...common} current={value} pick={edit} transfer={transfer} add={(k,s)=>launch(k,s,!!board)}/>;
          return <Tools36 {...common} cell={tool} {...{value,edit,emit,board:b,privateMode:false,input:clip,active}}/>;
        }}>{content}</WorkSources>
    </section>
  }
  const quick=pref.favorites.filter((k):k is Kind=>kinds.includes(k as Kind));
  // No category default. Offer only a stand-alone space the user has opened.
  type Recent={id:string;name:string;cells:Kind[]};
  const recent:Recent[]=status.boards.filter((b:Recent)=>b.cells.length===1&&!status.plans.some((f:any)=>f.board===b.id));
  const learned:{board:Recent;reason:string}[]=[];
  if(status.learn&&status.needs.enabled&&status.level>=3){
    for(const item of status.frequent as {id:string;reason:string}[]){
      const matched=recent.filter(b=>activity[b.cells[0]]===item.id);
      if(matched.length===1&&!quick.includes(matched[0].cells[0]))learned.push({board:matched[0],reason:item.reason});
      if(learned.length===3)break;
    }
  }
  const target=query.trim().toLowerCase();
  const matches=(b:Recent)=>!target||[b.name,...b.cells.map(k=>panels[k][0])].some(x=>x.toLowerCase().includes(target));
  const spaces:Recent[]=status.boards.filter((b:Recent)=>matches(b)&&!status.plans.some((p:any)=>p.board===b.id));
  const plans=status.plans.filter((p:any)=>p.board&&status.boards.some((b:Recent)=>b.id===p.board&&matches(b)));
  const today=new Intl.DateTimeFormat("zh-CN",{month:"long",day:"numeric",weekday:"short"}).format(new Date());
  const pin=(k:Kind)=>update({favorites:toggle(prefs.current.favorites,k)});
  const menu:Pane[]=["home","apps","spaces","flows","files"];
  const openGuide=()=>{panel(undefined);run(send("status").then(()=>intro(true)))};
  function body(){
    switch(pane){
      case "apps":return <div className="d36-section">
        <div className="d36-row"><input placeholder="搜索应用" aria-label="搜索应用" value={filter} onChange={e=>find(e.target.value)}/>
        {board&&!locked&&<button aria-pressed={appAdd} onClick={()=>choose(!appAdd)}>{appAdd?"添加到本页":"单独打开"}</button>}</div>
        {appGrid(appAdd)}<div className="d36-row"><button onClick={()=>layout("",false)}>描述一个新空间</button><button onClick={()=>go("forge")}>制作专用工具</button></div>
      </div>;
      case "spaces":return <div className="d36-section"><div className="d36-row"><button className="d36-go" onClick={()=>layout("",false)}>＋ 新空间</button>
        <input aria-label="找空间" value={filter} onChange={e=>find(e.target.value)} placeholder="按名称查找"/></div>
        {board&&<div className="d36-row">
          <input aria-label="当前空间名称" placeholder="当前空间名称" value={newName} maxLength={status.plans.some((p:any)=>p.board===board.id)?42:60} onChange={e=>rename(e.target.value)}/>
          <button disabled={locked||!newName.trim()||newName===board.design.title} onClick={()=>{change(addRevision(board,{...board.design,title:newName.trim()},"重命名"));run(send("status"))}}>重命名</button>
          <button disabled={locked} onClick={()=>run(send("removeSpace",{board:board.id}).then(()=>{show();update({current:""})}))}>删除当前空间</button>
        </div>}
        {status.boards.filter((b:any)=>b.name.includes(filter)).map((b:any)=><button className="d36-spacecard" key={b.id} onClick={()=>open(b.id)}>
          <Icon id={b.cells[0]}/><span>{b.name}<small>{b.cells.map((k:Kind)=>panels[k][0]).join(" · ")}</small></span><Icon id="go"/></button>)}
        {!status.boards.length&&<p>打开一个应用或告诉咚豆你的安排，就能从这里继续。</p>}</div>;
      case "files":return library();
      case "room":return room();
      case "forge":return room(true);
      case "partner":return partner;
      case "settings":return <>
        <button data-open-workspace-settings="" onClick={()=>settings(true)}>隐私、资源与联网</button>
        {preferences&&<PrivacySettings close={()=>settings(false)}/>}
        <Preferences36 {...common} {...{pref,update,continuous,check,reset:boot,guide:openGuide,run}}/></>;
      case "flows":return <div className="d36-section"><h3>最近的建议</h3>{needs}
        <Flows36 {...common} {...paths} {...{board,selection:snippet||clip,recording,record,setRecord,steps,setSteps:()=>go()}}/></div>;
      case "design":return <form className="d36-section" onSubmit={e=>{e.preventDefault();run(generate(designText))}}>
        <textarea maxLength={800} aria-label="空间需求" value={designText} onChange={e=>draft(e.target.value)} placeholder="想把哪些事放在一起？可以说说每一步怎么做，想怎样摆放。"/>
        {!!status.plans.length&&<div className="d36-row">{status.plans.slice(0,4).map((f:any)=><button type="button" key={f.id} onClick={()=>draft(f.name+"，"+f.steps.map((s:any)=>s.label||s.app.name).join("，"))}>{f.name}</button>)}</div>}
        <div className="d36-row">{board&&!locked&&<label className="d36-check"><input type="checkbox" checked={editMode} onChange={e=>modify(e.target.checked)}/>调整当前空间</label>}
          <label className="d36-check"><input type="checkbox" checked={model} onChange={e=>useModel(e.target.checked)}/>同时请所选模型设计</label>
          <button className="d36-go" disabled={busy||!designText.trim()}>预览布局</button></div>
      </form>
    }
  }
  return <main className="desk36 surface37" data-board={!!board} data-tone={pref.tone} data-dense={pref.dense} data-motion={pref.motion} data-db-app=""
    data-guided-board={guided?guidedBoard:undefined} data-focused={guided?focusedDesk:undefined}
    data-desk-view={board?onIsland?"island":"canvas":undefined} data-station={!!board&&!onIsland&&!!focus&&focusedDesk}
    style={{"--size":pref.scale} as CSSProperties} onKeyDown={key} onDragOver={e=>e.preventDefault()} onDrop={e=>run(drop(e))}>

    <header className="d36-top">
      {!pane && backButton}
      {board&&!onIsland&&<button data-back-island="" className="s37-island-back" onClick={backToIsland} title="返回小岛 · Esc">
        <Icon id="home" n={17}/>返回小岛
      </button>}
      {onIsland&&!onReturn&&<button onClick={()=>go("home")} className="s37-back"><Icon id="go" n={16}/>返回桌面</button>}
      {!focusedDesk&&(board?<button className="d36-brand" onClick={()=>go("home")} title="返回桌面"><Bean/>咚豆</button>
        :<span className="d36-brand"><Bean/>咚豆</span>)}
      {board&&<><button className="d36-title" onClick={()=>go("spaces")}>{board.design.title} ﹀</button>
        {currentPlan&&<button className="d36-plan" onClick={()=>go("flows")} title="查看步骤、标记完成或重新开始">
          <span>{onIsland?"任务":"流程"} {currentPlan.completed}/{currentPlan.total}</span>{(!onIsland||currentPlan.next?.label!==board.design.title)&&<b>{currentPlan.next?.label||"已完成"}</b>}
        </button>}
        {!focusedDesk&&<div className="d36-toolbar">
          <button title="添加组件" disabled={locked} onClick={()=>go("apps",true)}><Icon id="add" n={18}/>添加</button>
          <button disabled={locked} onClick={()=>layout("")}><Icon id="forge" n={17}/>重组</button>
          <button title="撤销布局" disabled={locked||!board.past.length} onClick={()=>change(back(board))}>↶</button>
          <button title="恢复布局" disabled={locked||!board.future.length} onClick={()=>change(back(board,true))}>↷</button>
          <button title="锁定布局" aria-pressed={locked} onClick={()=>update({locked:toggle(pref.locked,board.id)})}><Icon id="lock" n={16}/></button>
        </div>}</>}
      {!board&&<span className="s37-date">{today}</span>}
      <span className="d36-spacer"/>
      {recording&&<button onClick={()=>{record(false);go("flows")}}>结束示范 · {steps.length}</button>}
      {guided&&!onIsland&&<button className="s37-tools-toggle" data-board-tools="" aria-expanded={showTools}
        title="管理项目文件、调整布局、添加应用或切换空间" onClick={()=>setShowTools(value=>!value)}>
        <Icon id="apps" n={16}/>{showTools?"收起工具":"更多工具"}
      </button>}
      <span data-bean-anchor="" data-bean-board={board?.id} data-bean-kind={onIsland?"island":board?.design.cells.find(c=>c.id===(focus||sourceCell||canvas.max||canvas.active))?.kind|| (board?"workspace":"home")}/>
      <button className="d36-save" title="偏好与安全" data-open="settings" aria-label="偏好与安全" onClick={()=>go("settings")}>
        <span role="status">{safeMode?"安全启动":saved==="error"?"保存失败":saved==="dirty"?"正在保存":continuous?"已在本机加密保存":"仅本次会话"}</span><Icon id="settings" n={17}/>
      </button>
      <button className="d36-stop" title="停止任务并撤权 Ctrl+Shift+X" aria-label="停止任务并撤权" onClick={()=>run(stop())}><Icon id="stop"/></button>
    </header>
    {!pane && exitWarning}
    <div className="s37-content" data-guide={guiding && !board}>
     {board?<><div className="s37-island" hidden={!onIsland}>
       <IslandWorld key={board.id} boardId={board.id} identity={identity} cells={board.design.cells.map(c=>{
         if(c.kind!=="player")return c;
         const source=videoOptions(c).sources[0];
         return source&&!c.title.includes(source.name)?{...c,title:c.title+" · "+source.name}:c
       })} title={board.design.title}
         active={isOnIsland} onChoose={onChoose} onCanvas={showCanvas}/>
     </div>
     {view!=="island"&&<Canvas22 key={board.id} cells={board.design.cells} mode={mode?JSON.stringify(canvas):board.design.canvas||""} focus={focus} render={card}
      onMode={value=>{
        const b=live.current;if(!b||b.id!==board.id||locked)return;
        const {preferredLayout,...rest}=b as Board&{preferredLayout?:CanvasKind22};
        const next=parseCanvas22(value);
        const preserve=preferredLayout&&next.kind===preferredLayout;
        change({...rest,...(preserve?{preferredLayout}:{}),design:{...b.design,canvas:preserve?JSON.stringify({...next,kind:original.kind}):value}});
      }}/>}</>:
     <>
      <nav aria-label="工作台" className="s37-nav">
       <button className="d36-go s37-create" onClick={()=>layout("",false)} title="组合应用，新建空间"><Icon id="add" n={17}/><span>新建空间</span></button>
       {menu.map(id=><button data-nav37={id} data-open={id} key={id} title={tabs[id]} aria-label={tabs[id]} aria-current={id==="home"?"page":undefined}
        onClick={()=>id==="home"?setQuery(""):go(id)}><Icon id={id} n={18}/><span>{tabs[id]}</span></button>)}
       <hr/>
       {(["partner","forge","room"] as Pane[]).map(id=><button data-nav37={id} data-open={id} key={id} title={tabs[id]} aria-label={tabs[id]} onClick={()=>go(id)}>
        <Icon id={id} n={18}/><span>{id==="partner"?"和咚豆聊聊":tabs[id]}</span></button>)}
       <span className="d36-spacer"/>
       {!guiding&&<button data-nav37="guide" onClick={openGuide} title="个性化引导"><Icon id="tune" n={18}/><span>个性化引导</span></button>}
      </nav>
       <section className="s37-main" aria-label="个人桌面">
       <div className="s37-overview">
       <h1>我的工作台</h1>
       <div className="s37-search">
        <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" fill="none" aria-hidden><circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6" strokeLinecap="round"/></svg>
        <input ref={search} value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
          if(e.key==="Escape"){setQuery("");e.stopPropagation()}
          if(e.key==="Enter"&&target&&!e.nativeEvent.isComposing){
            e.preventDefault();e.currentTarget.closest(".s37-main")?.querySelector<HTMLButtonElement>("[data-result37], [data-launch37]")?.click()
          }
        }} aria-label="搜索应用、空间和工作流" placeholder="搜索应用、空间和工作流" maxLength={80}/>
        {query?<button onClick={()=>{setQuery("");search.current?.focus()}} aria-label="清空搜索">×</button>:<kbd>Ctrl　K</kbd>}
       </div>
       </div>
       {!target&&(quick.length>0||learned.length>0)&&<div className="s37-pinned">
        <h2>快捷入口</h2>
        <div className="d36-quick">
         {quick.map(k=><button key={k} onClick={()=>launch(k)}><Icon id={k} n={16}/>{panels[k][0]}</button>)}
         {learned.map(({board:b,reason})=><button data-learned={b.cells[0]} title={reason} key={b.id} onClick={()=>open(b.id)}>
           <Icon id={b.cells[0]} n={16}/>{b.name}</button>)}
        </div>
       </div>}
       {!!plans.length&&<section className="s37-section">
         <div className="s37-line"><h2>我的工作流</h2><button onClick={()=>go("flows")}>管理 <Icon id="go" n={14}/></button></div>
         <div className="d36-myflows s37-flows">{plans.map((p:any)=>{
           const slot=status.day?.moments?.find((m:any)=>m.id===p.board);
           return <button key={p.id} aria-pressed={p.board===status.slot?.id} data-result37="" onClick={()=>open(p.board)}>
             <small>{slot?days[slot.day]+" · ":""}{slot?.at||"随时"}</small><b>{p.name}</b>
             <span>{p.next?(p.next.label!==p.name?p.next.label+" · ":"")+p.completed+" / "+p.total+" 步":"已完成"}</span>
           </button>
         })}</div>
       </section>}
       {!!spaces.length&&<section className="s37-section">
        <div className="s37-line"><h2>继续使用</h2><button onClick={()=>go("spaces")}>全部空间 <Icon id="go" n={14}/></button></div>
        <div className="s37-resume">{spaces.slice(0,target?48:4).map(b=><button key={b.id} data-result37="" onClick={()=>open(b.id)}>
         <Icon id={b.cells[0]||"spaces"} n={18}/><span>{b.name}</span><Icon id="go" n={15}/></button>)}</div>
       </section>}
       <Launch37 items={appOrder} query={query} favorites={pref.favorites} launch={k=>launch(k)} pin={pin}/>
       {!target&&<div className="s37-fileline"><span>可直接把文件拖到桌面阅读。</span></div>}
       {!guiding&&status.level>=3&&status.needs.suggestions[0]&&<button className="d36-hint" onClick={()=>go("flows")}>{status.needs.suggestions[0].title} · 看看建议</button>}
      </section>
     </>}
     {guiding&&<aside key="onboarding" className="s37-side" hidden={!!board}>
       <First36 {...{send,status,pref,continuous,safeMode,busy,stop}} finish={boot} cancel={()=>{
         intro(false);
         if(pref.first&&!status.day&&!status.boards.length&&!status.plans.length){
           update({first:false,current:"",dock:false,start:"desk"});run(flush());
         }
       }}/>
     </aside>}
    </div>
    {board && !focusedDesk && !hidden && !status.day?.plain && <button className="d36-float" onClick={()=>window.dispatchEvent(new CustomEvent("dongbean-request-help"))}
      aria-label={`和${appearance.alias || status.alias || "咚豆"}一起`}>
      <Companion3D identity={identity} mode={busy ? "think" : "idle"} faceRight={false}/>
    </button>}
    {snippet&&<div className="d36-snippet">
      <span>{summary||snippet.slice(0,23)}</span><button onClick={()=>window.dispatchEvent(new CustomEvent("dongbean-request-help",{detail:snippet}))}>一起看</button><button onClick={()=>{try{stats(reportNumbers(snippet))}catch(e){notice(err22(e))}}}>统计</button>
      <button onClick={()=>{launch("pad",snippet,true);select("")}}>做笔记</button><button onClick={()=>select("")}>×</button></div>}
    {board&&!focusedDesk&&(guided||pref.dock||dock?<nav className="d36-dock" aria-label="空间快捷操作">{nav.map(id=><button aria-label={tabs[id]} data-open={id} key={id} onClick={()=>go(id)}>
      <Icon id={id}/><span>{tabs[id]}</span></button>)}{!guided&&!pref.dock&&<button onClick={()=>pop(false)}>﹀</button>}</nav>:<button className="d36-handle" onClick={()=>pop(true)} aria-label="显示底栏"><Icon id="apps" n={16}/> 应用与空间</button>)}
    {pane&&<Modal36 label={tabs[pane]} close={()=>go()} wide={["room","forge","apps","files"].includes(pane)}>
      {backButton}{exitWarning}{body()}
    </Modal36>}
    {busy&&!approval&&<button className="d36-wait" onClick={()=>run(stop())}>正在处理，点此停止</button>}
    {approval}
    {toast&&<div className="d36-toast" role="status" ref={el=>{if(el&&el.showPopover&&!el.matches(":popover-open")){el.setAttribute("popover","manual");el.showPopover()}}}>{toast}</div>}
  </main>;
}
