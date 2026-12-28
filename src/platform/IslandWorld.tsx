import {useEffect,useRef,useState} from "react";
import type {Cell} from "../lib/living";
import type {Identity} from "../lib/identity";
import {model} from "./beanModel";
import {Mark} from "./Valley";
import {Backdrop} from "./Backdrop";
import {SoundToggle,useGameSound} from "./GameGuide";
import type {Island} from "./islandCore.js";
import "./island.css";

type Props={boardId:string;cells:Cell[];identity:Identity;title:string;active:boolean;onChoose:(id:string)=>void;onCanvas:()=>void};
const rooms=new Map<string,Map<string,[number,number]>>();
export function IslandWorld(props:Props){
 const {active,cells,title,onChoose,onCanvas}=props;
 const ref=useRef<HTMLCanvasElement>(null),labels=useRef<(HTMLButtonElement|null)[]>([]);
 const world=useRef<Island>(),latest=useRef(props);
 latest.current=props;
 const [failed,fail]=useState(false),[ready,show]=useState(false),[edit,arrange]=useState(false);
 const sound=useGameSound();
 const play=useRef(sound.play);play.current=sound.play;
 const sceneKey=JSON.stringify(cells.map(({id,kind})=>[id,kind]));
 useEffect(()=>{
   let closed=false;show(false);fail(false);arrange(false);
   const reduced=matchMedia("(prefers-reduced-motion:reduce)").matches;
   const canvas=ref.current!;
   const refresh=()=>world.current?.run(latest.current.active);
   document.addEventListener("visibilitychange",refresh);
   const arrangement=rooms.get(props.boardId)||new Map<string,[number,number]>();
   rooms.set(props.boardId,arrangement);
   import("./islandCore.js").then(({createWorld})=>{
     if(closed)return;
     world.current=createWorld({el:canvas,items:latest.current.cells,labels:labels.current,
      pose:(t,turn,stride)=>{
       const id=latest.current.identity;
       const off=id.motion==="off"||reduced;
       return model(id,{t:off?0:t,mode:!off&&t<1.6&&!stride?"greet":"idle",side:1,stride:off?0:stride,gazeX:0,gazeY:.16,blink:off?0:Math.max(0,1-Math.abs(t%4.7-3.42)*10),turn});
      },choose:id=>latest.current.onChoose(id),layout:arrangement,reduced,
      feedback:key=>{if(key==="lost")fail(true);else play.current("pick")}
     });refresh();show(true)
   }).catch(()=>{if(!closed)fail(true)});
   return ()=>{closed=true;document.removeEventListener("visibilitychange",refresh);world.current?.dispose();world.current=undefined}
 },[sceneKey,props.boardId]);
 useEffect(()=>{world.current?.run(active&&!failed)},[active,failed]);
 return <section className="db-island-view" data-island="" data-ready={ready&&!failed} aria-label={title+" · 小岛"}>
   {active&&<div className="pf-platform-root db-island-wall"><div className="pf-omni-stage"><Backdrop hideTrigger={!edit}/></div></div>}
   <canvas className="db-world" ref={ref} tabIndex={active?0:-1} aria-label="点选物件，或用方向键移动，按回车进入最近的工具"/>
   {failed?<div className="db-island-fallback"><b>当前设备未能启动三维视图</b>{cells.map(c=><button key={c.id} onClick={()=>onChoose(c.id)}>{c.title}</button>)}</div>:
    !ready&&<div className="db-camp-loading">正在搭建小岛…</div>}
   <div className="db-hotspots" hidden={!ready||failed||edit}>{cells.map((cell,i)=>
      <button ref={e=>{labels.current[i]=e}} key={cell.id} data-cell-id={cell.id} title={cell.title} onClick={()=>world.current?.approach(i)}><span>{cell.title}</span></button>)}</div>
   <div className="db-world-help">
     {edit?"拖动物件调整位置 · 仅本次会话":failed?"可直接打开工具":"点物件打开 · 点草地走动 · 拖动旋转视角"}
   </div>
   <div className="db-world-buttons">
    {edit&&<><span className="db-wall-slot"/><SoundToggle {...sound}/></>}
    {!failed&&<><button onClick={()=>{sound.play(edit?"finish":"turn");world.current?.edit(!edit);arrange(!edit)}} aria-pressed={edit}><Mark name={edit?"check":"tune"} n={17}/>{edit?"完成布置":"布置"}</button>
    <button aria-label={edit?"还原位置":"重置视角"} title={edit?"还原位置":"重置视角"} onClick={()=>world.current?.reset()}><Mark name="refresh" n={17}/></button></>}
    {!edit&&<button data-view-canvas="" onClick={()=>{arrange(false);world.current?.edit(false);onCanvas()}}><Mark name="grid" n={17}/>完整布局</button>}
   </div>
 </section>
}
