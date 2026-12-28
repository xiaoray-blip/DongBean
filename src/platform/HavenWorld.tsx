import {useEffect,useRef,useState} from "react";
import type {Identity} from "../lib/identity";
import type {WorldTask} from "../lib/worldNeeds";
import {useWorldStudio} from "./world/WorldStudio";
import {model} from "./beanModel";
import {Companion3D} from "./Companion3D";
import {LaunchArt,type Art} from "./LaunchArt";
import type {Island} from "./islandCore.js";
import "./island.css";

export const stations:Record<WorldTask,{kind:string;name:string;art:Art}>={
  study:{kind:"library",name:"翻开书本",art:"note"},
  compare:{kind:"data",name:"对比表格",art:"folder"},
  media:{kind:"player",name:"播放器",art:"tv"},
  create:{kind:"forge",name:"工具箱",art:"cpu"},
  board:{kind:"board",name:"画板",art:"art"},
  focus:{kind:"timer",name:"专注钟",art:"compass"}
};
export const islandTools:WorldTask[]=["study","media","board","compare","create","focus"];
export type IslandLayout=Partial<Record<WorldTask,[number,number]>>;
type Props={identity:Identity;tools:readonly WorldTask[];active:boolean;simple:boolean;edit:boolean;priority?:WorldTask;
  enter:(id:WorldTask)=>void;onFail:()=>void;reset:number;layout?:IslandLayout;onLayout?:(next:IslandLayout)=>void};

function readLayout(input?:IslandLayout){
  const result=new Map<string,[number,number]>();
  for(const id of islandTools){
    const point=input?.[id];
    if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite))continue;
    const [x,z]=point,r=Math.hypot(x,z);
    // Match the island's drag bounds, allowing for floating-point rounding.
    if(r>=1.15999&&r<=3.80001)result.set(id,[x,z]);
  }
  return result;
}

function layoutKey(positions:Map<string,[number,number]>){
  return JSON.stringify(islandTools.map(id=>positions.get(id)));
}

