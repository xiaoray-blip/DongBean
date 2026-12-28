import {useEffect,useLayoutEffect,useRef,useState} from "react";

// A native child paints above the document. Hide it whenever a dialog,
// the assistant or a narrower overlay covers its rectangle.
export function NativePane({opened,closed}:{opened?:()=>void;closed?:()=>void}){
 const node=useRef<HTMLDivElement>(null);
 const [size,measure]=useState<number[]>([]);
 const [state,show]=useState("loading");
 useEffect(()=>{
   if(state!=="live")return;
   opened?.();
   return closed;
 },[state,opened,closed]);
 useLayoutEffect(()=>{
   const target=node.current,api=window.dongBeanWork;
   if(!target||!api){show("failed");return}
   const lease=crypto.randomUUID();
   let closed=false,last="",frame=0,ready=false,tick=0;
   const bounds=()=>{
     const r=target.getBoundingClientRect();
     const x=Math.max(0,Math.ceil(r.left)),y=Math.max(0,Math.ceil(r.top));
     const right=Math.min(innerWidth,Math.floor(r.right),x+target.clientWidth-1),bottom=Math.min(innerHeight,Math.floor(r.bottom),y+target.clientHeight-1);
     if(document.hidden||x>=right||y>=bottom||document.querySelector("dialog[open]:not([data-task-dialog])")||
        [[x+4,(y+bottom)/2],[right-5,(y+bottom)/2],[(x+right)/2,y+4],[(x+right)/2,bottom-5],[(x+right)/2,(y+bottom)/2]].some(([px,py])=>!target.contains(document.elementFromPoint(px,py))))return [];
     return [x,y,right-x,bottom-y,innerWidth,innerHeight,Math.round(target.scrollLeft),Math.round(target.scrollTop)];
   };
   const move=(force=false)=>{
     if(closed)return;
     const r=bounds(),key=JSON.stringify(r);
     if(!force&&key===last)return;
     last=key;
     const current=++tick;
     void api.layout(lease,r).then(visible=>{
       if(closed||!ready||current!==tick)return;
       if(visible?.length===2)measure(old=>old[0]===visible[0]&&old[1]===visible[1]?old:visible);
       show(visible==null?"failed":!r.length?"hidden":visible.length?"live":"loading");
     }).catch(()=>{if(!closed)show("failed")});
   };
   const schedule=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;move()})};
   const resize=new ResizeObserver(schedule);
   const changes=new MutationObserver(schedule);
   let timer=0;
   const box=bounds();
   void api.attach(lease,box.length?box:[0,0,0,0,innerWidth,innerHeight,0,0]).then(ok=>{
     if(closed)return;
     if(!ok){show("failed");return}
     ready=true;
     move(true);
     timer=window.setInterval(()=>move(true),650);
   }).catch(()=>{if(!closed)show("failed")});
   resize.observe(target);
   changes.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["open","hidden"]});
   document.addEventListener("visibilitychange",schedule);
   window.addEventListener("resize",schedule);
   window.addEventListener("scroll",schedule,true);
   return ()=>{
     closed=true;resize.disconnect();changes.disconnect();window.clearInterval(timer);cancelAnimationFrame(frame);
     document.removeEventListener("visibilitychange",schedule);
     window.removeEventListener("resize",schedule);window.removeEventListener("scroll",schedule,true);
     void api.detach(lease).catch(()=>{});
   };
 },[]);
 return <div ref={node} data-native-pane={state} role="status">
   {state==="loading"?"正在连接 Windows 字符映射表…":state==="failed"?"本机窗口已关闭或无法嵌入。可返回工作区继续编辑。":""}
   {!!size.length&&state!=="failed"&&<div aria-hidden style={{width:size[0]+2,height:size[1]+2,flex:"none"}}/>}
 </div>
}

export function VmStatus(){
 const [report,update]=useState("仅查询当前运行数量，不打开管理器，也不启动虚拟机。");
 const [busy,wait]=useState(false);
 const live=useRef(false);
 useEffect(()=>{live.current=true;return ()=>{live.current=false}},[]);
 async function check(){
   wait(true);
   const result=await window.dongBeanEngine?.dispatch({op:"native",action:"vms"}).catch(()=>null);
   if(!live.current)return;
   wait(false);update(typeof result==="string"?result:"未读取状态，请检查组件或授权。");
 }
 return <section className="db-vms"><h3>VMware Workstation</h3><output>{report}</output>
 <button type="button" disabled={busy} onClick={()=>void check()}>{busy?"查询中…":"查看运行状态"}</button></section>
}
