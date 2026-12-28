import {useEffect,useRef,useState} from "react";
import type {Identity} from "../lib/identity";
import {createRaster} from "./beanRaster";
import {model} from "./beanModel";
import {GuideVoice} from "./GuideVoice";
import {Backdrop,applyScene,wallChoice} from "./Backdrop";
import {Mark} from "./Valley";
import {SoundToggle,useGameSound} from "./GameGuide";
import {fileTask,unsupportedFiles,type Request} from "./WorldRequest";
import "./awakening.css";

const breeze=new URL("./forest.wav",import.meta.url).href;
export const introLines=["你好呀，我叫咚豆。","这里以后就是你的地方了。","我们一起把它变成你喜欢的样子吧。"];
const views=[
  ["dawn","湖畔清晨"],["studio","暖木画室"],["city","云端之城"],["moon","萤火月夜"],
  ["windmill","风车原野"],["grove","晴日山谷"],["linen","极简桌面"]
];
export function pref(key:string){
  try{return localStorage.getItem("db.arrival."+key)??""}catch{return ""}
}
export function savePref(key:string,value:string){
  try{localStorage.setItem("db.arrival."+key,value)}catch{/* memory only */}
}
export function shouldMeet(){return pref("seen")!=="1"||pref("repeat")==="1"}
type SceneProps={movable?:boolean;identity:Identity;greeting:boolean;reduced:boolean;born:boolean;onClick:()=>void;name:string};
export function SproutFriend({movable=false,identity,greeting,reduced,born,onClick,name}:SceneProps){
  const [perch,move]=useState(()=>{
    const position=Number(pref("perch"));
    return movable&&position>=15&&position<=85?position:50;
  });
  const pointer=useRef<{id:number;x:number;start:number}>();
  const dragged=useRef(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const current=useRef({identity,greeting,reduced,born});
  current.current={identity,greeting,reduced,born};
  useEffect(()=>{
    const el=canvas.current!;
    const paint=createRaster(el);
    let x=0,y=0,targetX=0,targetY=0,turn=0,last=performance.now(),wave=0,frame=0,timer=0;
    let oldGreeting=false;
    const pointer=(e:PointerEvent)=>{
      const box=el.getBoundingClientRect();
      targetX=Math.tanh((e.clientX-box.left-box.width*.5)/Math.max(140,box.width*.72));
      targetY=Math.tanh((e.clientY-box.top-box.height*.37)/Math.max(145,box.height*.73));
    };
    const leave=()=>{targetX=0;targetY=0};
    function draw(){
      const now=performance.now(),dt=Math.min(200,now-last);last=now;
      const {identity,greeting,reduced,born}=current.current;
      if(greeting&&!oldGreeting)wave=now;
      oldGreeting=greeting;
      const moved=now-wave;
      const k=1-Math.exp(-dt/140);
      x+=(targetX-x)*k;y+=(targetY-y)*k;
      const front=greeting?0:born?-.36:0;
      turn+=(front-turn)*(1-Math.exp(-dt/205));
      const t=reduced?0:now/1000;
      const active=!reduced&&(Math.abs(x-targetX)>.025||Math.abs(y-targetY)>.025||Math.abs(turn-front)>.02||greeting&&moved<2200);
      if(!document.hidden&&el.offsetWidth>0){
        paint(model(identity,{t,mode:greeting&&moved<2250?"greet":"idle",side:1,
          turn:reduced?0:turn+(greeting&&moved<620?.22*Math.sin(Math.PI*moved/620):0),
          stride:reduced||!greeting||moved>520?0:.54*Math.sin(2*Math.PI*moved/520),
          gazeX:reduced?0:x*(greeting?.43:1),gazeY:reduced?0:y,blink:Math.max(0,1-Math.abs(t%4.04-2.9)*7)}));
      }
      timer=window.setTimeout(()=>{frame=requestAnimationFrame(draw)},reduced?420:active?24:82);
    }
    draw();window.addEventListener("pointermove",pointer,{passive:true});
    document.documentElement.addEventListener("pointerleave",leave);
    return ()=>{clearTimeout(timer);cancelAnimationFrame(frame);window.removeEventListener("pointermove",pointer);document.documentElement.removeEventListener("pointerleave",leave)};
  },[]);
  return <button className="aw-friend" data-awake-bean="" aria-label={name} style={{left:perch+"%"}}
    title={movable?"点我聊聊，左右拖动或按方向键换位置":name}
    onKeyDown={e=>{
      if(!movable||!["ArrowLeft","ArrowRight","Home"].includes(e.key)||e.ctrlKey||e.metaKey||e.altKey)return;
      e.preventDefault();
      const margin=Math.min(50,Math.max(15,e.currentTarget.offsetWidth*50/window.innerWidth));
      const next=e.key==="Home"?50:Math.max(margin,Math.min(100-margin,perch+(e.key==="ArrowLeft"?-5:5)));
      move(next);savePref("perch",String(next));
    }}
    onPointerDown={e=>{
      if(!movable||e.button!==0||!e.isPrimary)return;
      pointer.current={id:e.pointerId,x:e.clientX,start:perch};dragged.current=false;
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e=>{
      const p=pointer.current;
      if(!p||e.pointerId!==p.id||Math.abs(e.clientX-p.x)<6&&!dragged.current)return;
      dragged.current=true;
      const margin=Math.min(50,Math.max(15,e.currentTarget.offsetWidth*50/window.innerWidth));
      move(Math.max(margin,Math.min(100-margin,p.start+100*(e.clientX-p.x)/window.innerWidth)));
    }}
    onPointerUp={e=>{
      if(pointer.current?.id!==e.pointerId)return;
      if(dragged.current)savePref("perch",String(perch));
      pointer.current=undefined;
    }}
    onPointerCancel={()=>{if(pointer.current)move(pointer.current.start);pointer.current=undefined}}
    onClick={e=>{if(!e.detail||!dragged.current)onClick()}}>
    <span className="aw-shadow"/><canvas width={336} height={420} ref={canvas} aria-hidden="true"/>
  </button>;
}

// Depth, wind and transient sparkles live in the scene. Never retain pointer coordinates.
export function Air({still,flash}:{still:boolean;flash:boolean}){
  const surface=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    if(still)return;
    const el=surface.current!,ctx=el.getContext("2d");
    if(!ctx)return;
    let frame=0,last=0;
    const particles=Array.from({length:64},(_,i)=>({x:Math.random(),y:Math.random(),z:.25+Math.random()*.8,spin:i*.72}));
    const born=performance.now();
    function draw(now:number){
      frame=requestAnimationFrame(draw);
      if(now-last<32||!ctx||document.hidden)return;
      last=now;
      const w=el.clientWidth,h=el.clientHeight;
      if(!w||!h)return;
      if(w!==el.width||h!==el.height){el.width=w;el.height=h}
      ctx.clearRect(0,0,w,h);
      const t=(now-born)/1000;
      ctx.globalCompositeOperation="lighter";
      for(const p of particles){
        const z=p.z,angle=p.spin+t*.25;
        const burst=flash&&t<1.85;
        const d=Math.min(w,h)*(.06+.44*z)*(1-Math.exp(-t*2.3));
        const x=burst?w*.5+Math.cos(p.spin)*d:((p.x*w+Math.sin(angle)*18+t*z*9+w)%w);
        const y=burst?h*.48+Math.sin(p.spin)*d*.83+t*t*28:(p.y*h+Math.cos(angle)*13-t*z*10+h*10)%h;
        const radius=(burst?4:2.35)*z;
        ctx.globalAlpha=burst?Math.max(0,1-t/1.85):(.28+.25*Math.sin(p.spin+t*1.9))*z;
        ctx.fillStyle="#ffed92";ctx.beginPath();ctx.arc(x,y,radius*2.5,0,Math.PI*2);ctx.globalAlpha*=.3;ctx.fill();
        ctx.globalAlpha*=3;ctx.fillStyle="#fffbd1";ctx.beginPath();ctx.arc(x,y,radius,0,2*Math.PI);ctx.fill();
        if(z>.92){ctx.fillRect(x-.6,y-radius*3,1.2,6*radius);ctx.fillRect(x-radius*2.35,y-.5,radius*4.7,1)}
      }
    }
    frame=requestAnimationFrame(draw);
    return ()=>cancelAnimationFrame(frame);
  },[still,flash]);
  return <canvas ref={surface} className="aw-air" aria-hidden="true"/>;
}

