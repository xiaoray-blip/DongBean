import {localApps, webResource} from "./workflows";

// Only local capability names enter this model. Each bit marks *presence* in a
// local hour, so a hundred switches in that hour count the same as one visit.
const apps=new Set(localApps.map(a=>a.id));
const ids=[...apps,webResource.id];
const retention=180, maxLinks=24, maxLength=4, quietDays=14;
const dayMs=86400000, quarterMs=900000;
type Link={ids:string[];hour:number};
type Day={day:number;hours:Record<string,number>;links:Link[]};
type Feedback={id:string;day:number;positive:boolean};
type Tail={quarter:number;ids:string[]};
export type Patterns={version:3;days:Day[];feedback:Feedback[];tail:Tail|null};
export const blankPatterns=():Patterns=>({version:3,days:[],feedback:[],tail:null});
export const interruptPatterns=(p:Patterns):Patterns=>p.tail?{...p,tail:null}:p;
const validId=(id:unknown):id is string=>typeof id==="string"&&ids.includes(id);
const integer=(x:unknown,lo:number,hi:number):x is number=>Number.isSafeInteger(x)&&Number(x)>=lo&&Number(x)<=hi;
const validTime=(at:number)=>integer(at,0,8640000000000000-dayMs);
const validDay=(n:unknown)=>integer(n,-1,100000000);
const validChain=(chain:string[],min:number)=>Array.isArray(chain)&&chain.length>=min&&chain.length<=maxLength&&
  new Set(chain).size===chain.length&&Array.from(chain).every(id=>apps.has(id));
const clock=(at:number)=>{
  const d=new Date(at);
  return {day:Math.floor((at-d.getTimezoneOffset()*60000)/dayMs),hour:d.getHours(),quarter:Math.floor(at/quarterMs)};
};
const weekday=(day:number)=>(day+4)%7;
const weekend=(w:number)=>w===0||w===6;
const inRange=(d:number,now:number)=>d<=now&&now-d<retention;

// Copy known values only, including in nested rows. A malformed link is never
// shortened into a new, unobserved sequence. No user-supplied labels survive.
export function readPatterns(raw:unknown):Patterns{
  const v=raw as Partial<Patterns>|null;
  if(v?.version!==3||!Array.isArray(v.days)||v.days.length>retention||
    !Array.isArray(v.feedback)||v.feedback.length>ids.length)return blankPatterns();
  const days:Day[]=[];
  for(const row of v.days){
    if(!validDay(row?.day)||row.day<=(days.at(-1)?.day??-2)||typeof row.hours!=="object"||!row.hours||
      !Array.isArray(row.links)||row.links.length>maxLinks)continue;
    const hours:Record<string,number>={};
    for(const id of ids)if(Object.hasOwn(row.hours,id)&&integer(row.hours[id],1,0xffffff))hours[id]=row.hours[id];
    if(!Object.keys(hours).length)continue;
    const links:Link[]=[],seen=new Set<string>();
    for(const item of row.links){
      if(!validChain(item?.ids,2)||!integer(item.hour,0,23)||!item.ids.every(id=>hours[id])||
        !(hours[item.ids.at(-1)!]&(1<<item.hour)))continue;
      const key=item.ids.join(" ");
      if(!seen.has(key)){seen.add(key);links.push({ids:[...item.ids],hour:item.hour})}
    }
    days.push({day:row.day,hours,links});
  }
  const feedback:Feedback[]=[];
  for(const f of v.feedback){
    if(validId(f?.id)&&validDay(f.day)&&typeof f.positive==="boolean"&&!feedback.some(e=>e.id===f.id))
      feedback.push({id:f.id,day:f.day,positive:f.positive});
  }
  const last=days.at(-1),t=v.tail;
  let tail:Tail|null=null;
  if(last&&t&&integer(t.quarter,0,Math.floor((8640000000000000-dayMs)/quarterMs))&&
    validChain(t.ids,1)&&t.ids.every(id=>last.hours[id])){
    const c=clock(t.quarter*quarterMs);
    if(c.day===last.day&&(last.hours[t.ids.at(-1)!]&(1<<c.hour)))tail={quarter:t.quarter,ids:[...t.ids]};
  }
  return {version:3,days,feedback,tail};
}

