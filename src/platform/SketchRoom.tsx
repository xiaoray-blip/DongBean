import type {ResourcesSlot} from "./serviceDesk/contracts";
import {WorldBuild} from "./world/WorldStudio";
import {downloadLocal} from "./localDownload";
import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent as PenEvent} from "react";
import {Mark} from "./Valley";
import "./sketchRoom.css";

type Point={x:number;y:number};
type Stroke={color:string;size:number;erase:boolean;points:Point[]};
type Sheet={id:number;name:string;image?:ImageBitmap;width:number;height:number;marks:Stroke[];redo:Stroke[];saved?:Stroke};
const blank=():Sheet=>({id:0,name:"空白画布",width:1680,height:1120,marks:[],redo:[]});
const palette=[["松墨","#173F3C"],["碧绿","#14856E"],["晴蓝","#467AC3"],["霞紫","#9168C4"],["朱红","#DF5540"],["金黄","#F1AD33"],["白色","#FFFFFF"]];
const invalid="请使用有效的 PNG、JPEG 或 WebP 图片。";
const dirty=(p:Sheet)=>p.saved!==p.marks.at(-1);

// Read dimensions before decoding. The original bytes are never put into DOM
// markup, an object URL, a request, a worksheet record or a shared thumbnail.
function geometry(view:DataView,mime:string):number[]{
  const u8=(i:number)=>view.getUint8(i);
  const tag=(i:number)=>view.getUint32(i);
  if(mime==="image/png"&&tag(0)===0x89504e47&&tag(4)===0x0d0a1a0a&&tag(8)===13&&tag(12)===0x49484452)
    return [tag(16),tag(20)];
  if(mime==="image/jpeg"&&view.getUint16(0)===0xffd8){
    let i=2;
    while(i+10<view.byteLength&&u8(i)===255){
      while(i<view.byteLength&&u8(i)===255)i++;
      if(i+8>=view.byteLength)break;
      const marker=u8(i++),n=view.getUint16(i);
      if(n<2||marker===0xda||marker===0xd9)break;
      if([0xc0,0xc1,0xc2].includes(marker)&&n>=8)return [view.getUint16(i+5),view.getUint16(i+3)];
      i+=n;
    }
  }
  if(mime==="image/webp"&&tag(0)===0x52494646&&tag(8)===0x57454250){
    if(tag(12)===0x56503820&&u8(23)===0x9d&&u8(24)===1&&u8(25)===42)
      return [view.getUint16(26,true)&16383,view.getUint16(28,true)&16383];
    if(tag(12)===0x5650384c&&u8(20)===47){
      const n=view.getUint32(21,true);return [(n&16383)+1,((n>>>14)&16383)+1];
    }
    if(tag(12)===0x56503858){
      const u24=(i:number)=>view.getUint16(i,true)+65536*u8(i+2);
      return [1+u24(24),1+u24(27)];
    }
  }
  throw Error(invalid);
}
async function readImage(file:File,remaining:number){
  const ext=/\.(png|jpe?g|webp)$/i.exec(file.name)?.[1].toLowerCase();
  const mime="image/"+(ext==="jpg"?"jpeg":ext);
  if(!ext||(file.type&&file.type!==mime)||file.size<32)throw Error(invalid);
  if(file.size>12*1024*1024)throw Error("每张图片请控制在 12 MB 以内。");
  const header=new DataView(await file.slice(0,1024*1024).arrayBuffer());
  const [w,h]=geometry(header,mime);
  if(!w||!h||w>8192||h>8192||w*h>16_000_000)throw Error("单张图片最多 1600 万像素，长边不超过 8192。");
  if(w*h>remaining)throw Error("图片总计最多 3200 万像素，请先移出部分图片。");
  const image=await createImageBitmap(file).catch(()=>{throw Error(invalid)});
  if(image.width*image.height!==w*h||Math.max(image.width,image.height)>8192){image.close();throw Error(invalid)}
  return image;
}
function segment(ctx:CanvasRenderingContext2D,s:Stroke,i:number,finish=false){
  const p=s.points[i],a=s.points[i-1],b=s.points[i-2];
  ctx.globalCompositeOperation=s.erase?"destination-out":"source-over";
  ctx.lineCap="round";ctx.lineJoin="round";ctx.lineWidth=s.size;ctx.strokeStyle=ctx.fillStyle=s.color;
  ctx.beginPath();
  if(!a){ctx.arc(p.x,p.y,s.size/2,0,Math.PI*2);ctx.fill();return}
  const mx=(p.x+a.x)/2,my=(p.y+a.y)/2;
  if(finish){ctx.moveTo(mx,my);ctx.lineTo(p.x,p.y)}
  else{
    ctx.moveTo(b?(a.x+b.x)/2:a.x,b?(a.y+b.y)/2:a.y);
    ctx.quadraticCurveTo(a.x,a.y,mx,my);
  }
  ctx.stroke();
}
function repaint(node:HTMLCanvasElement,sheet:Sheet){
  const context=node.getContext("2d")!;
  context.clearRect(0,0,node.width,node.height);
  for(const stroke of sheet.marks){
    stroke.points.forEach((_,index)=>segment(context,stroke,index));
    if(stroke.points.length>1)segment(context,stroke,stroke.points.length-1,true);
  }
}
function base(c:CanvasRenderingContext2D,page:Sheet){
  if(page.image)c.drawImage(page.image,0,0,c.canvas.width,c.canvas.height);
  else{c.fillStyle="white";c.fillRect(0,0,c.canvas.width,c.canvas.height)}
}
function Tile({sheet}:{sheet:Sheet}){
  const ref=useRef<HTMLCanvasElement>(null);
  const last=sheet.marks.at(-1);
  useLayoutEffect(()=>{
    const node=ref.current!,ctx=node.getContext("2d")!;
    ctx.clearRect(0,0,node.width,node.height);
    base(ctx,sheet);
    // Erase on a separate, thumbnail-sized layer to preserve the photo.
    const layer=document.createElement("canvas");
    layer.width=node.width;layer.height=node.height;
    layer.getContext("2d")!.scale(node.width/sheet.width,node.height/sheet.height);
    repaint(layer,sheet);ctx.drawImage(layer,0,0);
  },[sheet,last]);
  const scale=154/Math.max(sheet.width,sheet.height);
  return <canvas aria-hidden ref={ref} width={Math.max(1,Math.round(sheet.width*scale))}
    height={Math.max(1,Math.round(sheet.height*scale))}/>;
}