type Options={identity:Identity;quiet:boolean;initial:"birth"|"style";onFinish:(scene?:string)=>void;onBring:(kind:Request["kind"],files:File[])=>void};
export function Awakening({identity,quiet,initial,onFinish,onBring}:Options){
  const sound=useGameSound(quiet);
  const [still,freeze]=useState(()=>pref("motion")==="off"||identity.motion==="off"||matchMedia("(prefers-reduced-motion:reduce)").matches);
  const [captions,subtitles]=useState(()=>pref("cc")!=="off");
  const [line,say]=useState(-1);
  const [style,select]=useState(initial==="style");
  const [born,wake]=useState(still||style);
  const [scene,setScene]=useState(()=>initial==="style"?wallChoice():"dawn");
  const [tune,adjust]=useState(false);
  const [level,shade]=useState(()=>Number(pref("shade"))||0);
  const [scale,setScale]=useState(()=>pref("large")==="1");
  const [hover,drag]=useState(false);
  const [notice,notify]=useState("");
  const position=useRef<number>();
  const snd=useRef<HTMLAudioElement>(null);
  const idx=views.findIndex(([key])=>key===scene);
  const activated=style||line>=0;
  const activeCaption=style?"你比较喜欢待在哪样的地方？":introLines[line]||"";
  function next(){
    if(style)return;
    wake(true);
    if(line===2){chooseStyle();return}
    if(line===-1)sound.play("turn");
    say(v=>Math.min(2,v+1));
  }
  function chooseStyle(){select(true);wake(true);say(-1);sound.play("pick")}
  function rotate(by:number){
    const i=idx===-1?0:idx;
    setScene(views[(i+by+views.length)%views.length][0]);sound.play("pick");
  }
  function motion(){
    freeze(!still);savePref("motion",still?"on":"off");wake(true);
  }
  useEffect(()=>{
    if(born||still)return;
    const timer=setTimeout(()=>wake(true),2350);
    return ()=>clearTimeout(timer);
  },[born,still]);
  useEffect(()=>{
    if(style||line<0||line>=2)return;
    const id=setTimeout(()=>say(v=>Math.min(2,v+1)),line===0?2850:3300);
    return ()=>clearTimeout(id);
  },[style,line]);
  useEffect(()=>{
    const a=snd.current!;
    a.volume=.18;
    function update(){
      if(document.hidden||sound.quiet||style&&!["dawn","windmill","grove"].includes(scene))a.pause();
      else if(a.paused)void a.play().catch(()=>{});
    }
    update();
    document.addEventListener("visibilitychange",update);
    window.addEventListener("pointerdown",update);
    return ()=>{a.pause();document.removeEventListener("visibilitychange",update);window.removeEventListener("pointerdown",update)};
  },[style,scene,sound.quiet]);
  useEffect(()=>{
    const handler=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||document.querySelector("dialog[open]"))return;
      if(e.key==="Escape"){e.preventDefault();if(tune)closeTune();else onFinish()}
      if(style&&!tune&&["ArrowLeft","ArrowRight"].includes(e.key)){
        e.preventDefault();rotate(e.key==="ArrowRight"?1:-1);
        if((e.target as Element)?.closest?.("[data-pick-scene]"))requestAnimationFrame(()=>
          document.querySelector<HTMLButtonElement>("[data-pick-scene][aria-pressed=true]")?.focus());
      }
    };
    window.addEventListener("keydown",handler);
    return ()=>window.removeEventListener("keydown",handler);
  });
  function closeTune(){
    adjust(false);
    document.querySelector<HTMLButtonElement>("[data-arrival-tune]")?.focus();
  }
  useEffect(()=>{
    if(!notice)return;
    const id=setTimeout(()=>notify(""),5500);return ()=>clearTimeout(id);
  },[notice]);
  const lastTap=useRef(0);
  return <main className="pf-platform-root aw-stage" data-birth={style?"scenes":line>=0?"hello":born?"awake":"seed"}
    data-still={still} data-large={scale} data-wall-preview={scene}
    onDragOver={e=>{if(e.dataTransfer.types.includes("Files")&&!document.querySelector("dialog[open]")){e.preventDefault();drag(true)}}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))drag(false)}}
    onDrop={e=>{drag(false);if(!e.defaultPrevented&&!document.querySelector("dialog[open]")){
      e.preventDefault();const files=[...e.dataTransfer.files];
      const kind=fileTask(files);
      if(kind)onBring(kind,files);else if(files.length)notify(unsupportedFiles);
    }}}>
    <div className="pf-omni-stage aw-land" onPointerDown={e=>{if(style&&!(e.target as Element).closest("button,input,dialog"))position.current=e.clientX}}
      onPointerCancel={()=>{position.current=undefined}} onPointerUp={e=>{const x=position.current;position.current=undefined;if(style&&x!==undefined&&Math.abs(e.clientX-x)>56)rotate(x>e.clientX?1:-1)}}
      onWheel={e=>{if(!style||tune||document.querySelector("dialog[open]")||performance.now()-lastTap.current<650)return;
        if(Math.abs(e.deltaY)+Math.abs(e.deltaX)>20){rotate(e.deltaY+e.deltaX>0?1:-1); lastTap.current=performance.now()}}}>
      <Backdrop still={still} preview={style?scene:"dawn"} hideTrigger={!style} onPick={setScene}/>
      <audio ref={snd} loop preload="auto" src={breeze}/>
      <div className="aw-shade" style={{opacity:level/100}}/>
      <Air still={still} flash={born&&!style}/>
      <div className="aw-glow" aria-hidden="true"><i/><b/><span/></div>
      <SproutFriend identity={identity} greeting={line===0||style} reduced={still} born={!activated} name={style?"换一个地方":line===-1?"和咚豆打个招呼":"继续听咚豆说"} onClick={()=>style?rotate(1):next()}/>
      <div className="aw-arrival" aria-hidden="true"/>
      <div className="aw-controls">
        <span className="db-wall-slot"/>
        <div className="aw-switches">
          <GuideVoice muted={sound.quiet} line={activeCaption}/>
          <button type="button" className="aw-cc" data-arrival-cc="" onClick={()=>{savePref("cc",captions?"off":"on");subtitles(!captions)}}
            aria-label="字幕" title="字幕" aria-pressed={captions}>CC</button>
          <SoundToggle {...sound}/>
          <button type="button" data-arrival-tune="" aria-label="显示与动画" title="显示与动画" aria-expanded={tune} onClick={()=>adjust(!tune)}><Mark name="tune" n={18}/></button>
        </div>
        <button data-arrival-skip="" onClick={()=>onFinish()}>{initial==="style"?"返回":"跳过"}<Mark name="right" n={14}/></button>
      </div>
      {tune&&<section className="aw-tune" aria-label="显示与动画">
        <label>光线<input autoFocus type="range" value={55-level} min={0} max={55} aria-label="光线" onChange={e=>{const v=55-Number(e.target.value);shade(v);savePref("shade",String(v))}}/></label>
        <button data-arrival-motion="" aria-pressed={!still} onClick={motion}>动态效果<span>{still?"关":"开"}</span></button>
        <button aria-pressed={scale} onClick={()=>{setScale(!scale);savePref("large",scale?"0":"1")}}>放大文字<span>{scale?"开":"关"}</span></button>
        <button onClick={closeTune}>完成</button>
      </section>}
      {style?<section className="aw-scene-picker" aria-label="挑选环境">
        {captions&&<p>{activeCaption}</p>}
        <div className="aw-chooser">
          <button className="aw-prev" aria-label="上一个场景" onClick={()=>rotate(-1)}><Mark name="right" n={24}/></button>
          <div><strong aria-live="polite">{views[idx]?.[1]||"我的背景"}</strong>
            <div className="aw-samples">{views.map(([v,label])=><button key={v} title={label} data-pick-scene={v} data-scene={v} aria-label={label} aria-pressed={v===scene}
              onClick={()=>{setScene(v);sound.play("pick")}}><i aria-hidden="true"/></button>)}</div>
          </div>
          <button aria-label="下一个场景" onClick={()=>rotate(1)}><Mark name="right" n={24}/></button>
        </div>
        <button className="aw-confirm" data-arrival-keep="" onClick={()=>{applyScene(scene);sound.play("finish");onFinish(scene)}}>就住在这里 <Mark name="right" n={17}/></button>
      </section>:<div className="aw-words">
        {line>=0?<><button data-arrival-line={line} className="aw-caption" aria-label={introLines[line]} aria-live="polite" onClick={next}>
          {captions&&<span key={line}>{introLines[line]}</span>}{line<2&&<Mark name="right" n={19}/>}</button>
          <button data-arrival-next="" className={line===2?"aw-confirm":"aw-bypass"} onClick={chooseStyle}>{line===2?"去看看":"选择环境"}<Mark name="right" n={16}/></button></>:
          born&&<button className="aw-touch" onClick={next} aria-label="轻触咚豆" title="轻触咚豆"><svg viewBox="0 0 30 30" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M5 9a6 6 0 0 1 12 0M11 17V9a2 2 0 0 1 4 0v5c3-2 4-1 5 0 4-1 6 2 5 6l-1 6H12l-6-7a2 2 0 0 1 3-3l2 2Z"/></svg>{captions&&<span>轻触咚豆</span>}</button>}
      </div>}
      {notice&&!hover&&<div className="aw-notice" role="alert">{notice}</div>}
      {hover&&<div className="hv-drag">松手，把文件交给咚豆</div>}
    </div>
  </main>;
}
