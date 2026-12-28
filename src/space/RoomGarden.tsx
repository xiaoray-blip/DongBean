import {useId,useState} from "react";
import {LiveCompanion} from "../components/LiveCompanion";
import {readIdentity} from "../lib/identity";
import {memoryKinds,type MemoryEntry} from "../lib/memory22";
import type {RoomPanelProps} from "./Room36";

type Place="books"|"works"|"lab"|"memory"|"bench";
type Item={id:string;name:string};
const areas:Record<Place,[string,string]>={books:["书架","书架与资料"],works:["作品墙","软件与空间"],lab:["实验台","研究课题"],memory:["回忆册","约定与记忆"],bench:["工作桌","创作与协作"]};
const state:Record<string,string>={paused:"已暂停",scheduled:"已排期",done:"已完成",running:"进行中"};
const colors=["#bd6746","#e9b160","#3a7368","#e2bf99","#869a77","#7c5960","#68959c"];
function Books({x,y,n}:{x:number;y:number;n:number}){
  return <g transform={'translate('+x+' '+y+')'}>{Array.from({length:n},(_,i)=>{
    const h=32+(i*13)%22;
    return <g key={i} transform={'translate('+i*13+' 0)'}>
      <rect y={-h} width="12.5" height={h} fill={colors[i%colors.length]} rx="2"/>
      <path d={'M3 '+(7-h)+'h7M3 -6h7'} stroke="#ffedca" strokeWidth="2"/>
      <path d={'M2 -2v-'+(h-5)} stroke="white" strokeWidth="1.5" opacity=".24"/>
    </g>;
  })}</g>;
}
function Interior(){
  const id="room"+useId().replace(/[^a-z0-9]/gi,"");
  const fill=(name:string)=>"url(#"+id+name+")";
  return <svg className="r36drawing" viewBox="0 0 640 382" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <linearGradient id={id+"wall"} x2="0.9" y2="1"><stop stopColor="#f5dfb6"/><stop offset=".4" stopColor="#fff3d4"/><stop offset="1" stopColor="#d9b995"/></linearGradient>
      <linearGradient id={id+"sky"} x2="0" y2="1"><stop stopColor="#84b8c3"/><stop offset="1" stopColor="#fff5ca"/></linearGradient>
      <radialGradient id={id+"sun"}><stop stopColor="#fff9d7"/><stop offset="1" stopColor="#ffe2a4" stopOpacity="0"/></radialGradient>
      <clipPath id={id+"arch"}><path d="M195 208V117A125 111 0 0 1 445 117V208Z"/></clipPath>
    </defs>
    <path d="M0 0H640V382H0Z" fill={fill("wall")}/>
    <path d="M0 223H640V382H0Z" fill="#a8b69b"/>
    {Array.from({length:24},(_,i)=><path key={i} d={'M'+i*28+' 224V340'} stroke="#8f9b82" strokeWidth="2" opacity=".7"/>)}
    <path d="M0 222H640M0 331H640" stroke="#83917b" strokeWidth="9"/>
    <path d="M0 216H640" stroke="#fcdfb3" strokeWidth="6"/>
    <path d="M0 337H640V382H0Z" fill="#cc9c72"/>
    <path d="M0 351H640M0 371H640M37 337L3 382M310 337L304 382M588 337L620 382" stroke="#b88059" strokeWidth="2"/>
    <g clipPath={fill("arch")}>
      <rect x="190" width="260" height="213" fill={fill("sky")}/>
      <circle cx="365" cy="69" r="90" fill={fill("sun")}/><circle cx="365" cy="69" r="22" fill="#fffbde"/>
      <path d="M290 50q-12 -18 -30 -5q-9 -10 -20 5h-20v4h86zM313 93h125q-3 -10 -19 -10q-15 -18 -37 3q-28 -5 -69 7" fill="#fff9df" opacity=".76"/>
      <path d="M185 132Q230 113 265 128T349 122T455 102V215H185Z" fill="#96b495"/>
      <path d="M187 111Q245 141 322 153T452 140V214H187Z" fill="#578975"/>
      <path d="M175 150Q222 142 283 166T450 150V210H175Z" fill="#36685b"/>
      <path d="M230 98q12 -3 16 5q3 -12 16 -10M269 81q6 -1 8 3q3 -6 9 -4" stroke="#4b716a" strokeWidth="2.2" fill="none"/>
      <path d="M320 0V212M186 115H450" stroke="#fff1cd" strokeWidth="7"/>
    </g>
    <path d="M195 208V117A125 111 0 0 1 445 117V208Z" fill="none" stroke="#b47d52" strokeWidth="8"/>
    <path d="M199 206V117A121 107 0 0 1 441 117V206" stroke="#fff3d2" strokeWidth="5" fill="none"/>
    <path d="M183 211H458" stroke="#935840" strokeWidth="12"/>
    <path d="M182 207H457" stroke="#ffdb9a" strokeWidth="7"/>
    <path d="M204 0L344 0L122 280H0V223Z" fill="#fffce7" opacity=".2"/>
    <path d="M310 200L433 203L213 382H29Z" fill="#ffedae" opacity=".22"/>
    <g transform="translate(16 53)">
      <rect width="150" height="250" rx="5" fill="#946047"/>
      <rect x="8" y="6" width="134" height="235" fill="#704b3d"/>
      <Books x={13} y={61} n={9}/><Books x={17} y={123} n={6}/><Books x={80} y={184} n={4}/>
      <path d="M100 85L116 121" strokeWidth="14" stroke="#df8c54"/>
      <rect x="18" y="149" width="56" height="35" fill="#f4c88c" rx="3"/>
      <rect x="28" y="157" width="36" height="13" fill="#fff4d0" rx="3"/>
      {[0,61,123,184,241].map(y=><path key={y} d={'M2 '+y+'h146'} stroke="#dea06a" strokeWidth="8"/>)}
      <path d="M24 -44L50 -4H-2Z" fill="#568e78" transform="translate(17 -4)"/>
      <path d="M55 -18Q71 -42 109 -43Q89 -21 55 -18M51 -12Q46 -41 18 -46Q25 -23 51 -12" fill="#39665b"/>
      <path d="M23 -23h56l-7 20H29Z" fill="#bb674d"/>
    </g>
    <g transform="translate(462 26)">
      <rect x="3" y="6" width="150" height="141" fill="#8c5a40" opacity=".2" rx="5"/>
      <rect width="150" height="141" fill="#a46745" rx="5"/>
      <rect x="6" y="6" width="138" height="129" fill="#dca26e"/>
      <g transform="rotate(-7 50 48)">
        <rect x="16" y="17" width="66" height="73" fill="#fff5db"/>
        <rect x="20" y="22" width="58" height="50" fill="#95b6b2"/>
        <circle cx="57" cy="37" r="10" fill="#ffe6a7"/>
        <path d="M20 72V63L42 38L58 60L67 50L78 67V72" fill="#396b61"/>
        <circle cx="48" cy="18" r="4" fill="#9c5039"/>
      </g>
      <g transform="rotate(8 105 57)"><rect x="90" y="27" width="46" height="51" fill="#f7c858"/>
        <path d="M99 43h24M99 50h29M99 57h13" stroke="#ac7945" strokeWidth="3"/>
        <circle cx="111" cy="30" r="4" fill="#648478"/></g>
      <path d="M65 110l35 -23l33 22" stroke="#f5dfb7" strokeWidth="4" fill="none"/>
    </g>
    <ellipse cx="325" cy="360" rx="212" ry="19" fill="#b37f59" opacity=".5"/>
    <rect x="130" y="280" width="367" height="41" fill="#844d38" rx="6"/>
    <path d="M160 319V369M468 319V369" stroke="#835039" strokeWidth="17"/>
    <rect x="131" y="276" width="356" height="23" fill="#c38358" rx="5"/>
    <path d="M137 261H477L500 281H118Z" fill="#f7ce8b"/>
    <path d="M122 282H498" stroke="#a56a43" strokeWidth="10"/>
    <path d="M127 278H494" stroke="#ffdb9d" strokeWidth="4"/>
    <g transform="translate(167 156)">
      <path d="M7 106L53 53L34 16M-5 108H36" stroke="#40584e" fill="none" strokeWidth="8"/>
      <circle cx="53" cy="53" r="6" fill="#ce9a5c"/>
      <path d="M16 -4Q27 -20 52 10L74 10L43 43Z" fill="#276957"/>
      <path d="M52 39L74 13" stroke="#ffc767" strokeWidth="5"/>
      <path d="M52 43L42 107H164L73 15Z" fill="#fff5ba" opacity=".22"/>
    </g>
    <path d="M222 276L237 255L299 257L316 271L334 268L382 256L401 278Z" fill="#985b43"/>
    <path d="M222 272Q258 254 314 273Q354 253 403 271L390 249Q349 234 314 260Q275 232 241 250Z" fill="#fff7d9"/>
    <path d="M314 260V272" stroke="#b68a60" strokeWidth="3"/>
    <g transform="translate(7 330) rotate(-8)">
      <rect x="0" y="-66" width="110" height="90" fill="#9a5545" rx="6"/>
      <rect x="4" y="-70" width="108" height="90" fill="#fff2d5" rx="5"/>
      <rect x="4" y="-75" width="110" height="90" fill="#bd6c57" rx="6"/>
      <path d="M21 -75V15" stroke="#e39971" strokeWidth="4"/>
      <path d="M66 -56L72 -44L85 -42L75 -33L78 -20L66 -27L54 -20L56 -33L46 -42L60 -44Z" fill="#f9d799"/>
    </g>
    <g transform="translate(485 273)">
      <rect width="146" height="74" fill="#96705b" rx="4"/>
      <rect y="-4" width="146" height="11" fill="#f2c992"/>
      <path d="M11 25H132M11 51H132" stroke="#674934" strokeWidth="3"/>
      <path d="M68 15H89M68 39H89" stroke="#f0c783" strokeWidth="4"/>
      <g stroke="#37655c" strokeWidth="3.5" fill="#f5fcec">
        <path d="M42 -80V-57L15 -12Q13 -4 20 -4H92Q97 -4 96 -13L68 -57V-80Z"/>
        <path d="M39 -80H71M107 -75H133M110 -75V-17Q120 6 130 -17V-75Z"/>
      </g>
      <path d="M20 -11L37 -40Q49 -31 75 -40L92 -11Z" fill="#47aa8f"/>
      <path d="M113 -45H127V-17Q120 -1 113 -17Z" fill="#e4a154"/>
      <g fill="#fff9dd"><circle cx="44" cy="-24" r="4"/><circle cx="57" cy="-18" r="3"/><circle cx="63" cy="-32" r="3"/></g>
    </g>
  </svg>
}

