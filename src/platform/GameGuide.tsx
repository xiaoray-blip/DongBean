import {useEffect,useRef,useState} from "react";
import {LaunchArt,type Art} from "./LaunchArt";
import {Mark} from "./Valley";
import "./gameGuide.css";

const clips={
 pick:new URL("./pick.wav",import.meta.url).href,
 turn:new URL("./turn.wav",import.meta.url).href,
 finish:new URL("./finish.wav",import.meta.url).href,
};
const opening=new URL("./intro.webm",import.meta.url).href;
type Cue=keyof typeof clips;
export function useGameSound(suspended=false){
 const [muted,set]=useState(()=>{try{return localStorage.getItem("db.guide.mute")==="yes"}catch{return false}});
 const quiet=suspended||muted;
 const owner=useRef<HTMLAudioElement>();
 useEffect(()=>{
   const sync=(e:Event)=>{owner.current?.pause();set((e as CustomEvent<boolean>).detail)};
   window.addEventListener("dongbean:mute",sync);
   return ()=>window.removeEventListener("dongbean:mute",sync);
 },[]);
 useEffect(()=>{if(quiet)owner.current?.pause()},[quiet]);
 const play=(cue:Cue)=>{
   if(quiet||document.hidden)return;
   owner.current?.pause();const clip=new Audio(clips[cue]);
   clip.volume=cue==="pick"?.36:.65;owner.current=clip;void clip.play().catch(()=>{});
 };
 useEffect(()=>{const hush=()=>owner.current?.pause();document.addEventListener("visibilitychange",hush);
   return ()=>{hush();document.removeEventListener("visibilitychange",hush)}},[]);
 const toggle=()=>{if(suspended)return;window.dispatchEvent(new CustomEvent("dongbean:mute",{detail:!quiet}));try{localStorage.setItem("db.guide.mute",quiet?"no":"yes")}catch{}};
 return {quiet,play,toggle,suspended};
}
export function SoundToggle({quiet,toggle,suspended}:{quiet:boolean;toggle:()=>void;suspended?:boolean}){
 return <button className="db-audio-toggle" disabled={suspended} aria-pressed={!quiet} aria-label={quiet?"开启音效":"静音"} title={suspended?"安静时段":quiet?"开启音效":"静音"} onClick={toggle}><svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
 <path d="M3 9v6h4l5 4V5L7 9z"/><path d={quiet?"M16 9l6 6m0-6-6 6":"M16 8q4 4 0 8M19 5q7 7 0 14"}/></svg></button>
}
export function Opening({end,sound}:{end:()=>void;sound:ReturnType<typeof useGameSound>}){
 const film=useRef<HTMLVideoElement>(null);
 const [time,setTime]=useState(0),[paused,pause]=useState(false);
 const fired=useRef(0);
 const lines=["嗨，我是咚豆！","选一件你常做的事。","我们一起搭出你的空间。","准备好了吗？出发！"];
 const i=time<2.25?0:time<3.85?1:time<5.9?2:3;
 function advance(t:number){
  setTime(t);
  const state=t>=5.7?3:t>=3.65?2:t>=2.2?1:0;
  if(state>fired.current){sound.play(state===3?"finish":state===2?"turn":"pick");fired.current=state}
 }
 useEffect(()=>{
   const onHide=()=>{if(document.hidden)film.current?.pause()};
   document.addEventListener("visibilitychange",onHide);
   return ()=>document.removeEventListener("visibilitychange",onHide);
 },[]);
 return <section className="db-film" aria-label="搭建小剧场">
   <div><video ref={film} src={opening} muted autoPlay playsInline disablePictureInPicture onEnded={end} onError={end} onPause={()=>pause(true)} onPlaying={()=>pause(false)} onTimeUpdate={e=>advance(e.currentTarget.currentTime)}/>
    <div role="status" className="db-subtitle" key={i}>{lines[i]}</div>
    <progress max={8} value={time} aria-label="短片进度"/>
   </div>
   <footer><button onClick={()=>{const v=film.current;if(!v)return;if(paused)void v.play().catch(end);else v.pause()}}>{paused?"继续播放":"暂停"}</button>
     <button data-skip-film="" onClick={end}>跳过短片<Mark name="right" n={14}/></button>
   </footer>
 </section>
}
function illustration(text:string):Art{
 if(/视频|电影|影音/.test(text))return "tv";
 if(/笔记|手记|记录|总结|清单/.test(text))return "note";
 if(/下棋|游戏|放松|娱乐/.test(text))return "game";
 if(/画|设计/.test(text))return "art";
 if(/代码|实验|计算|数据|窗口|表格/.test(text))return "cpu";
 if(/阅读|查|资料|文章|学习/.test(text))return "folder";
 return "compass";
}
export function Answers({choices,reply,first}:{choices:string[];reply:(value:string)=>void;first:boolean}){
 return <div className="db-choices" data-cards={first}>
   {choices.map((choice,i)=><button key={i} data-answer={choice} onClick={()=>reply(choice)}>
    {first&&i<3?<LaunchArt kind={illustration(choice)}/>:null}{choice}</button>)}
 </div>;
}
export function Collectibles({steps}:{steps:string[]}){
 if(!steps.length)return null;
 return <div className="db-trophies" aria-label="已加入草稿的活动">{steps.slice(0,3).map((label,i)=>
   <span key={i+label} title={label}><LaunchArt kind={illustration(label)}/><span>{label}</span></span>)}</div>
}

