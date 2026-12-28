"use strict";
// Use only the host's already-authorized examples. Assign whole tasks before
// training, without looking at answers for utility or at any model scores.
const {groupId,pickBatch}=require("./preferenceBatch.cjs");
const {quality}=require("./feedbackCenter.cjs");
const {validateSuite,key}=require("./progressV8.cjs");
const reserved=row=>row.role==="autoAnchor"||row.role==="autoBlind"||
  row.autoFold==="anchors"||row.autoFold==="blind";
const originalOrder=(a,b)=>a.autoOrder-b.autoOrder;

// Also protect the older manual and direct training entry points. Neither
// column of a reserved pair may be sent back as a question or a label.
function exclusions(all){
  const values=new Set(),tasks=new Set();
  for(const row of all)if(reserved(row)){
    values.add(key(row.question));values.add(key(row.answer));
    if(row.preferenceKey)tasks.add(groupId(row,row));
  }
  return row=>reserved(row)||!!row.preferenceKey&&tasks.has(groupId(row,row))||
    values.size>0&&(values.has(key(row.question))||values.has(key(row.answer)));
}

function groupsFor(all,free){
  const available=new Set(free),groups=new Map(),blocked=new Set(),values=new Map();
  for(const row of all){
    const group=groupId(row,row);
    // Tool tutorials are synthetic and have a separate, manual review path.
    // Ratings, raw history and unconfirmed model answers are never inputs.
    if(!available.has(row)||row.generated||row.manualOnly||row.used||row.role!=="learn"||
        !quality(row.question,row.answer))blocked.add(group);
    if(!groups.has(group))groups.set(group,[]);
    if(groups.get(group).some(r=>r.autoFold!==row.autoFold))blocked.add(group);
    groups.get(group).push(row);
    for(const value of [key(row.question),key(row.answer)]){
      if(values.has(value)){blocked.add(group);blocked.add(values.get(value))}
      else values.set(value,group);
    }
  }
  return [...groups].filter(([id])=>!blocked.has(id)).map(([,rows])=>rows);
}

// The normal path consists of independent reviewed corrections. For task
// groups, retain one witness per attainable size, inner holdout size and
// outer coverage. Never cut a task just to reach the batch limit.
function allocate(groups,cap){
  const count=groups.reduce((n,g)=>n+g.length,0);
  if(count<10)return;
  const pinned=groups.filter(g=>g[0].autoFold);
  if(pinned.length){
    // Resume the exact assignment after a foreground interruption, even if
    // more examples arrived during the wait. Never move a pinned example to
    // a different fold when an old record becomes ineligible.
    const prior={free:[],anchors:[],blind:[]};
    for(const group of pinned)prior[group[0].autoFold].push(...group);
    for(const fold of Object.values(prior))fold.sort(originalOrder);
    const n=prior.free.length;
    if(n>=6&&n<=cap&&prior.anchors.length>=2&&prior.anchors.length<=24&&
        prior.blind.length>=2&&prior.blind.length<=32&&pickBatch(prior.free,n).length===n)return prior;
  }else if(groups.every(g=>g.length===1)){
    const rows=groups.flat(),n=Math.min(cap,count-4);
    return {free:rows.slice(0,n),anchors:rows.slice(n,n+2),blind:rows.slice(n+2,n+4)};
  }
  const states=new Map([[0,{n:0,h:0,a:0,b:0}]]);
  for(const group of groups){
    const k=group.length;
    for(const previous of Array.from(states.values())){
      const {n,h,a,b}=previous;
      function append(role,n,h,a,b){
        if(group[0].autoFold&&group[0].autoFold!==role)return;
        if(n>cap||h>cap/2||a>24||b>32)return;
        const id=((n*13+h)*3+Math.min(a,2))*3+Math.min(b,2);
        const prior=states.get(id);
        if(!prior||a+b<prior.a+prior.b)states.set(id,{n,h,a,b,previous,role,group});
      }
      append("free",n+k,h,a,b);
      append("free",n+k,h+k,a,b);
      if(a<2)append("anchors",n,h,a+k,b);
      if(b<2)append("blind",n,h,a,b+k);
    }
    const full=states.get(((cap*13+Math.ceil(cap/4))*3+2)*3+2);
    if(full?.a===2&&full.b===2)break;
  }
  let best;
  for(const s of states.values()){
    if(s.n<6||s.a<2||s.b<2||s.h<Math.ceil(s.n/4)||s.h>Math.min(s.n/2,s.n-4))continue;
    if(!best||s.n>best.n||s.n===best.n&&s.a+s.b<best.a+best.b)best=s;
  }
  if(!best)return;
  const slots=new Map();
  for(let s=best;s.previous;s=s.previous)slots.set(s.group,s.role);
  const split={free:[],anchors:[],blind:[]};
  for(const group of groups)if(slots.has(group))split[slots.get(group)].push(...group);
  return split;
}

function plan(all,free,cap){
  if(!Number.isInteger(cap)||cap<6||cap>24)return;
  const groups=groupsFor(all,free);
  const eligible=groups.reduce((n,g)=>n+g.length,0);
  const split=allocate(groups,cap);
  const status={eligible,ready:!!split,training:split?.free.length??0,anchors:split?.anchors.length??0,
    blind:split?.blind.length??0,limit:cap};
  return {split,status};
}

// Pin roles before starting the worker. A crash, interruption, or a change
// of plan must never turn an observed test into a future training label.
function reserve(split){
  // Preference rankings change as evidence accumulates. A ranking change
  // cannot alter the order used by the blind score and rollback vectors.
  for(const role of ["free","anchors","blind"]){
    for(const [index,row] of split[role].entries()){
      row.autoFold=role;
      row.autoOrder=index;
    }
  }
}
// Reserve in the existing vault, never duplicate a question/answer in a
// policy, job, trace or report. A revoked row cannot be replaced after a run.
function seal(split,id){
  for(const item of split.anchors){item.role="autoAnchor";item.used=id}
  for(const item of split.blind){item.role="autoBlind";item.used=id}
  return {anchors:split.anchors.length,blind:split.blind.length};
}
function review(data,round,usable){
  if(!round?.partition||!round.id)throw Error("此版本的自动分组记录已失效。");
  const retained=data.examples.filter(row=>row.used===round.id);
  const blind=retained.filter(row=>row.role==="autoBlind").sort(originalOrder);
  const anchors=retained.filter(row=>row.role==="autoAnchor");
  if(blind.length!==round.partition.blind||anchors.length!==round.partition.anchors||
     anchors.length<2||blind.length<2||retained.length!==round.samples+anchors.length+blind.length||
     blind.some((r,i)=>r.autoOrder!==i||r.autoFold!=="blind")||
     !retained.every(r=>!r.manualOnly&&usable(r)&&quality(r.question,r.answer)))
    throw Error("本轮分组或授权已变化，停止复验。");
  const withheld=new Set(blind);
  const others=data.examples.filter(row=>!withheld.has(row));
  const outside=exclusions(blind);
  if(others.some(({question,answer,preferenceKey})=>outside({question,answer,preferenceKey})))
    throw Error("盲测题与其他任务重合，停止复验。");
  return {cases:validateSuite(blind.map(({question,answer})=>({question,answer})),others),others};
}
module.exports={plan,reserve,seal,review,reserved,exclusions};
