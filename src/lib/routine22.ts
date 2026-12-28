export type Visit22={id:string;at:number;wide:boolean};
const day=86400000,repeat=15*60000,wideAt=1000;
const validId=(id:unknown):id is string=>typeof id==="string"&&/^[a-z0-9_-]{1,86}$/i.test(id)&&!Object.hasOwn(Object.prototype,id);
const validTime=(at:number)=>Number.isSafeInteger(at)&&at>=0&&at<8640000000000000;
const validWidth=(width:number)=>Number.isFinite(width)&&width>0;

// Only keep the latest visit in a burst, even when switching briefly to another space.
function normalize(raw:unknown,now:number,allowed?:Set<string>):Visit22[]{
  if(!Array.isArray(raw)||!validTime(now))return [];
  const ordered:Visit22[]=[];
  for(const v of raw){
    if(!v||typeof v!=="object"||!validId(v.id)||(allowed&&!allowed.has(v.id)))continue;
    if(!validTime(v.at)||v.at>now||now-v.at>30*day||typeof v.wide!=="boolean")continue;
    ordered.push({id:v.id,at:v.at,wide:v.wide});
  }
  ordered.sort((a,b)=>b.at-a.at);
  const recent=new Map<string,number>(),result:Visit22[]=[];
  for(const v of ordered){
    const next=recent.get(v.id);
    recent.set(v.id,v.at);
    if(next!==undefined&&next-v.at<repeat)continue;
    result.push(v);
    if(result.length===80)break;
  }
  return result;
}

export function history22(raw:unknown,ids:string[],now=Date.now()):Visit22[]{
  return normalize(raw,now,new Set(ids));
}
export function record22(old:Visit22[],id:string,width:number,now=Date.now()):Visit22[]{
  if(!validId(id)||!validWidth(width))return normalize(old,now);
  return normalize([{id,at:now,wide:width>=wideAt},...old],now);
}
function localMinute(at:number){
  const date=new Date(at);
  return date.getHours()*60+date.getMinutes();
}
export function suggest22(history:Visit22[],width:number,now=Date.now()):string{
  if(!validWidth(width)||!validTime(now))return "";
  const minute=localMinute(now),scores=new Map<string,{count:number;score:number}>();
  for(const v of normalize(history,now)){
    if(v.wide!==(width>=wideAt))continue;
    const delta=Math.abs(localMinute(v.at)-minute),distance=Math.min(delta,1440-delta);
    if(distance>120)continue;
    const entry=scores.get(v.id)??{count:0,score:0};
    entry.count++;
    // Ten-day half-life. Compare local clock times across midnight and DST shifts.
    entry.score+=(1-distance/240)*2**(-(now-v.at)/(10*day));
    scores.set(v.id,entry);
  }
  const [best,runnerUp]=[...scores.entries()].sort((a,b)=>b[1].score-a[1].score);
  if(!best||best[1].count<2||best[1].score<.8)return "";
  if(runnerUp&&best[1].score<runnerUp[1].score*1.2)return "";
  return best[0];
}
