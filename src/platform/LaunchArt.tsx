import {memo,useId} from "react";

export type Art = "compass"|"cpu"|"art"|"game"|"folder"|"note"|"tv";
// Separate SVG paint IDs make the same artwork reusable in the launcher and catalog.
export const LaunchArt=memo(function LaunchArt({kind}:{kind:Art}){
 const id=useId().replace(/:/g,"");
 const paint=(name:string)=>"url(#"+id+name+")";
 const tones:Record<string,string[]>={
  mint:["#a1ffda","#34caa1","#087e71"],brass:["#fff6b4","#ffbd50","#db7730"],
  ivory:["#fff","#fffbf0","#ffdeb3"],red:["#ff9c88","#ff6045","#cb3934"],
  blue:["#90edff","#449fff","#315bd2"],slate:["#d3f5ff","#82bcf2","#5477af"],
  purple:["#e9dcff","#b393ff","#7557d8"],ink:["#5486ab","#345379","#193955"],
  apricot:["#fff3c5","#ffc86f","#ed8a40"],paper:["#fff","#fffeec","#ffe6b4"],
  yellow:["#ffed94","#ffbf36","#ed8820"]
 };
 const gem=(x:number,y:number,r:number,c:string)=><g><circle cx={x} cy={y+1.2} r={r+.35} fill="#542025" opacity=".2"/><circle cx={x} cy={y} r={r} fill={paint(c)}/><ellipse cx={x-1} cy={y-r*.49} rx={r*.55} ry={r*.23} fill="white" opacity=".58"/></g>;
 return <svg aria-hidden="true" viewBox="0 0 64 64" className="db-launch-art" fill="none" strokeLinejoin="round" strokeLinecap="round">
  <defs>{Object.entries(tones).map(([key,stops])=><linearGradient key={key} id={id+key} x1=".25" y1="0" x2=".6" y2="1">{stops.map((c,i)=><stop key={c} offset={i/2} stopColor={c}/>)}</linearGradient>)}</defs>
  {kind==="tv"?<g transform="rotate(-6 32 32)">
    <path d="M20 6L31 16L42 5M15 55V59M49 55V59" stroke="#593d92" strokeWidth="4"/>
    <rect x="4" y="16" width="56" height="41" rx="11" fill="#6042a0"/>
    <rect x="4" y="13" width="56" height="41" rx="11" fill={paint("purple")} stroke="#f3edff" strokeWidth="1.4"/>
    <rect x="9" y="19" width="37" height="28" rx="7" fill={paint("ink")} stroke="#f6eaff" strokeWidth="1.4"/>
    <path d="M24 26V40L35 33Z" fill="#fffaf4" stroke="#fffaf4" strokeWidth="2"/>
    {gem(52,26,3.2,"yellow")}{gem(52,36,3.2,"mint")}
  </g>:kind==="note"?<g transform="rotate(7 32 32)">
    <rect x="9" y="7" width="42" height="52" rx="7" fill="#147666"/>
    <rect x="10" y="8" width="40" height="47" rx="6" fill={paint("paper")}/>
    <rect x="9" y="4" width="42" height="47" rx="6" fill={paint("mint")} stroke="#c3fff1" strokeWidth="1.2"/>
    <path d="M17 6V50" stroke="#137964" strokeWidth="2"/>
    <rect x="22" y="14" width="23" height="15" rx="3" fill={paint("ivory")}/>
    <path d="M27 19H40M27 24H35" stroke="#9a835a" strokeWidth="2.1"/>
    <g transform="translate(51 37) rotate(20)"><rect x="-4" y="-18" width="8" height="33" rx="3" fill={paint("yellow")} stroke="#cc6d33"/>
    <path d="M-4 13L0 21L4 13" fill="#fff2c8"/><path d="M-1.8 17L0 21L2 17" fill="#563536"/><rect x="-4" y="-20" width="8" height="7" rx="2" fill={paint("red")}/></g>
  </g>:kind==="compass"?<g transform="rotate(-8 32 32)">
    <circle cx="32" cy="34" r="27" fill="#096f6b"/><circle cx="32" cy="31" r="27" fill={paint("mint")} stroke="#adf4e2"/>
    <circle cx="32" cy="31" r="21.7" fill="#0b8d7f" stroke="#ddffec" strokeWidth="1.2"/>
    <circle cx="32" cy="32" r="20" fill={paint("ivory")}/>
    {Array.from({length:12},(_,k)=><path key={k} transform={"rotate("+k*30+" 32 32)"} d={k%3?"M32 14v1.8":"M32 14v3.6"} stroke="#4c9993" strokeWidth={k%3?1.5:2.7}/>)}
    <g transform="rotate(46 32 32)"><path d="M32 12 40 32 32 52 24 32Z" fill="#25476b" opacity=".2" transform="translate(2 1)"/><path d="M32 12 39.5 32h-15Z" fill={paint("red")}/><path d="M32 52 39.5 32h-15Z" fill={paint("ink")}/><path d="M32 12v40L24.5 32Z" fill="white" opacity=".22"/>{gem(32,32,3.7,"brass")}</g>
   </g>:kind==="cpu"?<g transform="rotate(6 32 32)">
    {[0,90,180,270].map(a=><path key={a} transform={"rotate("+a+" 32 32)"} d="M20 5V15M32 5V15M44 5V15" stroke={paint("slate")} strokeWidth="5.6"/>)}
    <rect x="9" y="11" width="46" height="46" rx="11" fill="#365cc0"/><rect x="9" y="8" width="46" height="46" rx="11" fill={paint("blue")} stroke="#beedff" strokeWidth="1.4"/>
    <rect x="16" y="15" width="32" height="32" rx="7" fill="#215bbe" stroke="#8ad7ff" strokeWidth="1.7"/>
    <rect x="18.2" y="17" width="27.6" height="26" rx="5.5" fill={paint("blue")}/>
    <path d="M34.5 19 23 32h8l-2 9 12-13h-8z" fill="white"/><circle cx="14" cy="48" r="1.65" fill="#bfefff"/>
   </g>:kind==="art"?<g>
    <path d="M49 13C28 0 4 16 4 37c0 19 20 27 29 23 8-4-6-12 9-14 21-1 21-23 7-33Z" fill="#bc632f"/>
    <path d="M49 10C28-3 4 13 4 34c0 19 20 27 29 23 8-4-6-12 9-14 21-1 21-23 7-33Z" fill={paint("apricot")} stroke="#ffedc3" strokeWidth="1.5"/>
    <ellipse cx="24" cy="42" rx="5.3" ry="6" fill="#a65832"/><ellipse cx="24" cy="44" rx="4.6" ry="4.8" fill="#fff5e2"/>
    {gem(14,29,5,"mint")}{gem(23,17,5.2,"red")}{gem(36,15,5,"brass")}{gem(45,24,4.6,"blue")}
    <g transform="rotate(36 43 33)"><path d="M40 38Q37-1 43-2q6 0 3 40Z" fill={paint("ink")}/><rect x="39" y="30" width="8" height="10" rx="2" fill={paint("ivory")}/><path d="M40 39h6q9 15-7 21 2-4-2-10-2-5 3-11" fill={paint("red")}/><path d="M40 40q-4 6 0 10" stroke="#ffd093" strokeWidth="2.8"/></g>
   </g>:kind==="game"?<g transform="rotate(-9 32 32)">
    <path d="M19 16h26q9 0 12 11L61 46c1 12-10 15-16 8l-7-8H26l-7 8C12 62 1 58 3 46l4-19Q10 16 19 16" fill="#6849ba"/>
    <path d="M19 12h26q9 0 12 11l4 19c1 12-10 15-16 8l-7-8H26l-7 8C12 58 1 54 3 42l4-19Q10 12 19 12" fill={paint("purple")} stroke="#e4d4ff" strokeWidth="1.4"/>
    <path d="M15 29h12m-6-6v12" stroke="#413678" strokeWidth="5.6"/><path d="M15 27h12m-6-6v12" stroke="#fffdfa" strokeWidth="5.6"/>
    {gem(40,31,4.1,"mint")}{gem(48,23,4.3,"red")}<path d="M29 37h6" stroke="#6d49b8" strokeWidth="3"/>
   </g>:<g transform="rotate(4 32 32)">
    <path d="M5 18q0-7 7-7h10q4 0 6 3l3 4h21q7 0 7 8v23q0 7-7 7H12q-7 0-7-7Z" fill={paint("brass")} stroke="#f4a329"/>
    <rect x="10" y="20" width="42" height="26" rx="4" fill="#fff7df" transform="rotate(-8 32 32)"/>
    <rect x="13" y="22" width="42" height="22" rx="4" fill="white"/>
    <path d="M3 32q0-5 6-5h46q7 0 6 6l-3 18q-1 6-7 6H13q-6 0-7-6Z" fill="#e07c1b"/>
    <path d="M3 31q0-5 6-5h46q7 0 6 6l-3 16q-1 6-7 6H13q-6 0-7-6Z" fill={paint("yellow")} stroke="#ffe394" strokeWidth="1.4"/>
    <path d="M41 34h11" stroke="#fff2b6" strokeWidth="3.8"/>
   </g>}
 </svg>;
});

