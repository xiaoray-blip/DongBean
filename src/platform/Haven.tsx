import {lazy,Suspense,useEffect,useRef,useState} from "react";
import {PrivacySettings} from "./PrivacySettings";
import {useWorldStudio,WorldBuild} from "./world/WorldStudio";
import type {Identity} from "../lib/identity";
import {feedbackHost} from "../lib/unifiedFeedback";
import {Air,Awakening,pref,savePref,SproutFriend} from "./Awakening";
import type {WorldTask} from "../lib/worldNeeds";
import {useSavedDesk} from "./haven/useSavedDesk";
import {useHavenRequests} from "./haven/useHavenRequests";
import {useHomeSuggestions,type Taste} from "./haven/useHomeSuggestions";
import type {DeskProps,ResourcesSlot} from "./serviceDesk/contracts";
import {Backdrop,applyScene,wallChoice} from "./Backdrop";
import {SoundToggle,useGameSound} from "./GameGuide";
import {FirstConversation,type Route} from "./Portal";
import {HavenWorld,islandTools,stations,type IslandLayout} from "./HavenWorld";
import {Mark,Sprout} from "./Valley";
import {subscribeEngineInterrupt} from "./engineGateway";
import {acceptWorldFiles,fileTask,unsupportedFiles,type Request} from "./WorldRequest";
import "./haven.css";

const ResourceShelf=lazy(()=>import("./ResourceShelf"));
const Desk=lazy(()=>import("./ServiceDesk").then(m=>({default:m.ServiceDesk})));
const Focus=lazy(()=>import("./FocusRoom").then(m=>({default:m.FocusRoom})));
const Sketch=lazy(()=>import("./SketchRoom").then(m=>({default:m.SketchRoom})));
type Session=Request&{files:File[];id:string;resume:boolean};
const choices=[
  ["intent","想先做什么",{learn:"读点东西",work:"理清数据",relax:"看看影音",create:"动手创造",discover:"探索"}],
  ["role","更像哪种状态",{student:"学习",professional:"工作",creator:"创作",explorer:"休闲"}],
  ["time","什么时候更有空",{morning:"早晨",noon:"午间",evening:"晚上",weekend:"周末",anytime:"随时"}]
] as const;
const modes:Record<WorldTask,string>={board:"画画与整理图片",compare:"对比表格",study:"阅读练习",media:"影音剪辑",create:"工具工坊",focus:"静心专注"};
const empty:File[]=[];
const prompts:Record<WorldTask,string>={
  study:"翻开一本书，把读过的内容做成练习。",
  media:"放一段影音，挑出最喜欢的片段。",
  board:"铺开画纸，随手画画或整理几张照片。",
  compare:"把两份表格放在一起，找出变化。",
  create:"把常做的小事，变成能重复使用的工具。",
  focus:"把其他东西收起来，留一段安静的时间。"
};
function savedRoom():{manual?:WorldTask[];layout:IslandLayout}{
  try{
    const saved=JSON.parse(pref("room"));
    const manual=Array.isArray(saved.manual)?islandTools.filter(k=>saved.manual.includes(k)):undefined;
    const layout:IslandLayout={};
    for(const k of islandTools){
      const p=saved.layout?.[k];
      if(Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(n)&&Math.abs(n)<20))layout[k]=[p[0],p[1]];
    }
    return {manual,layout};
  }catch{return {layout:{}}}
}
type Props={meeting:boolean;meet:(enabled:boolean)=>void;identity:Identity;alias:string;quiet:boolean;obscured:boolean;navigate:(route:Route)=>void;canvas:()=>void};

function LocalClock(){
  const [now,tick]=useState(()=>new Date());
  useEffect(()=>{const id=setInterval(()=>tick(new Date()),15000);return ()=>clearInterval(id)},[]);
  return <time>{now.toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false})}</time>;
}