export function SketchRoom({files,onClose,exitRef,resources}:{resources?:ResourcesSlot;exitRef?:{current:(()=>void)|undefined};files:File[];onClose:()=>void}){
  const image=useRef<HTMLCanvasElement>(null),ink=useRef<HTMLCanvasElement>(null);
  const file=useRef<HTMLInputElement>(null),warning=useRef<HTMLDialogElement>(null);
  const pages=useRef<Sheet[]>([blank()]),nextId=useRef(1),epoch=useRef(0);
  const [id,select]=useState(0),[,touch]=useState(0);
  const [color,pick]=useState(palette[0][1]),[size,setSize]=useState(5),[eraser,erase]=useState(false);
  const [loading,busy]=useState(false),[error,alert]=useState(""),[over,hover]=useState(false);
  const nextTask=useRef<()=>void>();
  const [leaving,leave]=useState<"one"|"all">();
  const pen=useRef<{pointer:number;stroke:Stroke}>();
  const index=pages.current.findIndex(p=>p.id===id);
  const page=pages.current[index];
  const refresh=()=>touch(n=>n+1);
  const count=pages.current.length-1;
  async function add(items:File[]){
    if(!items.length||loading||pen.current)return;
    if(items.length+count>12){alert("一次最多放 12 张图片。");return}
    const job=++epoch.current,arrivals:Sheet[]=[];
    busy(true);alert("");
    let left=32_000_000-pages.current.slice(1).reduce((n,s)=>n+s.width*s.height,0);
    try{
      for(const item of items){
        const bitmap=await readImage(item,left);
        arrivals.push({image:bitmap,id:nextId.current++,name:item.name.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,"").slice(0,140),
          width:bitmap.width,height:bitmap.height,marks:[],redo:[]});
        if(job!==epoch.current)return;
        left-=bitmap.width*bitmap.height;
      }
      pages.current.push(...arrivals);
      select(arrivals[0].id);arrivals.length=0;
    }catch(e){
      if(epoch.current===job)alert(e instanceof Error?e.message:invalid);
    }finally{
      arrivals.forEach(p=>p.image?.close());
      if(epoch.current===job)busy(false);
    }
  }
  useEffect(()=>{
    let live=true;
    queueMicrotask(()=>{if(live)void add(files)});
    return ()=>{live=false;epoch.current++;pages.current.forEach(p=>p.image?.close())};
  },[]);
  useLayoutEffect(()=>{
    const node=image.current!,ctx=node.getContext("2d")!;
    ctx.clearRect(0,0,node.width,node.height);base(ctx,page);
    repaint(ink.current!,page);
  },[page]);
  useEffect(()=>{if(leaving)warning.current?.showModal();else warning.current?.close()},[leaving]);
  function change(target:Sheet){if(!pen.current&&!loading){select(target.id);alert("")}}
  function history(redo=false){
    if(pen.current||loading)return;
    const last=(redo?page.redo:page.marks).pop();
    if(last){(redo?page.marks:page.redo).push(last);repaint(ink.current!,page);refresh()}
  }
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.defaultPrevented||document.querySelector("[data-haven-resting],dialog[open]")||!(e.ctrlKey||e.metaKey))return;
      if(e.target instanceof HTMLElement&&(e.target.isContentEditable||e.target.closest("input,textarea,select,[role=textbox]")))return;
      const k=e.key.toLowerCase();
      if(k==="z"||k==="y"){e.preventDefault();history(e.shiftKey||k==="y")}
    }
    window.addEventListener("keydown",key);return ()=>window.removeEventListener("keydown",key);
  },[page,loading]);
  function coordinates(e:PenEvent<HTMLCanvasElement>){
    const r=e.currentTarget.getBoundingClientRect();
    return {x:page.width*(e.clientX-r.left)/r.width,y:page.height*(e.clientY-r.top)/r.height};
  }
  function begin(e:PenEvent<HTMLCanvasElement>){
    if(loading||pen.current||e.button!==0||!e.isPrimary)return;
    if(page.marks.length>=900||page.marks.reduce((n,m)=>n+m.points.length,0)>=150_000){
      alert("当前画布已画满。请先导出，再开始新的画布。");return
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const scale=page.width/e.currentTarget.getBoundingClientRect().width;
    const stroke={points:[coordinates(e)],color,size:size*scale*(eraser?3:1),erase:eraser};
    pen.current={stroke,pointer:e.pointerId};segment(e.currentTarget.getContext("2d")!,stroke,0);
  }
  function draw(e:PenEvent<HTMLCanvasElement>){
    if(pen.current?.pointer!==e.pointerId)return;
    const {stroke}=pen.current,p=coordinates(e),n=stroke.points.length,prev=stroke.points[n-1];
    if(n>=8192||Math.hypot(p.x-prev.x,p.y-prev.y)<.35)return;
    stroke.points.push(p);segment(e.currentTarget.getContext("2d")!,stroke,n);
  }
  function finish(e:PenEvent<HTMLCanvasElement>){
    if(pen.current?.pointer!==e.pointerId)return;
    if(e.type==="pointerup")draw(e);
    const {stroke}=pen.current;
    if(stroke.points.length>1)segment(e.currentTarget.getContext("2d")!,stroke,stroke.points.length-1,true);
    pen.current=undefined;page.marks.push(stroke);page.redo=[];refresh();
  }
  function move(delta:number){
    const pos=index+delta;
    if(!index||pos<1||pos>count||loading||pen.current)return;
    pages.current.splice(index,1);pages.current.splice(pos,0,page);refresh();
  }
  function exit(what:"one"|"all",confirmed=false){
    if(pen.current)return;
    if(!confirmed&&(what==="one"?dirty(page):pages.current.some(dirty))){leave(what);return}
    leave(undefined);
    if(what==="all"){(nextTask.current??onClose)();return}
    page.image?.close();pages.current.splice(index,1);
    select(pages.current[Math.min(index,count-1)].id);refresh();
  }
  useLayoutEffect(()=>{
    if(!exitRef)return;
    exitRef.current=()=>exit("all");
    return ()=>{exitRef.current=undefined};
  });
  function save(){
    if(pen.current||loading)return;
    const out=document.createElement("canvas");
    out.width=page.width;out.height=page.height;
    const ctx=out.getContext("2d")!;
    base(ctx,page);ctx.drawImage(ink.current!,0,0);
    const job=epoch.current,last=page.marks.at(-1);
    out.toBlob(blob=>{
      out.width=0;
      if(epoch.current!==job)return;
      if(!blob){alert("这次没有导出，请再试一次。");return}
      downloadLocal(blob,"咚豆画室-"+(index||"手绘")+".png",state=>{
        if(epoch.current!==job)return;
        if(state==="saved"){page.saved=last;refresh()}
        else if(state==="cancelled")alert("已取消保存，笔迹仍在画室里。");
        else if(state==="failed")alert("未能保存，笔迹仍在画室里。");
      });
    },"image/png");
  }
  return <section data-sketch-room="" data-over={over} aria-label="画室"
    onDragOver={e=>{if(e.dataTransfer.types.includes("Files")){e.preventDefault();e.stopPropagation();hover(true)}}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))hover(false)}}
    onDrop={e=>{e.preventDefault();e.stopPropagation();hover(false);if(!leaving)void add(Array.from(e.dataTransfer.files))}}>
    <header>
      <button type="button" data-sketch-close="" onClick={()=>exit("all")}><Mark name="back"/>返回</button>
      <h1><Mark name="art" n={24}/>画室</h1>
      <div>
        <input ref={file} data-sketch-file="" hidden type="file" multiple accept=".png,.jpg,.jpeg,.webp"
          onChange={e=>{void add(Array.from(e.target.files||[]));e.target.value=""}}/>
        <button type="button" data-haven-rest="" title="休息一下" aria-label="休息一下" onClick={()=>window.dispatchEvent(new Event("dongbean:rest"))}><Mark name="leaf"/></button>
        {!exitRef&&<WorldBuild/>}
        <button type="button" disabled={loading} onClick={()=>file.current?.click()}><Mark name="add"/>图片</button>
        <button type="button" data-sketch-export="" className="sk-strong" disabled={loading} onClick={save}>
          <svg width="18" height="18" fill="none" viewBox="0 0 24 24" aria-hidden stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>导出 PNG</button>
      </div>
    </header>
    {resources?.(change=>{if(!pen.current){nextTask.current=change;exit("all")}})}
    <div className="sk-bar" aria-label="画笔">
      <button data-sketch-pen="" onClick={()=>erase(false)} aria-pressed={!eraser}>画笔</button>
      <button data-sketch-eraser="" onClick={()=>erase(true)} aria-pressed={eraser}>橡皮</button>
      <span className="sk-swatches">{palette.map(([name,value])=>
        <button key={name} style={{backgroundColor:value}} aria-pressed={!eraser&&color===value} aria-label={name} title={name}
          onClick={()=>{pick(value);erase(false)}}/>)}</span>
      <label><span>粗细</span><input type="range" min="1" max="36" aria-label="笔触粗细" value={size}
        onChange={e=>setSize(+e.target.value)}/></label>
      <button data-sketch-undo="" aria-label="撤销" title="撤销 Ctrl + Z" disabled={!page.marks.length} onClick={()=>history()}>
        <svg viewBox="0 0 24 24"><path d="M9 5 3 11l6 6M3 11h11q7 0 7 8"/></svg></button>
      <button data-sketch-redo="" aria-label="重做" title="重做 Ctrl + Y" disabled={!page.redo.length} onClick={()=>history(true)}>
        <svg viewBox="0 0 24 24"><path d="m15 5 6 6-6 6m6-6H10q-7 0-7 8"/></svg></button>
    </div>
    {error&&<button className="sk-alert" role="alert" onClick={()=>alert("")}>{error}<Mark name="close" n={14}/></button>}
    <div className="sk-viewport">
      <div className="sk-stage" style={{aspectRatio:page.width+"/"+page.height,width:"min(100cqw, "+100*page.width/page.height+"cqh)"}}>
        <canvas ref={image} width={page.width} height={page.height} aria-hidden/>
        <canvas ref={ink} data-sketch-canvas="" width={page.width} height={page.height}
          aria-label="用鼠标、触控笔或手指自由绘制" onPointerDown={begin} onPointerMove={draw} onPointerUp={finish}
          onPointerCancel={finish} onLostPointerCapture={finish}/>
      </div>
      {loading&&<small role="status">正在本机打开…</small>}
    </div>
    <footer>
      <div className="sk-label"><span title={page.name}>{page.name}</span><small>{page.width} × {page.height}</small>
        {index>0&&<>
          <button data-sketch-move="-1" aria-label="前移" disabled={index===1||loading} onClick={()=>move(-1)}>前移</button>
          <button data-sketch-move="1" aria-label="后移" disabled={index===count||loading} onClick={()=>move(1)}>后移</button>
          <button aria-label="移出当前图片" disabled={loading} onClick={()=>exit("one")}>移出</button>
        </>}
      </div>
      {count>0?<div className="sk-pages" aria-label="页面顺序">
        {pages.current.map((sheet,n)=><button key={sheet.id} data-sketch-thumb={n}
          title={sheet.name} aria-label={n?"第 "+n+" 张 · "+sheet.name:"空白画布"}
          aria-pressed={sheet===page} onClick={()=>change(sheet)}>
          <Tile sheet={sheet}/><small>{n||"纸"}{dirty(sheet)?" •":""}</small>
        </button>)}
      </div>:<small>直接画，或拖入图片做标记 · 只在本机处理 · 退出前请导出</small>}
    </footer>
    <dialog ref={warning} onCancel={()=>{nextTask.current=undefined;leave(undefined)}} aria-label="确认离开画室">
      <strong>还有笔迹没有导出</strong>
      <p>{leaving==="all"?"离开后会清空本次画室。":"移出后会清空这张图片上的笔迹。"}原图会保留。</p>
      <div><button onClick={()=>exit(leaving!,true)}>放弃笔迹</button>
        <button className="sk-strong" onClick={()=>{nextTask.current=undefined;leave(undefined)}}>回到画室</button></div>
    </dialog>

  </section>;
}
