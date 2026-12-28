"use strict";

// The trusted desktop reports bounded facts, never an input, file or output.
// An open ticket exists only while the coordinator is alive. It cannot be
// replayed after restart or cancellation, and no session ID enters the vault.
const services={
  compare:["study","对照两张表","标出需要核对的条目，提供全部和仅看差异两种视图"],
  study:["learning","阅读学习","可以并排展示资料与随手笔记，按需提供练习"],
  media:["planning","处理影音","先给一处播放与选段的空间，保留原始素材"],
  create:["tools","创作小工具","先给可以操作的预览，再按需导出成果"],
  focus:["personalization","进入专注状态","减少打扰，保留手动退出入口"]
};
// Fixed categories only. A display name, custom recipe, parameter, filename
// or document fragment is never part of a method or its training target.
const methods={
  compare:{changes:"先列出差异项，仍可切回全部条目",all:"先展示全部条目，标出有差异的部分"},
  study:{recall:"先提供填空练习，也可改为摘录",excerpt:"先提供原文摘录和笔记区，也可改做练习"},
  create:{list:"先提供清单工具，让我确认整理步骤",stats:"先提供数据概览，展示统计结果",
    csv:"先提供表格清理，预览整理结果",budget:"先提供收支整理，预览计算结果",unit:"先提供单位换算，让我选定单位"}
};
const roles={student:"study",creator:"create",professional:"compare",explorer:"media",
  office_worker:"compare",freelancer:"create",retired:"media",custom:""};
const intents={relax:"media",learn:"study",work:"compare",create:"create",discover:"create",news:"study"};
const times=["morning","noon","evening","weekend","anytime"];
const events=["open","success","reuse","undo","export","failed","keep","forget"];
const names=Object.keys(services);
const has=(obj,key)=>typeof key==="string"&&Object.hasOwn(obj,key);
function check(value){if(!value)throw Error("请只使用本机提供的活动与偏好选项。")}
function only(req,fields){
  check(!Array.isArray(req)&&Object.keys(req).every(k=>["op","action","private",...fields].includes(k))&&
    (req.op===undefined||req.op==="feedbackCenter")&&(req.private===undefined||req.private===false));
}
function dayOf(time){
  const d=new Date(time);
  return Math.floor((time-d.getTimezoneOffset()*60000)/86400000);
}
function cleanTaste(input){
  const out={};
  if(has(roles,input?.role))out.role=input.role;
  if(has(intents,input?.intent))out.intent=input.intent;
  if(times.includes(input?.time))out.time=input.time;
  return out;
}
const manualControl=req=>req.agent===true&&req.session===undefined&&
  ["forget","resetHints","resetMethod"].includes(req.event);