export function observe(p:Patterns,id:string,at:number):Patterns{
  if(!validId(id)||!validTime(at))return interruptPatterns(p);
  const {day,hour,quarter}=clock(at);
  const last=p.days.at(-1);
  if(last&&last.day>day||p.tail&&p.tail.quarter>quarter)return interruptPatterns(p);
  const prev=last?.day===day?last:undefined;
  if(prev&&p.tail?.quarter===quarter&&p.tail.ids.at(-1)===id)return p;
  const hours={...prev?.hours,[id]:(prev?.hours[id]??0)|(1<<hour)};
  const prior=prev&&p.tail&&quarter-p.tail.quarter<=2?p.tail.ids:[];
  // Leave a hard break at a browsing session. The plan executor only accepts
  // local capabilities and must not forge adjacency across an external visit.
  const chain=prior.at(-1)===id?prior.slice():[...prior.slice(prior.indexOf(id)+1),id].slice(-maxLength);
  const links=prev?.links.slice()??[];
  const tail=apps.has(id)?{quarter,ids:chain}:null;
  if(tail)for(let n=2;n<=chain.length;n++){
    const path=chain.slice(-n);
    if(!links.some(l=>l.ids.join(" ")===path.join(" ")))links.push({ids:path,hour});
  }
  const days=prev?p.days.slice(0,-1):p.days.filter(r=>inRange(r.day,day));
  days.push({day,hours,links:links.slice(-maxLinks)});
  return {version:3,days,tail,feedback:p.feedback.filter(f=>inRange(f.day,day))};
}

export function rate(p:Patterns,id:string,positive:boolean,at:number):Patterns{
  if(!validId(id)||typeof positive!=="boolean"||!validTime(at))return p;
  const {day}=clock(at);
  if(p.feedback.some(f=>f.day>day)||(p.days.at(-1)?.day??-1)>day)return p;
  const feedback=p.feedback.filter(f=>f.id!==id&&inRange(f.day,day));
  feedback.push({id,positive,day});
  return {version:3,feedback,days:p.days.filter(row=>inRange(row.day,day)),tail:null};
}

// Deleting one activity also removes all transitions that involved it.
export function forgetPattern(p:Patterns,id:string):Patterns{
  if(!validId(id))return p;
  const days:Day[]=[];
  for(const row of p.days){
    const hours={...row.hours};
    delete hours[id];
    if(Object.keys(hours).length)days.push({...row,hours,links:row.links.filter(l=>!l.ids.includes(id))});
  }
  return {version:3,days,tail:null,feedback:p.feedback.filter(f=>f.id!==id)};
}

