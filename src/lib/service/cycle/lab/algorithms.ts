import type {Round} from "./development";

// Both paths use the existing stable Set algorithm. The candidate can
// reuse one verified list within a single call, never across user requests.
export function distinct(rows:readonly string[],mode:Round){
  if(mode===0)return {result:[...new Set(rows)],cost:rows.length};
  const seen=new Set<string>();
  for(const row of rows)seen.add(row);
  return {result:[...seen],cost:rows.length};
}

// Only pure, independent predicates. Authorization, deadlines and material
// bounds always precede this function, in both orders.
export type Probe=1|2|4;
export function inspect(mode:Round|undefined,check:(predicate:Probe)=>boolean,reuse=true){
  // A sorted list can fail the output check before a second scan. Without
  // RE5, keep that short circuit and move only the cheap spacing check.
  const order:readonly Probe[]=mode===undefined?[4,2,1]:mode===1?(reuse?[1,2,4]:[1,4,2]):[2,1,4];
  let checks=0;
  for(const mask of order){
    // The output predicate includes a separate tool invocation. The
    // comparison below uses observed calls and row counts, not weights.
    checks+=mask===4?2:1;
    if(!check(mask))return {ok:false,checks};
  }
  return {ok:true,checks};
}

// Used by the experiment, the separate holdout and the foreground. Access,
// eligibility and material bounds are settled by the caller before entry.
// Both pure predicates use the very same input lines and normalization.
// A candidate may share that result only inside this synchronous invocation.
export function inspectList(text:string,lines:string[],mode:Round|undefined,reuse:boolean,
  unique:(rows:string[])=>string[],execute:()=>string,expired:()=>boolean){
  let cached:string[]|undefined,output="",visits=0,calls=0;
  const checked=inspect(mode,mask=>{
    if(expired())return false;
    if(mask===1)return lines.some(line=>line.trim()!==line)&&/[ 　]{2}/.test(text);
    if(!cached){
      const clean=lines.map(x=>x.trim().split(/[ 　]+/).join(" "));
      if(expired())return false;
      cached=unique(clean);
      visits+=lines.length;
    }
    const rows=cached;
    if(!reuse)cached=undefined;
    if(mask===2)return rows.length>=2&&rows.length<lines.length;
    if(expired())return false;
    output=execute();
    calls++;
    return output!==rows.join("\n")&&output.length<text.length;
  },reuse);
  return {visits,calls,output:checked.ok&&!expired()?output:undefined};
}