function validate(req){
  if(req.action==="suggestions"){only(req,[]);return}
  if(req.action==="taste"){
    if(req.clear===true){only(req,["clear"]);return}
    only(req,["role","intent","time"]);
    const fields=cleanTaste(req);
    check(Object.keys(fields).length>0&&["role","intent","time"].every(k=>!Object.hasOwn(req,k)||has(fields,k)));
    return;
  }
  only(req,["session","service","event","method",...(req.agent===true?["agent","recipeV1","detail","snapshot"]:[])]);
  if(Object.hasOwn(req,"snapshot"))check(req.agent===true&&req.event==="export"&&
    ["study","compare"].includes(req.service)&&req.snapshot&&typeof req.snapshot==="object"&&
    !Array.isArray(req.snapshot));
  if(Object.hasOwn(req,"detail"))check(req.agent===true&&req.event==="open");
  if(Object.hasOwn(req,"recipeV1"))check(["keep","unkeep","export"].includes(req.event)&&req.service==="create"&&
    Number.isInteger(req.recipeV1)&&req.recipeV1>0&&req.recipeV1<32);
  const solved=req.agent===true&&req.event==="solved"&&req.service==="study"&&req.method==="recall";
  const reset=req.agent===true&&(req.event==="resetHints"&&req.service==="study"||
    req.event==="resetMethod"&&has(methods,req.service)||req.event==="unkeep"&&!!req.recipeV1);
  if(req.agent===true){
    if(req.event==="keep")check(!!req.recipeV1);
    if(req.event==="reuse")check(req.service==="create");
    if(req.service==="create"&&req.method!==undefined)check(req.method==="list");
  }
  check(req.action==="experience"&&has(services,req.service)&&(events.includes(req.event)||solved||reset)&&
    (req.method===undefined||["success","reuse","export","solved"].includes(req.event)&&
      has(methods,req.service)&&has(methods[req.service],req.method))&&
    (manualControl(req)||typeof req.session==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(req.session)));
}
const rowFor=(signals,name)=>signals.rows?.find(r=>r.key==="service:"+name);
const fresh=(row,day)=>Number.isSafeInteger(row?.last)&&row.last<=day&&day-row.last<=45;
// The user's choices have no expiry. Only aggregate, inferred evidence ages.
function baseline(service,row){
  return {key:"service:"+service,positive:0,negative:0,strong:0,kept:row?.kept===true,
    ...(service==="create"&&row?.recipeV1?{recipeV1:row.recipeV1}:{})};
}
function voteMethod(row,value,day,field="methodEvidence"){
  if(!value)return false;
  const prior=row[field];
  if(prior?.last===day){
    if(!prior.value||prior.value===value)return false;
    // Mixed outcomes on a single day are ambiguous. No more votes today.
    row[field]={last:day,days:0};
  }else{
    const agree=fresh(prior,day)&&prior.value===value;
    row[field]={value,last:day,days:agree?Math.min(prior.days+1,365):1};
  }
  return true;
}
function preferredMethod(service,row,day){
  const evidence=row?.methodEvidence;
  if(!row?.negative&&fresh(evidence,day)&&Number.isSafeInteger(evidence.days)&&
    evidence.days>=2&&evidence.days<=row.strong&&has(methods,service)&&has(methods[service],evidence.value))return evidence.value;
}
function confidence(row){
  if(!row||!row.positive||row.negative)return 0;
  return row.positive>=3&&(row.strong>=2||row.kept) ? .86 : row.positive>=2 ? .72 : .36;
}
function describe(row){
  const service=row.key.slice("service:".length);
  if(!has(services,service)||!Number.isSafeInteger(row.positive)||row.positive<1||
    !Number.isSafeInteger(row.strong)||row.strong<0||row.strong>row.positive||row.negative)return;
  const [engine,task,base]=services[service];
  const method=preferredMethod(service,row,row.last);
  return {key:row.key,count:row.positive,confidence:confidence(row),engine,
    question:"下次"+task+"时，怎样帮我？",
    answer:(method?methods[service][method]:base)+"，由我决定是否继续。"};
}
function suggested(f,enabled,time,preferences){
  if(!enabled)return {enabled:false,order:[],items:[],taste:{}};
  const day=dayOf(time),date=new Date(time),taste=cleanTaste(f.taste);
  const fits=taste.time==="weekend"?[0,6].includes(date.getDay()):
    taste.time==="morning"?date.getHours()>=5&&date.getHours()<12:
    taste.time==="noon"?date.getHours()>=12&&date.getHours()<15:
    taste.time==="evening"?date.getHours()>=18:false;
  const scores=new Map(names.map(n=>[n,0]));
  function add(name,weight){if(scores.has(name))scores.set(name,scores.get(name)+weight)}
  add(roles[taste.role],.2);
  add(intents[taste.intent],fits ? .65 : .55);
  // A settled need may surface a relevant service even before the first
  // service outcome. Never expose the underlying task list on this channel.
  const linked=new Set();
  for(const p of preferences){
    const [kind,...parts]=p.key.split(":");
    if(kind==="sequence"||kind==="visit"){
      for(const part of parts)linked.add(({study:"study",media:"media",physics:"compare",studio:"create",code:"create"})[part]);
    }
    if(kind==="cycle")linked.add(({compare:"compare",learn:"study",rest:"focus"})[parts[0]]);
  }
  for(const name of linked)add(name,.28);
  const items=[];
  let resume;
  for(const service of names){
    const row=rowFor(f.signals,service);
    const kept=row?.kept===true;
    const current=fresh(row,day);
    if(!kept&&!current&&!row?.recipeV1)continue;
    const positive=current?row.positive:0,negative=current?row.negative:0;
    if(kept&&!negative)resume=service;
    const certainty=current?confidence(row):0;
    // A single outcome is weak. No click, impression or elapsed time scores.
    const support=current&&positive>=2 ? certainty*1.6/(1+(day-row.last)/21) : 0;
    add(service,negative?-3:(kept?10:0)+support);
    const method=preferredMethod(service,row,day);
    const stable=ev=>!negative&&fresh(ev,day)&&Number.isInteger(ev.days)&&ev.days>=2&&ev.days<=positive;
    const mastered=service==="study"&&stable(row.recallDays);
    const mask=service==="create"&&(row.recipeV1||(stable(row.recipeDays)&&row.recipeDays.value));
    items.push({service,positive,negative,confidence:certainty,kept,...(method?{method}:{}),
      ...(mastered?{mastered:true}:{}),
      ...(Number.isInteger(mask)&&mask>0&&mask<32?{recipeV1:mask,ruleSource:row.recipeV1?"kept":"learned"}:{})});
  }
  const order=names.slice().sort((a,b)=>scores.get(b)-scores.get(a));
  const preferredService=scores.get(order[0])>0?order[0]:undefined;
  return {enabled:true,order,items,taste,...(resume?{resume}:{}),...(preferredService?{preferredService}:{})};
}