// Short memory tracks new routines. A slower component retains weekly habits
// through gaps. Confidence represents support, not a calibrated probability.
const weight=(age:number)=>.91*2**(-age/4)+.09*2**(-age/35);
const timeWeight=(hours:number,hour:number)=>{
  const has=(h:number)=>hours&(1<<((h+24)%24));
  if(has(hour))return 1;
  if(has(hour+1)||has(hour-1))return .7;
  if(has(hour+2)||has(hour-2))return .35;
  return .05;
};
const rounded=(v:number)=>Math.round(v*10000)/10000;
type Rank={id:string;reason:string;score:number;confidence:number;days:number};
type Prediction={ranked:Rank[];days:number;muted:string[];confidence:number;sequence:string[];sequenceReason:string};
export function predict(p:Patterns,at:number):Prediction{
  const out:Prediction={ranked:[],days:0,muted:[],confidence:0,sequence:[],sequenceReason:""};
  if(!validTime(at))return out;
  const {day,hour,quarter}=clock(at),today=weekday(day);
  const feedback=new Map(p.feedback.filter(f=>inRange(f.day,day)).map(f=>[f.id,f]));
  out.muted=[...feedback.values()].filter(f=>!f.positive&&day-f.day<quietDays).map(f=>f.id);
  const current=p.tail&&p.tail.quarter<=quarter&&quarter-p.tail.quarter<=2&&p.days.at(-1)?.day===day?
    p.tail.ids.at(-1):undefined;
  const counts=new Map(ids.map(id=>[id,{days:0,mass:0,after:0,follows:0,weekly:0,near:0}]));
  const flows=new Map<string,{ids:string[];mass:number;days:number}>();
  for(const row of p.days){
    if(!inRange(row.day,day))continue;
    out.days++;
    const age=day-row.day,w=weekday(row.day),fresh=weight(age);
    const scale=fresh*(w===today?4:weekend(w)===weekend(today) ? .7 : .08);
    for(const [id,c] of counts){
      const hours=row.hours[id];
      if(!hours)continue;
      const affinity=timeWeight(hours,hour);
      c.days++;c.mass+=scale*affinity;
      if(affinity>=.7){c.near++;if(w===today)c.weekly++}
    }
    for(const {ids:path,hour:when} of row.links){
      if(path.some(id=>out.muted.includes(id)))continue;
      const key=path.join(" "),chain=flows.get(key)??{ids:path,mass:0,days:0};
      chain.days++;chain.mass+=scale*(.2+.8*timeWeight(1<<when,hour));
      flows.set(key,chain);
      if(current===path[0]&&path.length===2){
        const c=counts.get(path[1])!;
        c.after+=fresh;c.follows++;
      }
    }
  }
  for(const [id,c] of counts){
    if(out.muted.includes(id))continue;
    const f=feedback.get(id);
    if(!f?.positive&&c.days<2)continue;
    const prior=f?(f.positive?6:-2)*2**(-(day-f.day)/30):0;
    const mass=c.mass+(c.follows>=2?2.6*c.after:0);
    const score=Math.log1p(mass)+prior;
    if(score<.08)continue;
    const support=1-Math.exp(-mass/3);
    const confidence=rounded(Math.max(f?.positive ? .94*2**(-(day-f.day)/30) : 0,support*c.days/(c.days+2)));
    const reason=f?.positive&&prior>=1?"你主动选择了这个应用":
      c.follows>=2&&2.6*c.after>c.mass?"有 "+c.follows+" 天在当前应用后使用":
      c.weekly>=2?"有 "+c.weekly+" 周在周"+"日一二三四五六"[today]+"的相近时段使用":
      c.near>=2?"有 "+c.near+" 天在相近时段使用":"近期有 "+c.days+" 天使用";
    out.ranked.push({id,score:rounded(score),confidence,reason,days:c.days});
  }
  out.ranked.sort((a,b)=>b.score-a.score||b.confidence-a.confidence||a.id.localeCompare(b.id));
  out.ranked=out.ranked.slice(0,6);
  const [first,second]=out.ranked;
  if(first)out.confidence=rounded(first.confidence*(1-(second?.score??0)/(2*first.score)));
  const score=(v:{mass:number;ids:string[]})=>v.mass*(1+.65*(v.ids.length-2))*(v.ids[0]===current?1.6:1);
  const best=[...flows.values()].filter(v=>v.days>=2&&v.mass>=.15).sort((a,b)=>score(b)-score(a)||b.days-a.days)[0];
  if(best){
    out.sequence=[...best.ids];
    out.sequenceReason="有 "+best.days+" 天以这个顺序连续使用";
  }
  return out;
}

// Only propose a recurring hour that has evidence on each named weekday.
// Fixed local wall time after approval. Learning cannot reschedule an existing grant.
export function researchTime(p:Patterns,at:number,muted:string[]){
  if(!validTime(at))return;
  const {day}=clock(at);
  const ids=["lab","study","physics","code"].filter(id=>!muted.includes(id));
  const counts=Array.from({length:24},()=>Array(7).fill(0) as number[]);
  for(const row of p.days){
    if(row.day>day||day-row.day>=42)continue;
    const mask=ids.reduce((bits,id)=>bits|(row.hours[id]??0),0);
    for(let h=0;h<24;h++)if(mask&(1<<h))counts[h][weekday(row.day)]++;
  }
  const candidates=counts.map((row,hour)=>{
    const days=row.flatMap((n,d)=>n>=2?[d]:[]);
    return {hour,minute:0,days,support:days.reduce((n,d)=>n+row[d],0)};
  }).filter(x=>x.support>0);
  return candidates.sort((a,b)=>b.support-a.support||a.hour-b.hour)[0];
}
