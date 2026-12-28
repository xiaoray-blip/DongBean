import {memo} from "react";

// A layered paper landscape. The horizon and the foreground scale independently
// of the controls so the valley stays clear at narrow desktop sizes.
const line = {
  scenery:"M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3z M3 17l5-5q1-1 2 0l3 3 3-3q1-1 2 0l3 3 M16 7.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0",
  monitor:"M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2z M9 21h6m-3-4v4",
  down:"m6 9 6 6 6-6",
  layers:"m3 7 9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4",
  pin:"M6 10a6 6 0 0 1 12 0c0 5-6 10-6 10S6 15 6 10Z M12 7a2.5 2.5 0 1 0 .1 0",
  grid:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  search:"M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M16 16l5 5",
  send:"M12 20V4 M5 11l7-7 7 7",
  book:"M2 5q6-2 10 1v14q-4-3-10-1z M22 5q-6-2-10 1v14q4-3 10-1z",
  add:"M12 4v16 M4 12h16", back:"M20 12H4 M11 5l-7 7 7 7",close:"M5 5l14 14 M19 5 5 19",
  right:"m9 5 7 7-7 7", check:"m4 13 5 5L20 6",
  home:"M3 10 12 3 21 10v10h-6v-6H9v6H3Z",
  paper:"M6 3h9l4 4v14H5V3Z M14 3v6h5 M9 13h6 M9 17h5",
  spark:"m10 4 2.3 6.7L19 13l-6.7 2.3L10 22l-2.3-6.7L1 13l6.7-2.3z M19 2v6 M16 5h6",
  tune:"M3 6h5m4 0h9M3 17h10m4 0h4M8 6a2 2 0 1 0 4 0 2 2 0 0 0-4 0m5 11a2 2 0 1 0 4 0 2 2 0 0 0-4 0",
  user:"M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21a8 7 0 0 1 16 0",
  workflow:"M3 3h6v6H3z M15 15h6v6h-6z M9 6h6q3 0 3 3v6 M6 9v6q0 3 3 3h6",
  folder:"M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z M2 10h20",
  clip:"M20 11 11 20a6 6 0 0 1-8-8l9-9a4 4 0 0 1 6 6l-9 9a2 2 0 1 1-3-3l8-8",
  cpu:"M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3",
  compass:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M8 16l2.3-5.7L16 8l-2.3 5.7Z",
  art:"M12 21a9 9 0 1 1 9-9c0 4-3 3-5 3-4 0 1 6-4 6Z M6 12h.6 M9 8h.6 M14 7h.6 M17 11h.6",
  game:"M7 6h10q3 .2 4 5l1 6c0 3-3 4-5 1l-2-2H9l-2 2c-2 3-5 2-5-1l1-6q1-5 4-5Z M6 11h4 M8 9v4 M15 12h.3 M18 10h.3",
  leaf:"M20 3C8 3 2 8 6 17c8 4 14-1 14-14ZM3 21 14 10",
  chat:"M21 11a9 8 0 0 1-9 8q-2 0-4-.6L3 21l1-5a9 8 0 1 1 17-5 M8 10h8m-8 3h5",
  refresh:"M20 11a8 8 0 1 0-2.3 6 M20 4v7h-7"
};
export type MarkName=keyof typeof line;
export function Mark({name,n=19}:{name:MarkName;n?:number}) {
  return <svg className="db-mark" aria-hidden viewBox="0 0 24 24" width={n} height={n} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={line[name]}/></svg>
}
export function Sprout(){
  return <svg width="34" height="34" viewBox="0 0 38 38" aria-hidden>
    <path d="M18 13C16 4 5 5 5 5s0 10 13 8" fill="#83be59"/><path d="M18 14Q18 1 32 2q-1 11-14 12" fill="#15936e"/>
    <path d="M3 25c0-16 30-21 32-2 2 16-31 18-32 2" fill="#11735e"/>
    <path d="M8 26c0-11 20-13 21-1 0 9-21 11-21 1" fill="#fffdf3"/>
    <path d="M14 24v2m9-2v2" stroke="#164d3c" strokeWidth="2.5" strokeLinecap="round"/>
  </svg>
}
const rand=(k:number)=>(Math.sin(k*183.28+27.9)*27629.28%1+1)%1;
function Trees({x,y,w,h,count,dir=1}:{x:number;y:number;w:number;h:number;count:number;dir?:number}) {
  return <g transform={`translate(${x} ${y}) scale(${dir} 1)`}>
    {Array.from({length:count},(_,i)=>{
      const a=i/count, r=rand(i+4);
      return <use key={i} href={i%3?"#db-fir":"#db-tree"} transform={`translate(${a*w} ${h*a+Math.sin(i*.48)*6}) scale(${(.31+r*.9)*(1-a*.7)})`}/>
    })}
  </g>
}
function Grass({right=false}:{right?:boolean}){
 return <g transform={right?"translate(1440 0) scale(-1 1)":undefined}>
  {Array.from({length:64},(_,i)=>{
    const a=rand(i+17),b=rand(i+28),c=rand(i+49);
    return <use key={i} href={i%4===0?"#db-daisy":"#db-grass"} transform={`translate(${a*488} ${827+a*82+b*80}) rotate(${c*74-37}) scale(${1.24-a*.89+c*.22})`} fill={i%2?"#5baca1":"#b9dc8b"}/>
  })}
 </g>
}
export const Valley=memo(function Valley(){
 return <svg className="db-valley" aria-hidden viewBox="0 0 1440 920" preserveAspectRatio="none">
  <defs>
   <linearGradient id="db-sky" x2="0" y2="1"><stop stopColor="#c7eee8"/><stop offset=".38" stopColor="#ecf8ef"/><stop offset=".68" stopColor="#fff7db"/><stop offset="1" stopColor="#ffedb8"/></linearGradient>
   <radialGradient id="db-haze"><stop stopColor="#fffef3"/><stop offset="1" stopColor="#fffef3" stopOpacity="0"/></radialGradient>
   <linearGradient id="db-hill" x2=".3" y2="1"><stop stopColor="#8bcebe"/><stop offset="1" stopColor="#e0edbb"/></linearGradient>
   <linearGradient id="db-field" x2=".2" y2="1"><stop stopColor="#e0ee96"/><stop offset="1" stopColor="#6cb59d"/></linearGradient>
   <linearGradient id="db-meadow" x2=".25" y2="1"><stop stopColor="#93cc91"/><stop offset="1" stopColor="#318b82"/></linearGradient>
   <linearGradient id="db-stream" x2="0" y2="1"><stop stopColor="#fffad8"/><stop offset="1" stopColor="#8cd5cf"/></linearGradient>
   <path id="db-fir" d="M0-93-15-50-9-52-23-23-14-27-29 0H27L14-26 22-23 9-53 15-50Z"/>
   <path id="db-tree" d="M-2 0v-18C-38-17-20-84 0-84c18 0 35 66 3 66V0Z"/>
   <path id="db-grass" d="M0 0Q-4-44-28-52Q-25-21 0 0Q26-60 18-75Q-1-56 0 0Q18-28 38-24Q25-3 0 0"/>
   <g id="db-daisy"><path d="M0 0Q5-35 0-49" stroke="#5e9b65" fill="none" strokeWidth="2.5"/>
    <g fill="#fffbe0">{[0,60,120,180,240,300].map(a=><ellipse key={a} rx="4" ry="7" cy="-59" transform={`rotate(${a} 0 -50)`}/>)}</g>
    <circle cy="-50" r="5" fill="#ffc342"/></g>
   <path id="db-cloud" d="M0 0q15-19 50-18c13-35 79-40 100-2q17-8 40 8Q236-10 246 0z"/>
   <path id="db-bird" d="M0 0q11-3 16 9 8-12 20-10"/>
  </defs>
  <rect width="1440" height="920" fill="url(#db-sky)"/>
  <ellipse cx="717" cy="382" rx="716" ry="539" fill="url(#db-haze)" opacity=".86"/>
  <g fill="#fffef1" opacity=".84"><use href="#db-cloud" transform="translate(-56 262) scale(1.5 .92)"/><use href="#db-cloud" transform="translate(1160 204) scale(1.4 .96)"/><use href="#db-cloud" transform="translate(933 329) scale(.58 .25)"/><use href="#db-cloud" transform="translate(30 389) scale(.65 .32)"/></g>
  <circle cx="1140" cy="265" r="145" fill="url(#db-haze)"/><circle cx="1140" cy="265" r="49" fill="#fff7c8" stroke="#fffcea" strokeWidth="5"/>
  <g fill="none" stroke="#538d80" strokeWidth="3.6" strokeLinecap="round" opacity=".68">
    <use href="#db-bird" transform="translate(265 199) rotate(-14) scale(.83)"/><use href="#db-bird" transform="translate(314 183) rotate(9) scale(.55)"/><use href="#db-bird" transform="translate(328 218) rotate(15) scale(.38)"/>
  </g>
  <path fill="#cce6d7" d="M0 404Q94 410 183 510T398 583Q491 555 608 627Q756 572 819 584Q923 566 1035 500T1178 474C1280 478 1344 364 1440 351V920H0Z"/>
  <path fill="#b8e1d2" d="M0 462C260 476 249 639 644 628Q727 639 837 599C970 501 1090 590 1181 533Q1360 391 1440 438V920H0Z"/>
  <path fill="url(#db-hill)" d="M0 498Q168 516 278 593C407 671 471 590 649 651Q751 673 842 637C928 624 991 586 1080 596C1231 622 1302 491 1440 491V920H0Z"/>
  <g fill="#7fc2ab" opacity=".8"><Trees x={-3} y={564} w={378} h={99} count={29}/><Trees x={1444} y={561} w={375} h={94} count={26} dir={-1}/></g>
  <path fill="url(#db-field)" d="M0 554C199 570 248 671 476 645Q611 625 722 663Q873 667 984 635C1242 616 1272 525 1440 549V920H0Z"/>
  <path fill="#d9ec9b" d="M0 678C342 633 539 678 709 671Q934 664 1155 616T1440 608V920H0Z"/>
  <path fill="url(#db-stream)" d="M670 661C828 662 884 674 733 689C553 705 509 710 738 733C1041 762 704 795 632 824Q481 896 587 928H1066Q818 818 1012 793C1243 760 994 722 758 716C585 712 679 703 759 693C892 676 852 659 670 661Z"/>
  <path stroke="#fffce9" strokeWidth="4" fill="none" strokeLinecap="round" opacity=".82" d="M741 742h90m28 8h17m-127 72h69m32-18h29m-176 59h105m-67 13h37"/>
  <g fill="#51a48e"><Trees x={-1} y={642} w={310} h={55} count={18}/><Trees x={1437} y={656} w={281} h={27} count={15} dir={-1}/></g>
  <path fill="url(#db-field)" d="M0 595C314 702 526 679 727 755C558 758 429 847 616 920H0Z"/>
  <path fill="url(#db-meadow)" d="M0 655Q266 688 538 806L0 920Z M1440 598C1163 701 965 664 863 704Q1213 719 991 796L1440 920Z"/>
  <path fill="url(#db-field)" d="M1440 654Q1289 635 1076 697L1242 721Q1099 720 990 788L1440 825Z"/>
  <path fill="#499e86" d="M0 757Q153 675 389 791T737 920H0ZM1440 683Q1201 714 1024 818L874 920H1440Z"/>
  <path fill="url(#db-meadow)" d="M1440 702C1238 725 1139 771 1094 806Q1191 792 1271 802Q1119 811 960 920H1440Z M0 718Q176 752 417 869Q292 847 258 847L416 920H0Z"/>
  <path fill="#297f77" d="M0 752C65 723 118 843 198 811Q263 802 352 921H0ZM1440 801Q1384 795 1370 837Q1266 795 1180 920H1440Z"/>
  <Grass/><Grass right/>
  {Array.from({length:112},(_,i)=>{
    const a=rand(i+32),b=rand(i+226),x=i%2===0?a*560:1440-a*427;
    return <ellipse key={i} cx={x} cy={653+a*90+b*129} rx={1+b*2.1} ry={1+b*1.2} fill={i%4?"#fffee1":"#ffcd66"} opacity={.5+b*.5}/>
  })}
 </svg>
});