// Copy-on-write journal. Existing rows, including nested evidence, remain
// untouched until the host commits the new array to the encrypted profile.
function replaceRow(state, previous, row, pin, limit) {
  const rows = (state.rows || []).filter(row => row !== previous);
  if (pin) {
    for (const [index, saved] of rows.entries()) {
      if (saved.kept && saved.key.startsWith("service:")) rows[index] = { ...saved, kept: false };
    }
  }
  if (row && (row.kept || row.recipeV1 || row.positive || row.negative)) {
    if (rows.length >= limit) rows.splice(rows.findIndex(item => !item.kept && !item.recipeV1), 1);
    rows.push(row);
  }
  state.rows = rows;
}

function resetField(state, row, active, event) {
  const field = event === "resetHints" ? "recallDays" : "methodEvidence";
  // A later undo must not bring back a consciously reset preference.
  if (active?.before) delete active.before[field];
  if (active?.initial) delete active.initial[field];
  if (event === "resetMethod" && active) delete active.method;
  if (!row?.[field]) return false;
  const next = { ...row };
  delete next[field];
  state.rows = state.rows.map(saved => saved === row ? next : saved);
  return true;
}

function removeRecipe(next, active, mask) {
  if ((next.recipeV1 ?? next.recipeDays?.value) !== mask) return;
  delete next.recipeV1;
  if (next.recipeDays?.value === mask) delete next.recipeDays;
  if (active.before?.recipeDays?.value === mask) delete active.before.recipeDays;
  if (active.initial?.recipeV1 === mask) delete active.initial.recipeV1;
  if (active.initial?.recipeDays?.value === mask) delete active.initial.recipeDays;
  return next;
}

function undoRun(row, active) {
  if (!active.before || !row) return;
  // Undo observations from this run only. Preserve later explicit settings,
  // including a starting point the user moved to another service.
  const previous = { ...active.before, kept: row.kept };
  if (row.recipeV1) previous.recipeV1 = row.recipeV1;
  else delete previous.recipeV1;
  return previous;
}

function addEvidence(next, active, req, day) {
  const { event, service, method, recipeV1 } = req;
  if (next.negative && next.last === day) return;
  if (active.successDay !== undefined && active.successDay !== day) return;
  // An agent receipt represents a verified result. Legacy desks must first
  // report a success before their completed save can be counted.
  if (event === "export" && active.successDay !== day && !req.agent) return;
  if (event === "reuse" && service !== "create" && !next.positive) return;

  active.successDay = day;
  if (event !== "export" || method !== undefined) active.method = method;
  const strong = event === "export" || event === "reuse";
  const newDay = next.last !== day;
  const newStrong = strong && next.strongDay !== day;
  const before = (req.agent || service === "focus") && !active.before ? { ...next } : undefined;

  // A same-day outcome may invalidate a method or establish first-answer
  // evidence. Check these independently before deduplicating daily totals.
  const voted = strong && voteMethod(next, active.method, day);
  const practiced = event === "solved" && voteMethod(next, true, day, "recallDays");
  const exported = event === "export" && recipeV1 && voteMethod(next, recipeV1, day, "recipeDays");
  if (!newDay && !newStrong && !voted && !practiced && !exported) return;
  if (before) active.before = before;
  if (newDay) next.positive = Math.min(365, next.positive + 1);
  if (newStrong) {
    next.strong = Math.min(365, next.strong + 1);
    next.strongDay = day;
  }
  next.negative = 0;
  next.last = day;
  return next;
}

