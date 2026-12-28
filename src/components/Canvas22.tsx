import {useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type KeyboardEvent,type PointerEvent,type ReactNode} from "react";
import type {Cell} from "../lib/living";
import {canvasModes22,changeRect22,cleanCanvas22,contain22,fitCamera22,parseCanvas22,pruneCanvas22,shiftCamera22,zoomCamera22,
  type CanvasKind22,type CanvasState22,type Rect22} from "../lib/canvas22";
import "./Canvas22.css";

type Props={cells:Cell[];mode:string;onMode:(serialized:string)=>void;render:(c:Cell)=>ReactNode;focus:string};
type Gesture={pointer:number;x:number;y:number;start:CanvasState22;box?:Rect22;id?:string;resize:boolean};
const choices=Object.keys(canvasModes22) as CanvasKind22[];
const short={grid:"分屏",single:"沉浸",float:"浮窗",plane:"画布",cards:"卡片",swipe:"刷动",desktop:"桌面"};
const arrow=(e:KeyboardEvent)=>{
  if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.key))return null;
  e.preventDefault();e.stopPropagation();
  const unit=e.shiftKey?48:10;
  return {x:e.key==="ArrowLeft"?-unit:e.key==="ArrowRight"?unit:0,
    y:e.key==="ArrowUp"?-unit:e.key==="ArrowDown"?unit:0};
};
function read(value:string,ids:string[]){
  try{return pruneCanvas22(parseCanvas22(value),ids)}
  catch{return pruneCanvas22(parseCanvas22(""),ids)}
}
export function Canvas22({cells,mode,onMode,render,focus}:Props){
  const ids=cells.map(c=>c.id);
  const signature=ids.join("|");
  const root=useRef<HTMLDivElement>(null);
  const view=useRef<HTMLDivElement>(null);
  const gesture=useRef<Gesture|null>(null);
  const timer=useRef(0);
  const frame=useRef(0);
  const [size,measure]=useState({width:900,height:570});
  const [live,draw]=useState<CanvasState22|null>(null);
  const [hand,grab]=useState(false);
  const [openBar,showBar]=useState(false);
  const saved=useMemo(()=>read(mode,ids),[signature,mode]);
  const state=live||saved;
  const latest=useRef(saved);
  const emit=useRef(onMode);
  emit.current=onMode;
  const actualFocus=ids.includes(focus)?focus:"";
  const {kind,active,camera}=state;
  const {width,height}=size;
  const detached=kind==="plane"||kind==="float"||kind==="desktop";
  const desk=kind==="desktop", plane=kind==="plane";
  const swipe=kind==="swipe",single=kind==="single";
  const index=Math.max(0,ids.indexOf(active));
  const max=detached&&(!desk||state.open.includes(state.max))?state.max:"";
  const full=actualFocus||max;
  const rendered=useMemo(()=>cells.map(render),[cells,render]);

  useLayoutEffect(()=>{
    const el=view.current;
    if(!el)return;
    function resize(){
      if(!el?.clientWidth||!el.clientHeight)return;
      measure({width:el.clientWidth,height:el.clientHeight});
    }
    resize();
    const obs=new ResizeObserver(resize);
    obs.observe(el);
    return ()=>obs.disconnect();
  },[]);
  useLayoutEffect(()=>{
    clearTimeout(timer.current);cancelAnimationFrame(frame.current);
    gesture.current=null;latest.current=saved;draw(null);
  },[saved,actualFocus]);
  useLayoutEffect(()=>()=>{clearTimeout(timer.current);cancelAnimationFrame(frame.current)},[]);

  function save(next:CanvasState22){
    clearTimeout(timer.current);cancelAnimationFrame(frame.current);
    latest.current=next;draw(null);
    const serialized=cleanCanvas22(JSON.stringify(pruneCanvas22(next,ids)));
    if(serialized!==mode)emit.current(serialized);
  }
  function transient(next:CanvasState22,paint:boolean,delay=200){
    latest.current=next;
    if(paint){
      cancelAnimationFrame(frame.current);
      frame.current=requestAnimationFrame(()=>draw(latest.current));
    }
    clearTimeout(timer.current);
    if(!gesture.current)timer.current=window.setTimeout(()=>save(latest.current),delay);
  }
  function box(id:string):Rect22{
    const k=ids.indexOf(id),cell=cells[k];
    if(plane)return state.plane[id]||{x:20+(k%3)*586,y:20+Math.floor(k/3)*580,w:558,h:Math.min(550,cell.height+32)};
    const x=12+(k%6)*32,y=8+(k%6)*30;
    return contain22(state.windows[id]||{x,y,w:Math.max(380,Math.min(760,width*.72)),h:Math.min(height*.82,cell.height+32)},width,height);
  }
  function raise(s:CanvasState22,id:string){
    return {...s,active:id,stack:[...s.stack.filter(k=>k!==id),id],
      open:desk&&!s.open.includes(id)?[...s.open,id]:s.open};
  }
  function navigate(id:string){
    if(!ids.includes(id)||actualFocus)return;
    let s=raise(latest.current,id);
    s.max=max?id:"";
    if(plane&&!max){
      const b=box(id);
      s={...s,camera:shiftCamera22({x:0,y:0,zoom:camera.zoom},width/2-(b.x+b.w/2)*camera.zoom,height/2-(b.y+b.h/2)*camera.zoom)};
    }
    save(s);
    const el=view.current;
    if(!el)return;
    if(swipe)el.scrollTo({top:ids.indexOf(id)*height,behavior:"instant"});
    else if(!detached&&!single){
      const target=Array.from(el.querySelectorAll<HTMLElement>(".cv22-cell")).find(x=>x.dataset.cvId===id);
      if(target)el.scrollTo({top:target.offsetTop,behavior:"instant"});
    }
  }
  function cycle(by:number){if(ids.length)navigate(ids[(index+by+ids.length)%ids.length])}
  function switchKind(k:CanvasKind22){
    grab(false);showBar(false);gesture.current=null;
    save({...latest.current,kind:k,max:""});
  }
  function reset(){
    const s=latest.current;
    if(plane)save({...s,plane:{},camera:{x:0,y:0,zoom:1},max:""});
    else save({...s,windows:{},stack:[],max:""});
  }
  function zoom(factor:number,x=width/2,y=height/2){
    const c=zoomCamera22(latest.current.camera,factor,x,y);
    transient({...latest.current,camera:c},true,180);
  }
  useLayoutEffect(()=>{
    const el=view.current;
    if(!el||!plane||full)return;
    const wheel=(e:WheelEvent)=>{
      if(gesture.current)return;
      const backdrop=e.target===el||(e.target as HTMLElement)?.classList?.contains("cv22-sheet");
      if(!e.ctrlKey&&!hand&&!backdrop)return;
      e.preventDefault();e.stopPropagation();
      if(e.ctrlKey){
        const r=el.getBoundingClientRect();
        zoom(Math.pow(1.1,e.deltaY>0?-1:1),e.clientX-r.left,e.clientY-r.top);
      }else transient({...latest.current,camera:shiftCamera22(latest.current.camera,-e.deltaX,-e.deltaY)},true);
    };
    el.addEventListener("wheel",wheel,{passive:false});
    return ()=>el.removeEventListener("wheel",wheel);
  },[plane,hand,full,mode,signature]);

  // Restore only the panel's main reading position, never textareas or embedded websites.
  useLayoutEffect(()=>{
    const el=view.current;
    if(!el)return;
    const s=latest.current;
    if(!full)el.scrollTop=swipe?Math.max(0,ids.indexOf(s.active))*height:kind==="grid"?s.gridTop:kind==="cards"?s.cardsTop:0;
    for(const item of el.querySelectorAll<HTMLElement>(".cv22-cell")){
      const inner=item.querySelector<HTMLElement>("[data-canvas-scroll]");
      if(inner&&inner.clientHeight)inner.scrollTop=s.pages[item.dataset.cvId||""]||0;
    }
  },[kind,full,signature,height,width,single?active:"",desk?state.open.join("|"):""]);
  function record(target:EventTarget){
    if(gesture.current||!(target instanceof HTMLElement))return;
    const s=latest.current;
    const y=Math.max(0,Math.round(target.scrollTop));
    if(target===view.current&&!full){
      if(swipe){
        const id=ids[Math.round(y/height)];
        if(id&&s.active!==id)transient({...s,active:id},true,160);
      }else if(kind==="grid"&&s.gridTop!==y)transient({...s,gridTop:y},false);
      else if(kind==="cards"&&s.cardsTop!==y)transient({...s,cardsTop:y},false);
    }else if(target.hasAttribute("data-canvas-scroll")&&target.clientHeight){
      const id=target.closest<HTMLElement>(".cv22-cell")?.dataset.cvId;
      if(id&&s.pages[id]!==y)transient({...s,pages:{...s.pages,[id]:y}},false);
    }
  }
  function begin(e:PointerEvent<HTMLElement>,id?:string,resize=false){
    if(full||gesture.current||(e.button!==0&&e.button!==1))return;
    e.preventDefault();e.stopPropagation();clearTimeout(timer.current);
    e.currentTarget.setPointerCapture(e.pointerId);
    const start=id?raise(latest.current,id):latest.current;
    gesture.current={pointer:e.pointerId,x:e.clientX,y:e.clientY,start,id,resize,box:id?box(id):undefined};
    latest.current=start;draw(start);
  }
  function adjust(start:CanvasState22,id:string,r:Rect22,dx:number,dy:number,resize:boolean){
    const b=changeRect22(r,dx,dy,resize);
    if(plane)return {...start,plane:{...start.plane,[id]:b}};
    const bounded=resize?{...b,w:Math.min(b.w,width-b.x),h:Math.min(b.h,height-b.y)}:b;
    return {...start,windows:{...start.windows,[id]:contain22(bounded,width,height)}};
  }
  function drag(e:PointerEvent){
    const d=gesture.current;
    if(!d||d.pointer!==e.pointerId)return;
    const x=e.clientX-d.x,y=e.clientY-d.y,z=plane?d.start.camera.zoom:1;
    transient(d.id&&d.box?adjust(d.start,d.id,d.box,x/z,y/z,d.resize):
      {...d.start,camera:shiftCamera22(d.start.camera,x,y)},true);
  }
  function end(e:PointerEvent){
    if(gesture.current?.pointer!==e.pointerId)return;
    gesture.current=null;save(latest.current);
  }
  function keyboard(e:KeyboardEvent,id?:string,resize=false){
    const delta=arrow(e);
    if(!delta||full)return;
    const s=latest.current;
    if(id)save(adjust(raise(s,id),id,box(id),delta.x,delta.y,resize));
    else if(plane)save({...s,camera:shiftCamera22(s.camera,-delta.x*3,-delta.y*3)});
    else cycle(delta.x+delta.y<0?-1:1);
  }
  function hide(id:string){
    const s=latest.current;
    const open=s.open.filter(k=>k!==id);
    save({...s,open,active:s.stack.filter(k=>open.includes(k)).at(-1)||ids[0]||"",max:""});
  }
  const modeButtons=<div className="cv22-options" aria-label="呈现方式">
    {choices.map(k=><button key={k} aria-label={canvasModes22[k]} aria-pressed={kind===k} title={canvasModes22[k]}
      onClick={()=>switchKind(k)}>{short[k]}</button>)}
  </div>;
  const tools=plane&&!max&&<>
    <button aria-label="拖动画布" title="移动画布，点击后拖动任意区域" aria-pressed={hand} onClick={()=>grab(!hand)}>平移</button>
    <button aria-label="缩小画布" onClick={()=>zoom(.8)}>−</button>
    <button title="恢复 100%" onClick={()=>zoom(1/camera.zoom)}>{Math.round(camera.zoom*100)}%</button>
    <button aria-label="放大画布" onClick={()=>zoom(1.25)}>＋</button>
    <button title="显示所有面板" onClick={()=>save({...latest.current,camera:fitCamera22(ids.map(box),width,height)})}>全览</button>
  </>;
  return <div ref={root} className="cv22" data-mode={kind}
    onKeyDown={e=>{
      if(actualFocus||e.defaultPrevented||e.nativeEvent.isComposing)return;
      if(e.altKey&&(e.code==="BracketLeft"||e.code==="BracketRight")){
        e.preventDefault();e.stopPropagation();cycle(e.code==="BracketLeft"?-1:1);
      }else if(e.key==="Escape"&&hand)grab(false);
    }}>
    {!actualFocus&&<div className="cv22-bar">
      {modeButtons}
      <select className="cv22-select" aria-label="呈现方式" value={kind} onChange={e=>switchKind(e.target.value as CanvasKind22)}>
        {choices.map(k=><option key={k} value={k}>{canvasModes22[k]}</option>)}
      </select>
      <span className="cv22-space"/>
      <div className="cv22-tools">{tools}</div>
      {detached&&<button className="cv22-reset" title="恢复窗口位置和尺寸" onClick={reset}>复位</button>}
      <button title="上一个面板 Alt+[" aria-label="上一个面板" onClick={()=>cycle(-1)}>‹</button>
      <select aria-label="切换面板" className="cv22-current" value={active} onChange={e=>navigate(e.target.value)}>
        {cells.map((c,i)=><option key={c.id} value={c.id}>{i+1} · {c.title}</option>)}
      </select>
      <button title="下一个面板 Alt+]" aria-label="下一个面板" onClick={()=>cycle(1)}>›</button>
      {detached&&<button className="cv22-more" aria-expanded={openBar} onClick={()=>showBar(!openBar)}>更多</button>}
    </div>}
    {openBar&&detached&&!actualFocus&&<div className="cv22-extra">{tools}<button onClick={reset}>复位</button></div>}
    <div ref={view} className={"cv22-view cv22-"+(full?"full":kind)+(plane&&hand&&!full?" cv22-hand":"")}
      tabIndex={0} aria-label="面板区域" onScrollCapture={e=>record(e.target)}
      onKeyDown={e=>{if(e.target===e.currentTarget)keyboard(e)}}
      onPointerDownCapture={e=>{
        if(!plane||full)return;
        if(hand||e.button===1||e.target===e.currentTarget||(e.target as Element).classList.contains("cv22-sheet"))begin(e);
      }}
      onPointerMove={drag} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      style={plane&&!full?{backgroundPosition:camera.x+"px "+camera.y+"px",backgroundSize:Math.max(8,22*camera.zoom)+"px "+Math.max(8,22*camera.zoom)+"px"}:undefined}>
      {desk&&!full&&<div className="cv22-icons">
        {cells.map(c=><button key={c.id} onClick={()=>navigate(c.id)} title={c.title}>
          <b>{c.title.slice(0,1)}</b><span>{c.title}</span>
        </button>)}
      </div>}
      <div className="cv22-sheet" style={plane&&!full?{transform:"translate("+camera.x+"px,"+camera.y+"px) scale("+camera.zoom+")"}:undefined}>
        {cells.map((c,i)=>{
          const id=c.id,hidden=full?full!==id:single?active!==id:desk&&!state.open.includes(id);
          const frame=detached&&!actualFocus&&(!max||max===id);
          const r=detached&&!full?box(id):null;
          const z=state.stack.indexOf(id);
          const style={"--cv-size":c.size,"--cv-height":c.height+"px",
            ...(r?{width:r.w,height:r.h,left:r.x,top:r.y,zIndex:z<0?i+1:cells.length+1+z}:{})} as CSSProperties;
          return <div key={id} className={"cv22-cell"+(frame?" cv22-window":"")} data-cv-id={id} data-wide={c.size>=8?"":undefined}
            data-active={id===active} hidden={!!hidden} style={style}
            onPointerDownCapture={e=>{
              if(!detached||full||id===latest.current.active||(e.target as Element).closest(".cv22-handle"))return;
              transient(raise(latest.current,id),true,80);
            }}>
            {frame&&<div className="cv22-strip" draggable={false}>
              <button aria-label={"移动 "+c.title} className="cv22-handle" title="拖动或方向键移动，Shift 加速"
                disabled={!!max} onPointerDown={e=>begin(e,id)} onKeyDown={e=>keyboard(e,id)}>⠿</button>
              {desk&&<button title="最小化" aria-label={"最小化 "+c.title} onClick={()=>hide(id)}>−</button>}
              <button title={max?"还原":"最大化"} aria-label={(max?"还原 ":"最大化 ")+c.title}
                onClick={()=>{grab(false);save({...raise(latest.current,id),max:max?"":id})}}>{max?"◫":"□"}</button>
            </div>}
            <div className="cv22-content">{rendered[i]}</div>
            {frame&&!max&&<button className="cv22-handle cv22-grip" aria-label={"缩放 "+c.title}
              title="拖动或方向键缩放，Shift 加速" onPointerDown={e=>begin(e,id,true)} onKeyDown={e=>keyboard(e,id,true)}/>}
          </div>;
        })}
      </div>
    </div>
    {desk&&!actualFocus&&<footer className="cv22-tasks">
      <button onClick={()=>save({...latest.current,open:[],max:""})}>显示桌面</button>
      {cells.map(c=><button key={c.id} aria-pressed={state.open.includes(c.id)} title={c.title}
        onClick={()=>state.open.includes(c.id)&&active===c.id?hide(c.id):navigate(c.id)}>{c.title}</button>)}
    </footer>}
  </div>;
}