export function Haven({meeting,meet,identity,alias,quiet,obscured,navigate,canvas}:Props){
  const studio=useWorldStudio();
  const {simple,setSimple}=studio;
  const [room,setRoom]=useState(savedRoom);
  const [manual,place]=useState<WorldTask[]|undefined>(room.manual);
  const [layout,arrange]=useState<IslandLayout>(room.layout);
  const [arrival,begin]=useState<"birth"|"style">("birth");
  const [discover,explore]=useState<WorldTask>();
  const [repeat,replay]=useState(()=>pref("repeat")==="1");
  const [confirmForget,askForget]=useState(false);
  const [editing,edit]=useState(false),[reset,resetView]=useState(0);
  const [settings,setSettings]=useState(false);
  const [panel,open]=useState<"options"|"taste"|"help">();
  const [schedule,interview]=useState<string>();
  const guide=schedule!==undefined;
  const [resting,rest]=useState(false);
  const [welcome,salute]=useState(()=>pref("seen")==="1");
  const [drag,highlight]=useState(false);
  const [session,start]=useState<Session>();
  const [notice,notify]=useState("");
  const [draft,fill]=useState<Taste>({});
  const input=useRef<HTMLInputElement>(null),sheet=useRef<HTMLDialogElement>(null);
  const sound=useGameSound(quiet||resting);
  const active=!studio.opened&&!settings&&!meeting&&!obscured&&!guide&&!session&&!panel&&!resting;
  const {checkpoint, clearDesk}=useSavedDesk(active);
  const home=useHomeSuggestions({
    active, editing, quiet, obscured, manual, suspended: resting||guide||meeting, inSession: !!session
  });
  const {tools,priority,board,memory,experience,postpone,clearSession}=home;
  const presented=discover?[discover]:tools;
  const reduced=pref("motion")==="off"||identity.motion==="off"||matchMedia("(prefers-reduced-motion:reduce)").matches;
  function previewTool():WorldTask{
    return priority||checkpoint||tools[0]||home.invitation||islandTools.find(k=>!home.later.includes(k))||"board";
  }
  useEffect(()=>{
    if(!welcome||!active)return;
    const timer=setTimeout(()=>salute(false),3800);
    return ()=>clearTimeout(timer);
  },[welcome,active]);
  function cycle(by:number){
    explore(now=>islandTools[(islandTools.indexOf(now||islandTools[0])+by+islandTools.length)%islandTools.length]);
    sound.play("turn");
  }
  function finish(scene?:string){
    const first=pref("seen")!=="1";
    if(scene){
      if(scene==="linen"||first){
        setSimple(scene==="linen");
        try{localStorage.setItem("db.home.view",scene==="linen"?"simple":"island")}catch{/* session only */}
      }
      explore(undefined);
    }else if(first&&wallChoice()==="none")applyScene("dawn");
    savePref("seen","1");meet(false);begin("birth");
  }
  function replayIntro(stage:"birth"|"style"){
    open(undefined);explore(undefined);begin(stage);meet(true);
  }
  useEffect(()=>subscribeEngineInterrupt(()=>{
    clearSession();
    fill({});explore(undefined);open(undefined);start(undefined);interview(undefined);rest(false);
    notify("已停止本轮操作。");
  }),[clearSession]);
  useEffect(()=>{
    if(!notice)return;
    const t=setTimeout(()=>notify(""),5500);
    return ()=>clearTimeout(t);
  },[notice]);
  useEffect(()=>{if(panel)sheet.current?.showModal();else sheet.current?.close()},[panel]);
  function enter(kind: WorldTask, options: Omit<Request, "kind"> & {resume?: boolean} = {},replace=false) {
    if(obscured||resting||(!replace&&session)||!Object.hasOwn(stations,kind))return;
    const {files=empty,resume=false,goal,lesson,minutes,resourceTopic}=options;
    if(kind==="board"&&options.scene&&!files.length){
      open(undefined);explore(undefined);highlight(false);salute(false);
      studio.open(options.scene);return;
    }
    const id=crypto.randomUUID();
    open(undefined);highlight(false);edit(false);notify("");
    if(!quiet)sound.play("pick");
    explore(undefined);
    home.recordVisit(kind);
    salute(false);
    start({kind,files,id,resume,goal,minutes,resourceTopic,allocation:options.allocation,lesson:lesson??(kind==="media"&&/学.*(?:剪辑|剪片|剪视频|编辑视频)/.test(goal||""))});
    // The guide can remain mounted with an unconfirmed draft. Ask the host
    // to check permissions again before accepting an opening event.
    if(kind!=="board"&&kind!=="focus"&&kind!=="create")experience(kind,"open",id);
  }
  useHavenRequests(active, {
    enter, take,
    schedule(goal) { edit(false); explore(undefined); interview(goal); },
    forge(text) { navigate({to: "forge", text}); }
  });
  useEffect(()=>{
    if(obscured||meeting||panel||guide&&!session)return;
    const pause=()=>{
      if(document.querySelector("[data-service-recording=true], [data-resource-shelf]"))return;
      salute(false);highlight(false);rest(true);
    };
    const key=(e:KeyboardEvent)=>{if(resting&&e.key==="Escape"){e.preventDefault();rest(false)}};
    window.addEventListener("dongbean:rest",pause);
    window.addEventListener("keydown",key,true);
    return ()=>{window.removeEventListener("dongbean:rest",pause);window.removeEventListener("keydown",key,true)};
  },[resting,obscured,meeting,panel,guide,session]);
  function take(files:File[]){
    highlight(false);
    if(!files.length)return;
    const kind=fileTask(files);
    if(!kind){notify(unsupportedFiles);return}
    enter(kind,{files});
  }
  const toggleView=()=>{
    edit(false);setSimple(!simple);open(undefined);
    try{localStorage.setItem("db.home.view",simple?"island":"simple")}catch{/* session only */}
  };
  const go=(to:Route["to"])=>{open(undefined);navigate({to})};
  const guideMe=()=>{
    open(undefined);edit(false);explore(undefined);
    if(panel)requestAnimationFrame(()=>window.dispatchEvent(new Event("dongbean-request-help")));
    else window.dispatchEvent(new Event("dongbean-request-help"));
  };
  const taste=()=>{fill(home.taste);open("taste")};
  async function applyTaste(clear=false) {
    const saved=await home.applyTaste(clear?{}:draft);
    if(!saved)notify("未保存偏好，请检查本机授权。");
    open(undefined);
  }
  useEffect(()=>{
    if(!active)return;
    function shortcuts(e:KeyboardEvent){
      if(e.defaultPrevented||e.isComposing||e.altKey||e.metaKey||document.querySelector("dialog[open]"))return;
      if(e.key==="Escape"&&(editing||discover)){
        e.preventDefault();
        if(editing)cancelEditing();else explore(undefined);
        requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>("[data-haven-explore]")?.focus());
        return;
      }
      if(discover&&["ArrowLeft","ArrowRight"].includes(e.key)){
        e.preventDefault();e.stopPropagation();cycle(e.key==="ArrowRight"?1:-1);
      }
      if(e.ctrlKey&&!e.shiftKey&&e.code==="KeyK"&&!document.querySelector("dialog[open]")){e.preventDefault();open("options")}
    }
    window.addEventListener("keydown",shortcuts,true);
    return ()=>window.removeEventListener("keydown",shortcuts,true);
  },[active,discover,editing,sound.quiet]);
  function cancelEditing(){place(room.manual);arrange(room.layout);edit(false)}
  const action:DeskProps["onOutcome"]=(event,method,id)=>{
    if(session&&session.kind!=="board")experience(session.kind,event,id??session.id,method);
  };
  const resources:ResourcesSlot=(leave,pause,blocked)=>session&&<ResourceShelf
    kind={session.kind} allocation={session.allocation} topic={session.resourceTopic} lesson={session.lesson}
    quiet={quiet} suspended={pause} active={!obscured&&!resting&&!blocked}
    onSwitch={kind=>leave(()=>enter(kind,{},true))} openTools={()=>go("all")}/>;
  if(meeting&&!obscured)return <Awakening identity={identity} quiet={quiet} initial={arrival} onFinish={finish}
    onBring={(kind,files)=>{finish();enter(kind,{files})}}/>;
  function finishEditing(){
    const saved={manual,layout};
    setRoom(saved);savePref("room",JSON.stringify(saved));edit(false);
  }
  return <>
    {settings&&<PrivacySettings close={()=>setSettings(false)}/>}
    {resting&&!obscured&&<main data-haven-resting="" className="pf-platform-root hv-haven" data-still={reduced}>
      <div className="pf-omni-stage hv-stage hv-break">
        <Backdrop hideTrigger still={reduced}/>
        <div className="hv-twilight"/>
        <button data-haven-resume="" onClick={()=>rest(false)} autoFocus><Mark name="leaf"/>{session?"继续"+modes[session.kind]:"回到我的世界"}</button>
      </div>
    </main>}
    {guide&&<div hidden={!!session||obscured||resting}><FirstConversation initialGoal={schedule} suspended={!!session||obscured||quiet||resting} identity={identity} alias={alias} onClose={()=>interview(undefined)}
       navigate={r=>{interview(undefined);navigate(r)}} onService={request=>enter(request.kind,request)}/></div>}
    {session&&<div key={session.id} className="hv-service" hidden={obscured||resting} data-large={pref("large")==="1"}>
      <Suspense fallback={<div className="hv-loading" role="status">正在布置桌面…</div>}>
        {session.kind==="board"?<Sketch resources={resources} files={session.files} onClose={()=>start(undefined)}/>:
          session.kind==="focus"?<Focus resources={resources} initialMinutes={session.minutes} onClose={()=>start(undefined)} onOutcome={(event,id)=>experience("focus",event,id)}/>:
          <Desk quiet={quiet} resources={resources} resume={session.resume} guided={guide} goal={session.goal} lesson={session.lesson} suspended={obscured||resting} mode={session.kind} files={session.files} preferred={memory.items.find(i=>i.service===session.kind)?.method} onClose={()=>start(undefined)} onNavigate={go} onOutcome={action}/>}
      </Suspense>
    </div>}
    {!guide&&!session&&!obscured&&!resting&&<main className="pf-platform-root hv-haven" data-haven="" data-simple={simple} data-large={pref("large")==="1"} data-still={reduced} data-exploring={!!discover} data-empty={!presented.length}
      onDragOver={e=>{if(!panel&&(e.dataTransfer.types.includes("Files")||e.dataTransfer.types.includes("text/plain"))&&!document.querySelector("dialog[open]")){
        e.preventDefault();e.dataTransfer.dropEffect="copy";highlight(true)
      }}}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))highlight(false)}}
      onDrop={e=>{if(!e.defaultPrevented&&!panel&&!document.querySelector("dialog[open]")){e.preventDefault();highlight(false);
        if(e.dataTransfer.files.length)take([...e.dataTransfer.files]);
        else {
          const clip=e.dataTransfer.getData("text/plain").trim().slice(0,2400);
          if(clip&&!/^file:\/\//i.test(clip))window.dispatchEvent(new CustomEvent("dongbean-request-help",{detail:clip}));
        }}}}>
      <div className="pf-omni-stage hv-stage">
        <Backdrop still={reduced}/>
        {!simple&&!presented.length&&!editing&&<Air still={reduced||!active} flash={false}/>}
        <div className="hv-sky" aria-hidden="true"><i/><i/><i/></div>
        <div className="aw-shade" style={{opacity:(Number(pref("shade"))||0)/100}}/>
        {presented.length||editing||studio.applied&&!simple?<HavenWorld layout={discover?undefined:layout} onLayout={arrange} tools={presented} identity={reduced?{...identity,motion:"off"}:identity} simple={simple} reset={reset} edit={editing} active={active}
          enter={enter} priority={discover?undefined:priority} onFail={()=>{setSimple(true);edit(false);notify("当前设备已切换到轻量视图。")}}/>:
          identity.frame!=="hidden"&&<SproutFriend identity={identity} reduced={reduced} born={false} greeting={false} movable name={"问"+alias}
            onClick={()=>window.dispatchEvent(new Event("dongbean-request-help"))}/>}
        <header className="hv-head">
          <div className="hv-brand"><Sprout/><strong>{simple?"我的桌面":"我的世界"}</strong><LocalClock/></div>
          <div className="hv-bar">
            <span className="db-wall-slot"/>
            <button data-haven-rest="" title="休息一下" aria-label="休息一下" onClick={()=>{salute(false);rest(true)}}><Mark name="leaf"/></button>
            <SoundToggle {...sound}/>
            <button data-haven-settings="" aria-label="小岛设置" title="小岛设置" onClick={()=>{askForget(false);open("options")}}><Mark name="tune" n={21}/></button>
          </div>
        </header>
        {!editing&&!discover&&(checkpoint||priority||board)&&<aside className="hv-next">
          {checkpoint?<button className="hv-priority" data-haven-continue={checkpoint} onClick={()=>enter(checkpoint,{resume:true})}>
            <Mark name="pin" n={17}/>继续上次的{modes[checkpoint]}<Mark name="right" n={15}/></button>:
            priority&&<div className="hv-offer">
              <button data-haven-next={priority} onClick={()=>enter(priority)}>
                <Mark name="spark" n={17}/>{home.reason} · {modes[priority]}<Mark name="right" n={15}/></button>
              <button data-haven-later="" onClick={()=>postpone(priority)}>稍后</button>
              <button data-haven-dismiss="" onClick={()=>postpone(priority,true)} aria-label="忽略这个建议" title="忽略这个建议"><Mark name="close" n={15}/></button>
            </div>}
          {board&&<button className="hv-priority" data-haven-plan="" onClick={()=>navigate({to:"home",board})}><Mark name="layers"/>继续安排</button>}
        </aside>}
        <div className="hv-bottom">
          {notice?<div className="hv-hint" role="status">{notice}</div>:
            editing?<div className="hv-place">
              <span>点选想留下的物件，拖动物件调整位置</span>
              <WorldBuild/>
              <div>{islandTools.map(k=><button key={k} data-haven-place={k} aria-pressed={tools.includes(k)}
                onClick={()=>place(islandTools.filter(v=>v===k?!tools.includes(k):tools.includes(v)))}>
                {tools.includes(k)&&<Mark name="check" n={14}/>}{stations[k].name}</button>)}</div>
            </div>:discover?<div className="hv-hint hv-prompt" aria-live="polite" key={discover}>{prompts[discover]}</div>:
            !quiet&&pref("cc")!=="off"&&<button className="hv-hint hv-welcome" onClick={guideMe}>
              {welcome?"回来啦。":tools.length?"点物件开始，或把文件拖到这里":"你平时喜欢用电脑做些什么呀？"}</button>}
          {editing?<nav className="hv-dock">
            <button data-haven-reset="" onClick={()=>{place(undefined);home.resetOffer();arrange({});resetView(n=>n+1)}}><Mark name="refresh"/>自动布置</button>
            <button onClick={cancelEditing}>取消</button>
            <button data-haven-done="" className="hv-main" onClick={finishEditing}><Mark name="check"/>布置好了</button></nav>:
          discover?<nav className="hv-dock hv-find" aria-label="探索物件">
            <button data-haven-backward="" className="aw-prev" aria-label="上一个物件" onClick={()=>cycle(-1)}><Mark name="right"/></button>
            <button className="hv-main" data-haven-pick={discover} onClick={()=>enter(discover)}>{stations[discover].name}</button>
            <button data-haven-forward="" aria-label="下一个物件" onClick={()=>cycle(1)}><Mark name="right"/></button>

            <button data-haven-blank="" onClick={()=>{explore(undefined);requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>("[data-haven-explore]")?.focus())}}>返回</button>
          </nav>:<nav className="hv-dock hv-actions-home" aria-label="我的世界">
            <input hidden type="file" multiple ref={input} accept={acceptWorldFiles} data-haven-input=""
              onChange={e=>{take([...(e.currentTarget.files||[])]);e.currentTarget.value=""}}/>
            <button onClick={()=>input.current?.click()} data-haven-file="" title="带入文件" aria-label="带入文件"><Mark name="folder" n={22}/></button>
            <button className="hv-main" data-haven-guide="" onClick={guideMe}><Mark name="chat" n={22}/>和{alias}聊聊</button>
            <button data-haven-explore="" aria-label="探索物件" title="探索物件" onClick={()=>{
              explore(previewTool());
              requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>("[data-haven-pick]")?.focus());
            }}><Mark name="compass" n={23}/></button>

          </nav>}
        </div>
        {drag&&<div className="hv-drag" role="status"><Mark name="folder" n={48}/>松手，把材料交给咚豆</div>}
      </div>

      <dialog className="hv-sheet" data-haven-sheet={panel} ref={sheet} onCancel={()=>open(undefined)}
        onClick={e=>{if(e.target===e.currentTarget)open(undefined)}} aria-labelledby="hv-title">
        <section>
          <header><h2 id="hv-title">{panel==="taste"?"习惯与偏好":panel==="help"?"第一次上岛":"我的小岛"}</h2>
            <button aria-label="关闭" onClick={()=>open(undefined)}><Mark name="close"/></button></header>
          {panel==="options"?<>
            <div className="hv-options">
              <button data-open-workspace-settings="" onClick={()=>{open(undefined);setSettings(true)}}><Mark name="tune"/>隐私与资源</button>
              <WorldBuild before={()=>open(undefined)}/>
              <button data-haven-taste="" onClick={taste}><Mark name="user"/>习惯与偏好</button>
              <button data-haven-switch="" onClick={toggleView}><Mark name="grid"/>{simple?"回到 3D 小岛":"轻量视图"}</button>
              {!simple&&<button data-haven-edit="" onClick={()=>{open(undefined);explore(undefined);edit(true)}}><Mark name="layers"/>布置小岛</button>}
              <button onClick={()=>open("help")}><Mark name="book"/>玩法指南</button>
            </div>
            <h3>环境与开场</h3>
            <div className="hv-options">
              <button data-haven-scenes="" onClick={()=>replayIntro("style")}><Mark name="scenery"/>选择环境</button>
              <button data-haven-replay="" onClick={()=>replayIntro("birth")}><Mark name="refresh"/>重温初遇</button>
              <button data-haven-repeat="" aria-pressed={repeat} onClick={()=>{savePref("repeat",repeat?"0":"1");replay(!repeat)}}>
                <Mark name={repeat?"check":"pin"}/>每次播放开场{repeat?" · 开":" · 关"}</button>
              {checkpoint&&<button data-haven-clear="" onClick={()=>{
                if(!confirmForget){askForget(true);return}
                void clearDesk().then(()=>askForget(false)).catch(()=>{open(undefined);notify("这次没有清除成功")});
              }}>{confirmForget?"确认清除本机现场":"清除上次现场"}</button>}
            </div>
            <h3>更多空间</h3>
            <div className="hv-options">
              {feedbackHost()&&<button data-haven-schedule="" onClick={()=>{open(undefined);interview("")}}><Mark name="workflow"/>安排日常</button>}
              <button onClick={()=>go("home")}><Mark name="home"/>我的工作区</button>
              <button data-leave-guide="" onClick={canvas}><Mark name="paper"/>自由画布</button>
              {window.dongBeanEngine&&<>
                <button onClick={()=>go("growth")}><Mark name="spark"/>学习与授权</button>
                <button onClick={()=>go("models")}><Mark name="cpu"/>模型管理</button>
                <button onClick={()=>go("settings")}><Mark name="tune"/>隐私与安全</button>
                <button onClick={()=>go("all")}><Mark name="workflow"/>全部能力</button>
              </>}
            </div>
          </>:panel==="taste"?<>
            <p>{memory.enabled?"已开启本机记忆。只用下面选项与实际成果推荐，不记录文件名或正文。":"选择只在本次小岛生效。你也可以跳过，直接开始。"}</p>
            {choices.map(([key,label,list])=><div key={key}>
              <h3>{label}</h3><div className="hv-chips">
                {Object.entries(list).map(([value,name])=><button key={value} data-taste={value}
                  aria-pressed={draft[key]===value} onClick={()=>fill(current=>{
                    const next={...current};
                    if(next[key]===value)delete next[key];else next[key]=value;
                    return next;
                  })}>{name}</button>)}
              </div>
            </div>)}
            {memory.enabled&&memory.items.length>0&&<>
              <h3>本机记录</h3>
              {memory.items.map(i=><div className="hv-kept" key={i.service}>
                <span>{modes[i.service]}<small>{i.negative?"已降低推荐":i.kept?"已固定":i.positive?i.positive+" 天有成果":
                  i.service==="create"&&home.ruleSource==="kept"?"已保留整理步骤":"有使用记录"}</small></span>
                {!i.kept&&!i.negative&&<button data-haven-keep={i.service} onClick={()=>experience(i.service,"keep",crypto.randomUUID())}>固定</button>}
                <button data-haven-forget={i.service} onClick={()=>home.forgetService(i.service)}>忘记</button>
              </div>)}
            </>}
            <div className="hv-actions">
              {window.dongBeanEngine&&<button onClick={()=>go("growth")}>学习与授权</button>}
              <button onClick={()=>void applyTaste(true)}>清空选项</button>
              <button className="hv-main" data-taste-apply="" onClick={()=>void applyTaste()}>{memory.enabled?"保存到本机":"这次使用"}</button>
            </div>
          </>:panel==="help"?<>
            <p>点指南针探索物件。点咚豆说说想做的事，也可以拖入文件或选中的文字。点击草地走动，拖动小岛旋转视角。也可以用方向键走到物件旁，按回车进入。</p>
            <p>拖入两张表格核对变化，带一本资料生成练习，或打开一段影音。拖入几张照片可以整理和画画。想把重复步骤做成工具，就去工坊试试。</p>
            <p>按 Ctrl + J 随时找{alias}。按 Ctrl + Shift + X 紧急停止。</p>
            <div className="hv-actions"><button onClick={taste}>挑选偏好</button>
              <button className="hv-main" onClick={guideMe}>和{alias}聊聊</button></div>
          </>:null}
        </section>
      </dialog>
    </main>}
  </>;
}
