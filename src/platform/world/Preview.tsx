import {useEffect,useRef,useState} from "react";
import type {Composition} from "./recipe";
import type {createPreview} from "../islandCore.js";

const home={yaw:.55,pitch:.43,zoom:1};
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,max));

/** Draw only when a recipe, camera or viewport changes. */
export function Preview({scene}:{scene:Composition}){
  const {parts,recipe}=scene;
  const canvas=useRef<HTMLCanvasElement>(null);
  const [view,setView]=useState(home);
  const [failed,fail]=useState(false);
  const drag=useRef<{id:number;x:number;y:number;origin:typeof home}>();
  const latest=useRef({view,parts,recipe});
  latest.current={view,parts,recipe};
  const draw=useRef<()=>void>();

  useEffect(()=>{
    const el=canvas.current!;
    let stage:ReturnType<typeof createPreview>|undefined;
    let gone=false;
    const lost=()=>{if(!gone)fail(true)};
    draw.current=()=>{
      const {view,parts,recipe}=latest.current;
      try{stage?.draw(parts,view.yaw,view.pitch,view.zoom,recipe)}
      catch{lost()}
    };
    const observer=new ResizeObserver(draw.current);
    observer.observe(el);
    el.addEventListener("webglcontextlost",lost);
    import("../islandCore.js").then(({createPreview})=>{
      if(gone)return;
      stage=createPreview(el);
      draw.current?.();
    }).catch(lost);
    const wheel=(event:WheelEvent)=>{
      if(event.ctrlKey)return;
      event.preventDefault();
      setView(v=>({...v,zoom:clamp(v.zoom*Math.exp(-event.deltaY*.001),.5,2)}));
    };
    el.addEventListener("wheel",wheel,{passive:false});
    return ()=>{
      gone=true;
      observer.disconnect();
      el.removeEventListener("wheel",wheel);
      el.removeEventListener("webglcontextlost",lost);
      stage?.dispose();
    };
  },[]);
  useEffect(()=>{draw.current?.()},[parts,recipe,view]);

  return <div className="wd-display" data-world-preview="" data-part-count={parts.length}>
    <canvas tabIndex={0} hidden={failed} ref={canvas} aria-label="三维预览，拖动或用方向键旋转，滚轮缩放"
      onKeyDown={e=>{
        if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home"].includes(e.key))return;
        e.preventDefault();e.stopPropagation();
        if(e.key==="Home")setView(home);
        else setView(v=>({...v,yaw:v.yaw+Number(e.key==="ArrowLeft")*.2-Number(e.key==="ArrowRight")*.2,
          pitch:clamp(v.pitch+Number(e.key==="ArrowUp")*.13-Number(e.key==="ArrowDown")*.13,.04,1.5)}));
      }}
      onPointerDown={e=>{
        if(e.button!==0||drag.current)return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,origin:view};
      }}
      onPointerMove={e=>{
        const start=drag.current;
        if(!start||start.id!==e.pointerId)return;
        setView({...start.origin,yaw:start.origin.yaw-(e.clientX-start.x)*.013,
          pitch:clamp(start.origin.pitch+(e.clientY-start.y)*.008,.04,1.5)});
      }}
      onLostPointerCapture={()=>{drag.current=undefined}}/>
    {failed?<div className="wd-alt">
      <p role="status">当前设备无法显示三维效果。可查看部件尺寸或导出布景。</p>
      {parts.map((part,index)=><div key={index}><i style={{backgroundColor:part.color}}/>{part.shape} · {part.size.map(n=>+n.toFixed(2)).join(" × ")}</div>)}
    </div>:<div>
      <span>拖动旋转 · 滚轮缩放</span>
      <button type="button" onClick={()=>setView(home)}>复位视角</button>
    </div>}
  </div>;
}
