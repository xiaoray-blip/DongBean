import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Mark,Valley} from "./Valley";
import "./backdrop.css";
type Feed="system"|"folder";
type Item={id:string;name:string;data:Blob};
type Source={rev?:string;bytes?:Uint8Array;type?:string;name?:string;folder?:string;error?:string;empty?:boolean;same?:boolean};
type Read=Promise<Source|null>;
declare global {interface Window {dongBeanBackground?:{read:(source:Feed,rev?:string)=>Read;choose:()=>Read;open:()=>Read;reset:()=>Read}}}
const api=window.dongBeanBackground;
const scenes=[["dawn","湖畔清晨"],["studio","暖木画室"],["city","云端之城"],["windmill","风车原野"],["moon","萤火月夜"],["grove","晴日山谷"],["peach","蜜桃晚霞"],["dusk","蓝调薄暮"],["linen","暖白素笺"],["mist","青雾"],["ink","深海"]];
const normal:Pref={id:"none",shade:32,fit:"cover",motion:true};
const key="dongbean.wall.v1";
type Pref={id:string;shade:number;fit:"cover"|"contain";motion:boolean};
function restore():Pref{
 try{const x=JSON.parse(localStorage.getItem(key)||"null");if(typeof x?.id==="string"&&Number.isInteger(x.shade)&&x.shade>=0&&x.shade<=80&&["cover","contain"].includes(x.fit))return {...normal,...x}}catch{}
 return normal;
}
async function library(add?:Item[],remove?:string){
 const db=await new Promise<IDBDatabase>((ok,fail)=>{
   const req=indexedDB.open("DongBean-Backgrounds",1);
   req.onupgradeneeded=()=>req.result.createObjectStore("wall",{keyPath:"id"});
   req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);
 });
 try{return await new Promise<Item[]>((ok,fail)=>{
  const tx=db.transaction("wall",add||remove?"readwrite":"readonly");
  const store=tx.objectStore("wall");
  add?.forEach(i=>store.put(i));if(remove)store.delete(remove);
  const list=store.getAll();
  tx.oncomplete=()=>ok(list.result);tx.onabort=()=>fail(tx.error);
 })}finally{db.close()}
}
function Media({data,motion=true,failed}:{data:Blob;motion?:boolean;failed?:()=>void}){
 const [url,set]=useState("");
 const ref=useRef<HTMLVideoElement>(null);
 useEffect(()=>{const u=URL.createObjectURL(data);set(u);return()=>URL.revokeObjectURL(u)},[data]);
 useEffect(()=>{const node=ref.current;if(!node||!url)return;
  function play(){if(document.hidden||!motion)node?.pause();else void node?.play().catch(()=>{})}
  play();document.addEventListener("visibilitychange",play);return()=>document.removeEventListener("visibilitychange",play);
 },[motion,url]);
 return !url?null:data.type.startsWith("video/")?<video ref={ref} muted loop playsInline preload="metadata" disablePictureInPicture src={url} onError={failed}/>:<img alt="" src={url} onError={failed}/>;
}
export function wallChoice(){return restore().id}
export function applyScene(id:string){
 try{localStorage.setItem(key,JSON.stringify({...restore(),id}));window.dispatchEvent(new Event("db-wall-updated"))}catch{/* local storage disabled */}
}
export function Backdrop({still=false,hideTrigger=false,preview,onPick}:{still?:boolean;hideTrigger?:boolean;preview?:string;onPick?:(id:string)=>void}={}){
 const [slot,setSlot]=useState<Element|null>(null);
 const origin=useRef<HTMLSpanElement>(null);
 useLayoutEffect(()=>{
   const root=origin.current?.closest(".pf-platform-root");
   setSlot((root?.closest(".db-island-view")||root)?.querySelector(".db-wall-slot")??null)
 },[hideTrigger]);
 const [pref,set]=useState(restore);
 const [items,put]=useState<Item[]>([]);
 const [linked,feed]=useState<Item>();
 const [notice,say]=useState("");
 const [folder,setFolder]=useState("");
 const [revision,refresh]=useState(0);
 const [tab,select]=useState("内置");
 const [remove,confirm]=useState("");
 const [paused,suspend]=useState(false);
 useEffect(()=>{
   const el=origin.current?.closest(".pf-platform-root"); if(!el)return;
   const update=()=>suspend(el instanceof HTMLElement&&el.style.display==="none");
   const observer=new MutationObserver(update);
   observer.observe(el,{attributes:true,attributeFilter:["style"]});update();return ()=>observer.disconnect();
 },[]);
 const [open,show]=useState(false);
 const panel=useRef<HTMLDialogElement>(null);
 const input=useRef<HTMLInputElement>(null);
 const chosen=preview??pref.id;
 const source=chosen==="folder"||chosen==="system";
 const media=source?linked:items.find(i=>i.id===chosen);
 function update(change:Partial<Pref>){
   if(change.id){onPick?.(change.id);say("");confirm("")}
   const x={...pref,...change};set(x);
   try{localStorage.setItem(key,JSON.stringify(x));window.dispatchEvent(new Event("db-wall-updated"))}catch{say("存储不可用，背景仅本次生效。")}
 }
 useEffect(()=>{
   let alive=true,request=0;
   const reload=()=>{const version=++request;void library().then(data=>{if(alive&&version===request)put(data)}).catch(()=>say("本地图库暂不可用。"))};
   const sync=()=>set(restore());
   reload();window.addEventListener("db-wall-updated",sync);
   return ()=>{alive=false;window.removeEventListener("db-wall-updated",sync)}
 },[chosen]);
 useEffect(()=>{
   if(!open)return;
   const dialog=panel.current!;
   dialog.showModal();
   return()=>dialog.close()
 },[open]);
 useEffect(()=>{
   const scene=media?"custom":scenes.some(([id])=>id===chosen)?chosen:"none";
   const root=origin.current?.closest<HTMLElement>(".pf-platform-root");
   if(root)root.dataset.wall=scene;
   return ()=>{if(root)delete root.dataset.wall}
 },[chosen,media]);
 useEffect(()=>{
   if(paused)return;
   feed(undefined);
   if(!source)return;
   if(!api){say("外部联动需要在桌面版中使用。");return}
   let closed=false,timer=0,last="";
   async function read(){
     if(!document.hidden&&!paused){
      try{
       const r=await api!.read(chosen as Feed,last);
       if(closed)return;
       if(r?.folder)setFolder(r.folder);
       if(r?.bytes&&r.type&&r.rev){
         last=r.rev;feed({id:r.rev,data:new Blob([new Uint8Array(r.bytes)],{type:r.type}),name:r.name||"外部壁纸"});say("");
       }else if(r?.empty){last="";feed(undefined);say("等待壁纸。把图片或视频放进这个文件夹即可。")}
       else if(!r?.same)say(r?.error||"当前窗口无法访问外部壁纸。");
       else say("");
      }catch{if(!closed)say("读取失败，将自动重试。")}
     }
     if(!closed)timer=window.setTimeout(read,3500);
   }
   void read();
   return()=>{closed=true;clearTimeout(timer)}
 },[chosen,revision,source,paused]);
 async function add(files:File[]){
   const list=files.filter(f=>/^image\/(png|jpeg|gif|webp)$|^video\/(mp4|webm)$/.test(f.type)&&f.size<=100*1024*1024&&f.size>0);
   if(!list.length){say("请选择 100 MB 内的 PNG、JPG、GIF、WebP、MP4 或 WebM。");return}
   try{
     const next=list.map(f=>({id:crypto.randomUUID(),name:f.name,data:f}));
     put(await library(next));update({id:next[0].id});
     if(list.length!==files.length)say("已跳过格式不支持或过大的文件。");
   }catch{say("无法写入图库，请检查本机存储空间。")}
 }
 async function action(op:"choose"|"open"|"reset"){
    try{
     const r=await api?.[op]();if(!r)return;
     if(r.error){say(r.error);return}
     if(r.folder)setFolder(r.folder);
     if(op==="open"){say("已复制目录路径，可粘贴到壁纸软件中。");return}
     update({id:"folder"});refresh(x=>x+1);
    }catch{say("无法使用此目录，请选择其他本地文件夹。")}
 }
 const trigger=<button className="db-wall-trigger" title="更换背景" aria-haspopup="dialog" data-background="" onClick={()=>{select(source?"外部联动":media?"我的图库":"内置");show(true)}}><Mark name="scenery" n={18}/>背景</button>;
 return <>
  <span hidden ref={origin} aria-hidden="true"/>
  {["dawn","studio","city","windmill","moon"].includes(chosen)&&<div className="db-painted" data-scene={chosen} aria-hidden="true"><i/></div>}
  {["grove","peach","dusk"].includes(chosen)&&<Valley/>}
  {media&&<div className="db-wall-media" style={{backgroundColor:"rgb(9 26 25 / "+pref.shade+"%)"}} data-fit={pref.fit}>
    <Media key={media.id} data={media.data} motion={pref.motion&&!paused&&!still} failed={()=>say("媒体解码失败，请换一张图片或选用 WebM 视频。")}/>
  </div>}
  {!hideTrigger&&(slot?createPortal(trigger,slot):trigger)}
  {open&&<dialog ref={panel} className="db-wall-editor" aria-label="更换背景" onClick={e=>{if(e.target===panel.current)show(false)}} onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();show(false)}}>
    <div onWheel={e=>e.stopPropagation()} onDrop={e=>{e.stopPropagation();e.preventDefault();select("我的图库");void add(Array.from(e.dataTransfer.files))}} onDragOver={e=>e.preventDefault()}>
      <header><b><Mark name="scenery" n={22}/>更换背景</b><button aria-label="关闭背景设置" onClick={()=>show(false)}><Mark name="close"/></button></header>
      <nav>{["内置","我的图库","外部联动"].map(t=><button key={t} aria-pressed={t===tab} onClick={()=>{select(t);confirm("")}}>{t}</button>)}</nav>
      {tab==="内置"?<div className="db-wall-grid">{scenes.map(([id,name])=>
        <button key={id} data-scene={id} aria-pressed={chosen===id} onClick={()=>update({id})}><i>{["grove","peach","dusk"].includes(id)&&<Valley/>}</i>{name}</button>)}</div>:
       tab==="我的图库"?<>
        <input type="file" ref={input} multiple hidden accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" onChange={e=>{void add(Array.from(e.target.files||[]));e.target.value=""}}/>
        <button className="db-wall-add" onClick={()=>input.current?.click()}><Mark name="add"/>选取或拖入图片、视频</button>
        <small>本机保存，单个文件不超过 100 MB。视频静音循环，支持 MP4、WebM。</small>
        <div className="db-wall-grid">{items.map(item=><button key={item.id} aria-pressed={chosen===item.id} title={item.name} onClick={()=>update({id:item.id})}><i><Media data={item.data} motion={false}/></i>{item.name}</button>)}</div>
        {media&&!source&&<button className="db-wall-remove" onClick={async()=>{
          if(remove!==chosen){confirm(chosen);return}
          try{put(await library(undefined,chosen));update(normal)}catch{say("图库暂时无法更新。")}
        }}>{remove===chosen?"确认移除图库副本，保留原文件":"移出图库"}</button>}
      </>:api?<div className="db-wall-source">
        <button data-source="system" aria-pressed={chosen==="system"} onClick={()=>update({id:"system"})}><Mark name="monitor"/>跟随 Windows 静态壁纸</button>
        <button data-source="folder" aria-pressed={chosen==="folder"} onClick={()=>update({id:"folder"})}><Mark name="folder"/>跟随文件夹中最近更新的壁纸</button>
        <small>让外部软件将 JPG、PNG、WebP、GIF、MP4 或 WebM 导出到指定文件夹。咚豆每隔几秒刷新，无需覆盖系统壁纸。</small>
        <div><button onClick={()=>void action("choose")}>选择文件夹</button><button onClick={()=>void action("open")}>复制目录路径</button><button onClick={()=>void action("reset")}>默认目录</button></div>
        {chosen==="folder"&&<small>当前目录　{folder||"等待连接"}</small>}
        {source&&linked&&<small>当前壁纸　{linked.name}</small>}
      </div>:<p>请用桌面版连接外部软件。</p>}
      {notice&&<p role="status">{notice}</p>}
      {media&&<div className="db-wall-tune">
        <label>遮罩<input type="range" min="0" max="80" value={pref.shade} onChange={e=>update({shade:+e.target.value})}/>{pref.shade}%</label>
        <label>显示<select aria-label="壁纸填充" value={pref.fit} onChange={e=>update({fit:e.target.value as Pref["fit"]})}><option value="cover">铺满</option><option value="contain">完整显示</option></select></label>
        {media.data.type.startsWith("video/")&&<button onClick={()=>update({motion:!pref.motion})}>{pref.motion?"暂停视频":"继续播放"}</button>}
      </div>}
      <footer><button onClick={()=>{update(normal);select("内置")}}><Mark name="refresh" n={15}/>恢复默认</button><button onClick={()=>show(false)}>完成</button></footer>
    </div>
  </dialog>}
 </>
}
