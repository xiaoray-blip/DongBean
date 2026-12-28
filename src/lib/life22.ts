export type Appointment22={id:string;when:string;title:string;note:string;notify:boolean;done:boolean;seen:boolean};
export type LifeData22={version:1;enabled:boolean;events:Appointment22[]};

function check(ok:unknown):asserts ok{if(!ok)throw Error("日程格式异常，请检查日期和内容。")}
const two=(n:number)=>String(n).padStart(2,"0");
export const day22=(d:Date)=>d.getFullYear()+"-"+two(d.getMonth()+1)+"-"+two(d.getDate());
export const localMinute22=(d:Date)=>day22(d)+"T"+two(d.getHours())+":"+two(d.getMinutes());
export function validWhen22(s:string){
  if(typeof s!=="string"||!/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d$/.test(s))return false;
  const d=new Date(s+"Z");
  return Number.isFinite(+d)&&d.toISOString().slice(0,16)===s;
}
export function month22(day:string){
  const [year,month]=day.split("-").map(Number);
  const first=new Date(year,month-1,1,12);
  const count=new Date(year,month,0,12).getDate();
  const pad=(first.getDay()+6)%7;
  return Array.from({length:7*Math.ceil((count+pad)/7)},(_,i)=>{
    const d=i+1-pad;
    return d<1||d>count?"":day22(new Date(year,month-1,d,12));
  });
}
export function parseLife22(raw:string):LifeData22{
  if(!raw)return {version:1,enabled:true,events:[]};
  check(typeof raw==="string"&&raw.length<=180000);
  const v:LifeData22=JSON.parse(raw);
  check(v?.version===1&&typeof v.enabled==="boolean"&&Array.isArray(v.events)&&v.events.length<=500);
  const ids=new Set<string>();
  const events=v.events.map(e=>{
    check(e&&typeof e.id==="string"&&/^[A-Za-z\d_-]{1,80}$/.test(e.id)&&!ids.has(e.id)&&validWhen22(e.when));
    check(typeof e.title==="string"&&e.title.trim()&&e.title.length<=100&&!e.title.includes("\0"));
    check(typeof e.note==="string"&&e.note.length<=800&&!e.note.includes("\0"));
    check([e.notify,e.done,e.seen].every(b=>typeof b==="boolean"));
    ids.add(e.id);
    return {id:e.id,when:e.when,title:e.title.trim(),note:e.note,notify:e.notify,done:e.done,seen:e.seen};
  }).sort((a,b)=>a.when.localeCompare(b.when));
  return {version:1,enabled:v.enabled,events};
}
export function cleanLife22(raw:string){return JSON.stringify(parseLife22(raw))}
export function due22(data:LifeData22,now:Date){
  if(!data.enabled)return [];
  return data.events.filter(e=>{
    if(e.done||!e.notify||e.seen)return false;
    const age=+now- +new Date(e.when);
    return age>=0&&age<60000;
  });
}