export function HavenWorld(props:Props){
  const {active,simple,edit,priority,reset,tools:regular}=props;
  const {applied}=useWorldStudio();
  const toolsKey=regular.join("|");
  const positions=useRef(readLayout(props.layout));
  const saved=useRef(layoutKey(positions.current));
  const previousReset=useRef(reset);
  const [layoutVersion,reload]=useState(0);
  const canvas=useRef<HTMLCanvasElement>(null);
  const labels=useRef<(HTMLButtonElement|null)[]>([]);
  const world=useRef<Island>();
  const latest=useRef(props);latest.current=props;
  const [ready,show]=useState(false);
  useEffect(()=>{
    if(props.layout===undefined)return;
    const restored=readLayout(props.layout),key=layoutKey(restored);
    if(key===saved.current)return;
    saved.current=key;
    positions.current=restored;
    reload(n=>n+1);
  },[props.layout]);
  // Keep positions stable when new feedback arrives. A highlight is enough.
  useEffect(()=>{
    show(false);
    if(simple)return;
    const el=canvas.current!,layout=positions.current,items=latest.current.tools;
    // islandCore updates the map on each pointer movement. Commit once on release.
    const commit=()=>{
      const next=layoutKey(layout);
      if(!latest.current.edit||next===saved.current||positions.current!==layout)return;
      saved.current=next;
      latest.current.onLayout?.(Object.fromEntries(layout));
    };
    let gone=false;
    const reduced=latest.current.identity.motion==="off"||matchMedia("(prefers-reduced-motion:reduce)").matches;
    let dx=0,dy=0,gazeX=0,gazeY=0;
    function look(event:PointerEvent){
      const box=el!.getBoundingClientRect();
      dx=Math.tanh((event.clientX-box.left)/Math.max(1,box.width)*3-1.5);
      dy=Math.tanh((event.clientY-box.top)/Math.max(1,box.height)*3-1.5);
    }
    const center=()=>{dx=0;dy=0};
    if(!reduced){
      el.addEventListener("pointermove",look,{passive:true});
      el.addEventListener("pointerleave",center);
    }
    const refresh=()=>world.current?.run(latest.current.active&&!document.hidden);
    document.addEventListener("visibilitychange",refresh);
    import("./islandCore.js").then(({createWorld})=>{
      if(gone)return;
      world.current=createWorld({el,items:items.map(id=>({id,kind:stations[id].kind})),
        labels:labels.current.slice(0,items.length),layout,reduced,
        pose:(t,turn,stride)=>{
          const id=latest.current.identity,off=id.motion==="off"||reduced;
          // Keep a tiny navigation marker for keyboard movement when the companion leaves.
          if(id.frame==="hidden")return [{center:[0,.13,0],axes:[[.16,0,0],[0,.09,0],[0,0,.16]],color:"#ffdb68",shine:.2}];
          gazeX+=((stride?0:dx)-gazeX)*.18;
          gazeY+=((stride?0:dy)-gazeY)*.18;
          return model(id,{t:off?0:t,mode:!off&&t<1.7&&!stride?"greet":"idle",side:1,
            stride:off?0:stride,gazeX,gazeY:gazeY*.7+.12,blink:off?0:Math.max(0,1-Math.abs(t%4.7-3.4)*10),turn});
        },
        askBean:()=>{if(latest.current.active&&!gone)window.dispatchEvent(new Event("dongbean-request-help"))},
        choose:id=>{if(latest.current.active&&items.includes(id as WorldTask))latest.current.enter(id as WorldTask)},
        feedback:key=>{if(key==="lost"&&!gone)latest.current.onFail()}
      });
      el.addEventListener("pointerup",commit);
      el.addEventListener("pointercancel",commit);
      el.addEventListener("blur",commit);
      world.current.edit(latest.current.edit);refresh();show(true);
    }).catch(()=>{if(!gone)latest.current.onFail()});
    return ()=>{
      gone=true;document.removeEventListener("visibilitychange",refresh);
      el.removeEventListener("pointermove",look);el.removeEventListener("pointerleave",center);
      el.removeEventListener("pointerup",commit);
      el.removeEventListener("pointercancel",commit);
      el.removeEventListener("blur",commit);
      world.current?.dispose();world.current=undefined;
    };
  },[simple,toolsKey,layoutVersion]);
  useEffect(()=>{world.current?.run(active&&!document.hidden)},[active]);
  useEffect(()=>{world.current?.edit(edit)},[edit]);
  useEffect(()=>{
    if(ready)world.current?.decorate(applied?.parts??[],applied?.recipe);
  },[ready,applied,toolsKey,layoutVersion]);
  useEffect(()=>{
    if(previousReset.current===reset)return;
    previousReset.current=reset;
    world.current?.reset();
    if(latest.current.edit){
      positions.current.clear();
      saved.current=layoutKey(positions.current);
      latest.current.onLayout?.({});
    }
  },[reset]);
  if(simple)return <div className="hv-simple">
    {props.identity.frame!=="hidden"&&<button type="button" className="hv-friend" aria-label="问咚豆" onClick={()=>window.dispatchEvent(new Event("dongbean-request-help"))}><Companion3D identity={props.identity} mode="greet" faceRight/></button>}
    <div>{regular.map(id=>
      <button key={id} data-haven-go={id} data-recommended={priority===id} onClick={()=>props.enter(id)}><LaunchArt kind={stations[id].art}/>{stations[id].name}</button>)}</div>
  </div>;
  return <section className="db-island-view hv-world" data-ready={ready} data-world-parts={applied?.parts.length??0} aria-label="小岛">
    <canvas className="db-world" tabIndex={active?0:-1} ref={canvas}
      aria-label={edit?"拖动物件改变位置，松手保存":"点草地走动，拖动旋转，方向键移动，回车使用附近的物件"}/>
    {!ready&&<span className="hv-loading" role="status">小岛正在苏醒…</span>}
    <div className="db-hotspots" hidden={!ready||edit}>
      {regular.map((id,i)=><button key={id} ref={el=>{labels.current[i]=el}} data-haven-go={id}
        data-recommended={priority===id} onClick={()=>world.current?.approach(i)}>
        <span>{stations[id].name}</span></button>)}
    </div>
  </section>;
}
