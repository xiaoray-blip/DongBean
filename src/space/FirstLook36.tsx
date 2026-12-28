import {hairstyles,hair,pins,coats,describeLook} from "../platform/beanLook";
import { useEffect, useRef, useState } from "react";
import {
  colors, eyes, interests, motions,
  personalities, voices, type Identity, type Look
} from "../lib/identity";
import { LiveCompanion } from "../components/LiveCompanion";
import "./FirstLook36.css";

type Props = {
  identity: Identity;
  change: (next: Identity) => void;
  alias: string;
  rename: (s: string) => void;
};
type Mood = "idle"|"happy"|"busy"|"talk";
const expressions:Record<Mood,string>={idle:"自然",happy:"招手",busy:"思索",talk:"说话"};
const outfits: {label:string;look:Look}[]=[
  {label:"松间",look:{hair:"jade",eyes:"moss",hairstyle:"silk",coat:"classic",pin:"leaf",color:"mint"}},
  {label:"月汐",look:{hair:"mist",eyes:"blue",hairstyle:"cascade",coat:"cape",pin:"star",color:"sea"}},
  {label:"花信",look:{hair:"rose",eyes:"lilac",hairstyle:"bob",coat:"scarf",pin:"bloom",color:"iris"}},
  {label:"暖阳",look:{hair:"gold",eyes:"honey",hairstyle:"twin",coat:"hood",pin:"none",color:"peach"}}
];
const outfitKeys=(Object.keys(outfits[0].look) as (keyof Look)[]);
const labelOf=(value:string|readonly unknown[])=>String(typeof value==="string"?value:value[0]);

function Shore(){
  return <svg viewBox="0 0 280 220" preserveAspectRatio="xMidYMid slice" className="fl36-shore" aria-hidden>
    <circle fill="#fff7d9" cx="201" cy="63" r="29"/>
    <path fill="#ffffffac" d="M23 72q16-14 25-7q15-26 39-3q13-7 20 3q15 1 26 7ZM139 45q11-10 23-7q15-17 30-2q16-3 24 9Z"/>
    <path fill="#9bbaab" d="M0 124Q28 87 65 99Q105 114 176 90T280 106V177H0Z"/>
    <path fill="#6b9688" d="M0 118Q68 148 117 127Q159 106 193 125Q232 139 280 105V154H0Z"/>
    <path fill="#94c7bf" d="M0 150H280V220H0Z"/>
    <path fill="#f6ffef" opacity=".68" d="M168 151h60l-29 3l45 3l-64 3l21 4l-39-5l17-5Z"/>
    <g stroke="#fbffef" strokeWidth="1.5" strokeLinecap="round" opacity=".8">
      <path d="M28 158h17m11 0h18M5 166h31m181 10h31m6 0h23M13 186h84m-57 8h16"/>
    </g>
    <path fill="none" stroke="#477268" strokeWidth="1.5" strokeLinecap="round" d="M46 44q7-2 12 5q1-7 10-8m4-14q4-1 8 4q2-6 7-6"/>
    <g fill="#4b8374">
      <path d="M0 198Q9 157 49 145Q43 167 20 175Q32 172 35 171Q29 188 12 191Q39 188 49 201L0 217Z"/>
      <path d="M280 158Q266 163 256 184Q254 152 233 153Q234 181 244 192Q233 182 207 190L245 220H280Z"/>
    </g>
    <path fill="#a9c491" d="M0 171Q13 185 13 206Q26 181 55 188L31 220H0ZM280 183Q267 194 259 203Q257 178 237 175Q237 206 252 220H280Z"/>
    <path d="M22 78q0 9 9 9q-9 0-9 9q0-9-9-9q9 0 9-9M257 56q0 7 7 7q-7 0-7 7q0-7-7-7q7 0 7-7" fill="#fffbea"/>
  </svg>;
}

