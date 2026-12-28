import {useLayoutEffect,useRef,type MutableRefObject,type PointerEvent} from "react";

// Only a relative position survives navigation in this window. No trail is saved.
export type Perch={x:number;y:number};
type Drag={id:number;x:number;y:number;left:number;top:number;moved:boolean};
const clamp=(n:number,w:number)=>Math.min(w,Math.max(0,n));
const controls="button,a[href],input,textarea,select,summary,video,audio,[contenteditable=true],[role=button],[role=slider],[tabindex='0']:not(canvas)";
function free(x:number,y:number,w:number,h:number,el:HTMLElement){
  for(const [a,b] of [[.5,.5],[.14,.15],[.86,.15],[.14,.85],[.86,.85]]){
    const behind=document.elementsFromPoint(x+a*w,y+b*h).find(node=>!el.contains(node));
    if(behind?.closest(controls))return false;
  }
  return true;
}
export function usePerch(saved:MutableRefObject<Perch|undefined>,floating:boolean,compact:boolean){
  const ref=useRef<HTMLButtonElement>(null),drag=useRef<Drag>(),skipClick=useRef(false);
  const reposition=useRef(()=>{});
  useLayoutEffect(()=>{
    const el=ref.current;
    if(!el||!floating)return;
    let frame=0;
    const place=()=>{
      if(drag.current||!el.isConnected)return;
      const w=el.offsetWidth,h=el.offsetHeight;
      const margin=innerWidth<480?10:18;
      const width=Math.max(0,innerWidth-w-2*margin),height=Math.max(0,innerHeight-h-2*margin);
      const p=saved.current||{x:1,y:1};
      const x=Math.round(margin+p.x*width),y=Math.round(margin+p.y*height);
      // Yield to controls beneath the preferred spot. Keep that spot for later.
      const candidates=[[x,y],[x,y-h-12],[x,y+h+12],[margin+width,margin+height],[margin,margin+height],
        [margin+width,margin+height*.68],[margin,margin+height*.68],[margin+width,margin],[margin,margin]];
      const [left,top]=candidates.find(([a,b])=>a>=margin&&a<=margin+width&&b>=margin&&b<=margin+height&&free(a,b,w,h,el))||[x,y];
      el.style.left=Math.round(left)+"px";el.style.top=Math.round(top)+"px";
      el.dataset.left=String(left+w/2<innerWidth/2);
    };
    function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;place()})}
    function cancel(){drag.current=undefined;el?.removeAttribute("data-moving");schedule()}
    reposition.current=place;
    place();
    const observer=new ResizeObserver(schedule);
    observer.observe(el);
    window.addEventListener("resize",schedule);
    window.addEventListener("scroll",schedule,true);
    window.addEventListener("blur",cancel);
    return ()=>{
      observer.disconnect();cancelAnimationFrame(frame);
      drag.current=undefined;skipClick.current=false;reposition.current=()=>{};
      window.removeEventListener("resize",schedule);
      window.removeEventListener("scroll",schedule,true);
      window.removeEventListener("blur",cancel);
    };
  },[saved,floating,compact]);
  function start(e:PointerEvent<HTMLButtonElement>){
    skipClick.current=false;
    if(!floating||e.button!==0||!e.isPrimary)return;
    const el=e.currentTarget,box=el.getBoundingClientRect();
    drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:box.x,top:box.y,moved:false};
    if(el.hasPointerCapture(e.pointerId)||!el.isConnected)return;
    try{el.setPointerCapture(e.pointerId)}catch{drag.current=undefined}
  }
  function move(e:PointerEvent<HTMLButtonElement>){
    const d=drag.current;
    if(!d||d.id!==e.pointerId)return;
    const el=e.currentTarget,dx=e.clientX-d.x,dy=e.clientY-d.y;
    if(!d.moved&&Math.hypot(dx,dy)<6)return;
    d.moved=true;el.dataset.moving="true";
    el.style.left=clamp(d.left+dx,innerWidth-el.offsetWidth)+"px";
    el.style.top=clamp(d.top+dy,innerHeight-el.offsetHeight)+"px";
  }
  function finish(e:PointerEvent<HTMLButtonElement>){
    const d=drag.current;
    if(!d||d.id!==e.pointerId)return;
    const el=e.currentTarget;
    drag.current=undefined;delete el.dataset.moving;
    if(!d.moved)return;
    skipClick.current=true;
    if(e.type==="pointerup"){
      const margin=innerWidth<480?10:18;
      const relative=(v:number,max:number)=>v<=margin+16?0:v>=max-margin-16?1:clamp((v-margin)/Math.max(1,max-2*margin),1);
      saved.current={x:relative(el.offsetLeft,innerWidth-el.offsetWidth),y:relative(el.offsetTop,innerHeight-el.offsetHeight)};
    }
    reposition.current();
  }
  return {start,skipClick,handlers:{ref,onPointerMove:move,onPointerUp:finish,onLostPointerCapture:finish,onPointerCancel:finish}};
}
