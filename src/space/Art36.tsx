const strokes:Record<string,string>={
 spaces:"M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",home:"M3 11 12 3l9 8v10h-7v-7h-4v7H3z",
 apps:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
 files:"M2.5 7V5a1 1 0 0 1 1-1H9l2 2h9a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1.5 1.5 0 0 1-1.5-1.5ZM3 10h18",
 flows:"M8 5h8a4 4 0 0 1 0 8H7a3 3 0 0 0 0 6h10m-3-3 3 3-3 3M8 5a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0Z",
 link:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM16 8l-3 6-5 2 2-5z",
 room:"M3 21h18M6 21V4l12-2v19M9 13h1",
 partner:"M21 11a9 8 0 0 1-13 7.2L3 20l1.1-5A9 8 0 1 1 21 11ZM8 11h.1M12 11h.1M16 11h.1",
 settings:"M3 6h4m4 0h10M3 17h10m4 0h4 M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
 add:"M5 12h14M12 5v14",send:"M12 20V4M5 11l7-7 7 7",go:"M4 12h16m-6-6 6 6-6 6",
 dev:"m8 6-6 6 6 6M16 6l6 6-6 6M14 4l-4 16",terminal:"m4 5 7 7-7 7M13 19h7",
 library:"M3 4q5-1 9 2v15q-4-3-9-2zM21 4q-5-1-9 2v15q4-3 9-2z",
 pad:"M4 4h10M4 4v16h16v-8M10 14l.7-3L19 2.7l2.3 2.4-8.2 8.3z",
 game:"M7 6h10q3 0 4 6l1 5q-1 4-5 0l-2-2H9l-2 2q-4 4-5 0l1-5q1-6 4-6ZM6 11h4M8 9v4M16 12h.1M18 10h.1",
 data:"M3 3h18v18H3zM3 9h18M3 15h18M9 3v18",life:"M3 5h18v16H3zM3 10h18M8 3v4m8-4v4M8 15h4",
 record:"M2 12h5l3-9 4 18 3-9h5",board:"M14 4l6 6M9 15l11-11m-1-2 3 3-12 12-3-3zM8 17q1 5-6 4 2-1 2-4 1-3 4 0",
 player:"M4 5h16v14H4zM10 9v6l5-3z",todo:"M3 6l2 2 4-4m-6 13 2 2 4-4M12 6h9m-9 11h9",
 forge:"M11 3q0 8 9 9-9 1-9 9-1-8-9-9 8-1 9-9ZM19 2v5m-2.5-2.5h5",
 lock:"M5 10h14v11H5zM8 10V6a4 4 0 1 1 8 0v4m-4 4v3", shield:"M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 12l3 3 5-6",
 stop:"M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM10 10h4v4h-4z",star:"M12 3l3 6 6 .5-4.5 5 1 6-5.5-3-5.5 3 1-6L3 9.5 9 9z"
};
const alias:Record<string,string>={records:"data",web:"link",talk:"partner",launch:"apps",};
export function Icon({id,n=20}:{id:string;n?:number}){
 return <svg width={n} height={n} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.72" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={strokes[alias[id]||id]||strokes.forge}/></svg>
}
export function Bean(){
 return <svg className="d36-bean" width="32" height="32" viewBox="0 0 40 40" aria-hidden>
 <path d="M19 8C21 2 27 1 33 3c-1 6-7 10-14 5" fill="#8cab5d"/><path fill="#19775e" d="M36 22c0 10-7 16-17 16S2 33 2 24C2 12 15 7 24 11c9 2 12 6 12 11Z"/>
 <g fill="white"><ellipse cx="13" cy="23" rx="2" ry="3.1"/><ellipse cx="25" cy="23" rx="2" ry="3.1"/></g><path d="M16.5 28q2.5 3 5 0" stroke="white" strokeWidth="1.7" strokeLinecap="round" fill="none"/></svg>
}
// A quiet, responsive landscape painted from paths. No external image requests.
export function Lake(){
 return <svg className="d36-lake" viewBox="0 0 1600 480" preserveAspectRatio="none" aria-hidden>
 <defs>
 <linearGradient id="lake36" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#dcece3"/><stop offset="1" stopColor="#b0d6ce"/></linearGradient>
 <linearGradient id="ridge36" x1=".2" x2=".85" y1="0" y2=".2"><stop stopColor="#71a89a"/><stop offset=".5" stopColor="#bfd5c0"/><stop offset="1" stopColor="#81ada0"/></linearGradient>
 <symbol id="spruce36" viewBox="0 0 30 94"><path d="M14 93V78L0 81l7-14-5 2 8-18-6 4 7-19-4 3 5-17-2 3L15 0l5 25-2-2 5 16-4-3 7 19-6-4 8 18-5-2 7 14-14-3v15z"/></symbol>
 </defs>
 <circle cx="1270" cy="151" r="64" fill="#ffd8a2"/>
 <path fill="#dee6d6" d="M0 66l110 73 39-8 114 51 57 1 102 46 28-6 101 37 85-6 66 23 100-19 142-38 55 6 108-53 67 19 106-34 73-53 32-6 85-53 120-35v300H0Z"/>
 <path fill="url(#ridge36)" d="M0 112q74 20 145 81l42-5 161 42 54 2 170 41 163 9 201-13 77-24 72 4 78-26 58-5 85-44 104-15 190-94v246H0Z"/>
 <path fill="url(#lake36)" d="M0 280h1600v200H0z"/>
 {Array.from({length:65},(_,i)=><path key={i} stroke="white" opacity={.26+(i%7)*.065} strokeWidth={1+i%2} d={"M"+(i*231.5%1590)+" "+(289+(i*37)%188)+"h"+(18+i%4*16)}/>)}
 <path fill="#66988c" d="M0 108c144 13 189 110 343 136l168 27 108 21-619 9zm1600 30q-98 16-180 67-94 61-311 86l491-1z"/>
 {[0,1].map(s=><g key={s} transform={s?"translate(1600 14) scale(-1 1)":""}>
 {Array.from({length:60},(_,i)=>{const x=6*i,h=(65+Math.sin(i*5)*24)*(1-i/75);return <use key={i} href="#spruce36" width={h*.39} height={h} x={x} y={202+Math.sin(x/77)*10+x*.384-h} fill={i%3?"#477d70":"#548878"}/>})}
 <path d="M0 192q129 70 238 84l78 29 142 31L0 354Z" fill="#477d70"/>
 <path d="M0 281q168 35 234 96t276 103H0Z" fill="#30695c"/>
 {Array.from({length:21},(_,i)=>{const h=50+Math.sin(i*9)*26+5*(20-i);return <use key={i} href="#spruce36" width={h*.36} height={h} x={i*13-15} y={310+i*5-h} fill="#30695c"/>})}
 </g>)}
 <path fill="#256053" d="M0 321q137 52 210 87l107 13q148 21 276 59H0zm1600 39q-146 58-217 65t-231 55h448Z"/>
 <path d="M1020 152q8-3 15 4 3-10 17-11m-71 25q5-1 10 4 2-7 12-8m-42-20q5-3 10 2 3-7 12-8" stroke="#5b7970" strokeWidth="2.5" strokeLinecap="round" fill="none"/>
 </svg>
}