function transition(row, active, req, day) {
  const { service, event, recipeV1 } = req;
  if (row && row.last > day && event !== "undo" && event !== "failed") return;
  const next = fresh(row, day) ? { ...row } : baseline(service, row);

  switch (event) {
    case "keep":
      // A saved sequence belongs to the list tool. Only the home screen
      // can change the pinned service, independently of that sequence.
      if (recipeV1) {
        if (next.recipeV1 === recipeV1) return;
        next.recipeV1 = recipeV1;
        return next;
      }
      if (next.kept && !next.negative) return;
      next.negative = 0;
      next.kept = true;
      return next;
    case "unkeep":
      return removeRecipe(next, active, recipeV1);
    case "undo":
    case "failed":
      if (event === "undo" && (req.agent || service === "focus")) return undoRun(row, active);
      // Legacy desks use undo to reject a preference. Neither that rejection
      // nor a failure deletes separately retained, explicit list steps.
      if (next.negative && next.last === day) return;
      return { ...baseline(service, row), negative: Math.min(365, next.negative + 1), kept: false, last: day };
    case "success":
    case "solved":
    case "reuse":
    case "export":
      return addEvidence(next, active, req, day);
  }
}

function create() {
  const sessions = new Map();

  function update(f, req, time, limit) {
    if (req.action === "taste") {
      if (req.clear) delete f.taste;
      else f.taste = { ...cleanTaste(f.taste), ...cleanTaste(req) };
      return true;
    }
    const { service, event, session } = req;
    const state = f.signals;
    const row = rowFor(state, service);
    const active = sessions.get(service);
    const matches = active?.session === session && active?.agent === (req.agent === true);
    // An explicit settings action has no agent receipt. An action sent
    // with a receipt must match the latest run, even for forget/reset.
    if (req.agent && event !== "open" && !matches && !manualControl(req)) return false;
    switch (event) {
      case "open":
        if (!matches) sessions.set(service, {session,agent:req.agent===true,
          ...(req.detail?{initial:{methodEvidence:row?.methodEvidence,recipeDays:row?.recipeDays,recipeV1:row?.recipeV1}}:{})});
        return false;
      case "forget":
        sessions.delete(service);
        if (!row) return false;
        replaceRow(state, row, undefined, false, limit);
        return true;
      case "resetHints":
      case "resetMethod":
        return resetField(state, row, active, event);
    }

    // A legacy desk can pin a service but cannot claim an agent receipt.
    if (!matches && event !== "keep") return false;
    // A failed run is not a rejection of a saved layout, service or recipe.
    // A separately consented journal attributes it to this run's changes.
    if(req.agent&&req.event==="failed"&&f.detailMemory===true&&f.details?.purpose===1){
      sessions.delete(service);
      return false;
    }
    const next = transition(row, active, req, dayOf(time));
    if (event === "undo" || event === "failed") sessions.delete(service);
    if (!next) return false;
    replaceRow(state, row, next, event === "keep" && !req.recipeV1, limit);
    return true;
  }
  // A field undo restores its pre-run counterpart in the older service
  // journal too. Service totals, pinning and every other dimension survive.
  function restoreFields(f,req,prior,limit){
    const active=sessions.get(req.service);
    if(!active?.initial||active.session!==req.session||!active.agent)return;
    const row=rowFor(f.signals,req.service);
    if(!row)return;
    const restored=name=>{
      const key="detail:"+req.service+":"+name;
      const before=prior?.rows?.[key],after=f.details?.rows?.[key];
      return after!==before&&!!after?.undos&&(after.restored||after.blocked);
    };
    const fields=req.service==="compare"&&restored("view")?["methodEvidence"]:
      req.service==="create"&&req.event==="undo"&& !req.values?["recipeV1","recipeDays"]:[];
    if(!fields.length)return;
    const next={...row};
    for(const field of fields){
      if(active.initial[field]===undefined)delete next[field];
      else next[field]=active.initial[field];
    }
    if(fields.includes("methodEvidence"))delete active.method;
    replaceRow(f.signals,row,next,false,limit);
  }
  return {update,restoreFields,reset:()=>sessions.clear(),forget:name=>sessions.delete(name)};

}
module.exports = { create, validate, describe, suggested, fresh, dayOf };
