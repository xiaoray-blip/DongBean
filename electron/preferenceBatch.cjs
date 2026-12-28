"use strict";

// Keep task boundaries and split feasibility in sync with tune.py. This is
// only a scheduler preflight. Python independently picks the held-out fold.
const taskTypes=new Set(["time","sequence","layout","quiet","visit","failed","rate","calendar"]);
function groupId(row,index){
  if(!row.preferenceKey)return index;
  const [type,...apps]=row.preferenceKey.split(":");
  // A service-level conclusion and every detail learned from the same
  // service share a fold. Include single-activity facts from that task.
  if((type==="detail"||type==="service")&&apps.length)return "task:"+apps[0];
  return taskTypes.has(type)&&apps.length?"task:"+apps.sort().join(":"):"preference:"+row.preferenceKey;
}

// A scheduled batch must respect the size shown in its approval. A manual
// preview (no threshold) can instead offer the largest feasible batch.
function pickBatch(free,threshold){
  const limit=threshold===undefined?Math.min(24,free.length):threshold;
  if(!Number.isInteger(limit)||limit<6||limit>24||free.length<limit)return [];
  if(free.every(row=>row.preferenceKey===undefined||row.preferenceKey===""))return free.slice(0,limit);

  // Group before truncation so a preference beyond row 24 cannot be split
  // from an earlier fact about the same task. Preserve original row objects.
  const groups=new Map(),seen=new Set();
  for(const [index,row] of free.entries()){
    const source=row.preferenceKey;
    if(source!==undefined&&source!==""){
      if(typeof source!=="string"||!/^[A-Za-z0-9_-]{1,40}(:[A-Za-z0-9_-]{1,40}){0,6}$/.test(source)||seen.has(source))return [];
      seen.add(source);
    }
    const id=groupId(row,index);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(index);
  }

  // Each group can train, be held out, or wait. Keep one witness per
  // (selected, held) pair. Descending sizes prevent reusing a group.
  const maxHeld=Math.floor(limit/2);
  const choices=Array.from({length:limit+1},()=>Array(maxHeld+1));
  choices[0][0]=[];
  for(const indices of groups.values()){
    const n=indices.length;
    for(let size=limit-n;size>=0;size--){
      for(let held=0;held<=Math.min(size,maxHeld);held++){
        const previous=choices[size][held];
        if(!previous)continue;
        const next=choices[size+n];
        next[held]??=previous.concat(indices);
        if(held+n<=maxHeld)next[held+n]??=previous.concat(indices);
      }
    }
  }
  for(let size=limit;size>=(threshold??6);size--){
    for(let held=Math.ceil(size/4);held<=Math.min(size-4,Math.floor(size/2));held++){
      const chosen=choices[size][held];
      if(chosen)return chosen.slice().sort((a,b)=>a-b).map(i=>free[i]);
    }
  }
  return [];
}

module.exports={pickBatch,groupId};