export function RoomGarden({status,data,task,send,open,onBoard}:RoomPanelProps&{open:(t:"study"|"forge"|"growth"|"desk")=>void}){
  const identity=readIdentity(status?.identity);
  const [zone,setZone]=useState<Place>("lab");
  const [memories,show]=useState<MemoryEntry[]>([]);
  const [query,setQuery]=useState("");
  const [text,read]=useState("");
  const missions:any[]=data.continuity?.missions??[];
  const all=[...missions].sort((a,b)=>Number(a.status==="done")-Number(b.status==="done")||b.due-a.due);
  const resources:Item[]=status?.resources??[],spaces:Item[]=status?.boards??[];
  const apps:Item[]=[...(data.software?.apps??[]),...(status?.skills??[])];
  const memory=(q:string)=>task(async()=>show(await send(q.trim()?"recall":"memoryList",q.trim()?{text:q}:{})),false);
  const pick=(place:Place)=>{
    setZone(place);read("");setQuery("");show([]);
    if(place==="memory"&&status?.memory)memory("");
  };
  return <>
    <div className="r36view">
      <Interior/>
      {identity.frame!=="hidden"&&!status?.day?.plain&&<div className="r36visitor"><LiveCompanion identity={identity} busy={missions.some(v=>v.status==="running")}/></div>}
      {(Object.keys(areas) as Place[]).map(k=><button key={k} className={"r36place r36-"+k} aria-pressed={zone===k} onClick={()=>pick(k)}>{areas[k][0]}</button>)}
    </div>
    <div className="r36line"><h3>{areas[zone][1]}</h3>
      {zone!=="memory"&&<button className="r36primary" onClick={()=>open(zone==="works"||zone==="bench"?"forge":"study")}>
        {zone==="lab"?"管理课题":zone==="books"?"加入材料":"去工坊"}
      </button>}
    </div>
    {zone==="lab"&&<>
      {data.continuity?.paused&&<small>自动调度已暂停</small>}
      {!all.length&&<p>挑一两份材料，咱们一起试着找出值得验证的问题。</p>}
      {all.slice(0,3).map(m=><article key={m.id}><strong>{m.goal}</strong>
        <small>{state[m.status]??m.status} · {m.completed} / {m.rounds} 轮 {m.status==="scheduled"&&" · "+new Date(m.due).toLocaleString("zh-CN")}</small>
        {m.problem&&<p>{m.problem}</p>}{m.last&&<p>{m.last.next}</p>}
        {m.last?.resource&&<button onClick={()=>task(async()=>read((await send("read",{resource:m.last.resource})).text),false)}>读最近一份报告</button>}
      </article>)}
    </>}
    {zone==="books"&&<><small>最近收入 · 共 {resources.length} 份材料</small><div className="r36line">
      {resources.slice(0,8).map(r=><button key={r.id} onClick={()=>task(async()=>read((await send("read",{resource:r.id})).text),false)}>{r.name}</button>)}
    </div></>}
    {zone==="works"&&<><small>{apps.length} 件工具 · {spaces.length} 个空间</small><div className="r36line">
      {apps.slice(0,6).map(a=><button key={a.id} onClick={()=>open("forge")}>{a.name}</button>)}
      {spaces.slice(0,6).map(s=><button key={s.id} onClick={()=>onBoard(s.id)}>{s.name}</button>)}
    </div></>}
    {zone==="bench"&&<>
      <p>从输入和预期结果开始做一个工具，也可以从已经做好的工具中组合新流程。</p>
      <div className="r36line"><button onClick={()=>open("desk")}>跨软件协作</button><button onClick={()=>open("growth")}>校对与训练</button></div>
    </>}
    {zone==="memory"&&(status?.memory?<><div className="r36line">
      <input placeholder="回忆一条约定" aria-label="回忆线索" maxLength={800} value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)memory(query)}}/>
      <button onClick={()=>memory(query)}>查找</button><button onClick={()=>{setQuery("");memory("")}}>全部</button></div>
      {!memories.length&&<p>这里暂时没有对应的记忆。</p>}
      {memories.map(m=><article key={m.id}><small>{memoryKinds[m.kind]} · {new Date(m.at).toLocaleDateString("zh-CN")}</small>{m.text}</article>)}
    </>:<p>长期记忆已关闭。可以到偏好设置中决定是否开启。</p>)}
    {text&&<pre>{text}</pre>}
  </>;
}