export function FirstLook36({identity,change,alias,rename}:Props){
  const [mood,pose]=useState<Mood>("idle");
  const [description,describe]=useState("");
  const [hint,report]=useState("");
  const timer=useRef<number>();
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  const hidden=identity.frame==="hidden";
  const visible=identity.presence?"常驻工作区":"在桌面等我";
  const frame=useRef(identity.frame==="hidden"?"round":identity.frame);
  const update=(patch:Partial<Identity>)=>change({...identity,...patch});
  const dress=(patch:Partial<Look>)=>update({...patch,rendering:"live"});
  function animate(m:Mood){
    window.clearTimeout(timer.current);
    pose(m);
    if(m!=="idle")timer.current=window.setTimeout(()=>pose("idle"),m==="happy"?1900:3200);
  }
  function interpret(){
    const patch=describeLook(description.trim());
    if(!Object.keys(patch).length){
      report("还没认出这套搭配。可以试试「四叶草，蓝眼睛，斜挎包」。");return;
    }
    dress(patch);
    const names={hair,hairstyle:hairstyles,eyes,coat:coats,color:colors,pin:pins};
    const changed=(Object.keys(patch) as (keyof Look)[]).map(k=>{
      const catalog:Record<string,string|readonly unknown[]>=names[k];
      return labelOf(catalog[patch[k]!]);
    });
    report("已试穿 · "+changed.join("、"));
  }
  function options<K extends keyof Identity>(label:string,key:K,catalog:Record<string,string|readonly unknown[]>,swatch?:number){
    return <div className="fl36-line" role="group" aria-label={label}>
      <strong>{label}</strong>
      <div className="fl36-options">
        {Object.entries(catalog).map(([id,entry])=>{
          const text=labelOf(entry);
          const shade=swatch===undefined?undefined:String(entry[swatch]);
          return <button type="button" key={id} data-look={id} aria-pressed={identity[key]===id}
            onClick={()=>{
              if(outfitKeys.includes(key as keyof Look)){
                dress({[key]:id});report("");
              }else update({[key]:id});
            }}>
            {shade&&<i aria-hidden className={"fl36-chip fl36-"+key} style={{backgroundColor:shade}}/>}
            {text}
          </button>;
        })}
      </div>
    </div>;
  }
  const sample=mood==="busy"?interests[identity.interest][2]:mood==="talk"?voices[identity.voice][2]:
    mood==="happy"?"你好呀，叫我"+(alias.trim()||"咚豆")+"就好。":personalities[identity.personality][2];
  return <section className="fl36" aria-label="伙伴形象和相处方式">
    <div className="fl36-grid">
      <div className="fl36-left">
        <div className="fl36-card">
          <div className="fl36-scene">
            <Shore/>
            {!hidden?<button type="button" className="fl36-live" onClick={()=>animate("happy")}
              aria-label="和伙伴打招呼">
              <LiveCompanion identity={identity} busy={mood==="busy"} happy={mood==="happy"} speaking={mood==="talk"}/>
            </button>:<span className="fl36-pause">形象已隐藏</span>}
          </div>
          <p className="fl36-example">{hidden?"你随时可以用文字和我聊聊。":sample}</p>
          {!hidden&&<div className="fl36-poses" role="group" aria-label="预览表情">
            {(Object.keys(expressions) as Mood[]).map(m=><button type="button" key={m} aria-pressed={mood===m}
              onClick={()=>animate(m)}>{expressions[m]}</button>)}
          </div>}
        </div>
        <label htmlFor="first36-alias" className="fl36-alias">怎么称呼伙伴
          <input id="first36-alias" autoComplete="off" maxLength={32} value={alias} placeholder="咚豆" onChange={e=>rename(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)e.preventDefault()}}/>
        </label>
      </div>
      <div className="fl36-right">
        <div className="fl36-line fl36-mode" role="group" aria-label="形象显示">
          <strong>陪伴</strong>
          <div className="fl36-options">
            {["在桌面等我","常驻工作区","不显示形象"].map(mode=><button type="button" key={mode}
              aria-pressed={mode===(hidden?"不显示形象":visible)}
              onClick={()=>{
                if(identity.frame!=="hidden")frame.current=identity.frame;
                animate("idle");
                update({frame:mode==="不显示形象"?"hidden":frame.current,presence:mode==="常驻工作区",rendering:"live"});
              }}>{mode}</button>)}
          </div>
        </div>
        {!hidden&&<>
          <div className="fl36-looks" role="group" aria-label="试穿搭配">
            {outfits.map(({label,look})=><button type="button" key={label}
              aria-pressed={outfitKeys.every(k=>look[k]===identity[k])} onClick={()=>{dress(look);report("");animate("happy")}}>
              <span style={{backgroundColor:colors[look.color][2]}}>
                <LiveCompanion identity={{...identity,...look,motion:"off"}} busy={false}/>
              </span>{label}
            </button>)}
          </div>
          <div className="fl36-prompt">
            <input id="first36-description" maxLength={120} aria-label="用一句话搭配形象" autoComplete="off"
              placeholder="试着描述咚豆，比如四叶草、蓝眼睛、蓝色卫衣" value={description}
              onChange={e=>{describe(e.target.value);report("")}}
              onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();interpret()}}}/>
            <button type="button" disabled={!description.trim()} onClick={interpret}>试一试</button>
          </div>
          {hint&&<small role="status">{hint}</small>}
          {options("脸色","hair",hair,2)}
          {options("叶形","hairstyle",hairstyles)}
          {options("眼睛","eyes",eyes,2)}
          {options("服装","coat",coats)}
          {options("配色","color",colors,1)}
          {options("装饰","pin",pins)}
          {options("动作","motion",motions)}
        </>}
        <div className="fl36-divider"/>
        {options("性格","personality",personalities)}
        {options("表达","voice",voices)}
        {options("兴趣","interest",interests)}
        <small>{personalities[identity.personality][1]}{voices[identity.voice][1]}</small>
      </div>
    </div>
  </section>;
}
