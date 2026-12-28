"use strict";

// Only validated field names and categorical values cross this boundary.
// A task's execution mode is not evidence that the model chose its layout.
const {dayOf}=require("./serviceExperience.cjs");
const rules=["trim","compact","unique","sort","number"];
const domains={
  study:{width:["standard","narrow","wide"],hints:["shown","hidden"]},
  compare:{order:["original","difference","name"],view:["all","changes"]},
  create:Object.fromEntries(rules.map(key=>[key,["off","on"]])),
  workflow:{interrupt:["requested","tooOften"],layout:["requested","unsuitable"],sequence:["requested","helpful","incomplete"]}
};
const activity=["none","brief","engaged","sustained"];
const origins=["default","preference","user","candidate"];
const sources=["tool","hybrid","model","manual"];
const counters=["changes","keeps","undos","failures","completed","days","reuseDays"];
const zero=()=>Object.fromEntries(counters.map(name=>[name,0]));
const increment=n=>Math.min(n+1,365);
const permitted=f=>f?.detailMemory===true&&f.details?.purpose===1;
const keyOf=(kind,field)=>"detail:"+kind+":"+field;
const fields=(kind)=>Object.keys(domains[kind]);
const dimensions=kind=>kind==="workflow"?fields(kind):[...fields(kind),"result"];
const has=(obj,key)=>typeof key==="string"&&Object.hasOwn(obj,key);
const valid=(kind,field,value)=>has(domains,kind)&&has(domains[kind],field)&&domains[kind][field].includes(value);
const check=ok=>{if(!ok)throw Error("仅可调整当前任务中已核验的选项。")};
const recent=(row,day)=>row&&Number.isSafeInteger(row.last)&&row.last<=day&&day-row.last<=45;
const bucket=ms=>ms>=60000?"sustained":ms>=15000?"engaged":ms>0?"brief":"none";
function validateFields(kind,values){
  check(values&&typeof values==="object"&&!Array.isArray(values)&&Object.keys(values).length&&
    Object.entries(values).every(([field,value])=>valid(kind,field,value)));
  return {...values};
}
function inference(row){
  if(row.pin)return {level:"explicit",value:row.pin};
  if(row.failures||row.blocked)return {level:"none"};
  if(row.changes&&row.days>=3&&row.reuseDays>=2)return {level:"stable",value:row.value};
  return {level:row.days>=2?"likely":row.changes||row.keeps?"weak":"none"};
}

// Interpret only this version's bounded schema even after a vault restore.
function summary(f,time){
  if(!permitted(f))return [];
  const result=[],day=dayOf(time);
  for(const kind of Object.keys(domains))for(const dimension of dimensions(kind)){
    const key=keyOf(kind,dimension),row=f.details.rows?.[key];
    if(!row||(dimension==="result"?row.from!=="pending"||row.value!=="failed":
      !valid(kind,dimension,row.from)||!valid(kind,dimension,row.value))||
      !origins.includes(row.origin)||!sources.includes(row.source)||!activity.includes(row.active)||
      !counters.every(k=>Number.isSafeInteger(row[k])&&row[k]>=0&&row[k]<=365)||
      (row.pin!==undefined&&!valid(kind,dimension,row.pin)))continue;
    if(!recent(row,day)&&!row.pin)continue;
    const observed={active:row.active};
    // This undo discarded a newer edit, not the older choice it restored.
    if(row.restored===true&&!row.blocked&&row.undos>0)observed.restored=true;
    for(const field of counters)observed[field]=row[field];
    // A manual setting survives expiry, behavioral evidence does not.
    if(!recent(row,day))Object.assign(observed,zero(),{keeps:1,active:"none"});
    let recommendation=inference(row);
    // A separate, explicitly kept list can predate fine-grained consent.
    // A later statistical preference must not compete in prompts or training.
    if(kind==="create"&&recommendation.level==="stable"&&rules.includes(dimension)){
      const mask=f.signals?.rows?.find(item=>item.key==="service:create")?.recipeV1;
      if(mask&&(mask&(1<<rules.indexOf(dimension))?"on":"off")!==row.value)recommendation={level:"none"};
    }
    result.push({key,kind,dimension,from:row.from,value:row.value,source:row.source,
      origin:row.origin,observed,inference:recommendation});
  }
  return result;
}

function applyDefaults(result,details){
  for(const row of details){
    if(row.kind==="workflow"||!row.inference.value)continue;
    let item=result.items.find(x=>x.service===row.kind);
    if(!item){
      item={service:row.kind,positive:0,negative:0,confidence:0,kept:false};
      result.items.push(item);
    }
    if(row.kind==="create"&&item.ruleSource==="kept"&&row.inference.level!=="explicit")continue;
    const defaults=item.defaults??={};
    if(row.kind!=="create"){
      defaults[row.dimension]=row.inference.value;
      if(row.kind==="compare"&&row.dimension==="view"&&item.method!==row.inference.value)delete item.method;
      continue;
    }
    const base=rules.filter((key,index)=>item.recipeV1?!!(item.recipeV1&(1<<index)):["trim","unique"].includes(key));
    const selected=new Set(defaults.rules??base);
    if(row.inference.value==="on")selected.add(row.dimension);
    else selected.delete(row.dimension);
    defaults.rules=rules.filter(key=>selected.has(key));
  }
  for(const item of result.items)if(item.defaults?.rules?.length===0)delete item.defaults;
}

// A field may also have contributed to the older service projection. Strip
// only the matching bit or method, keeping task totals, pins and other fields.
function forgetProjection(f,key){
  const detail=f.details?.rows?.[key];
  if(!detail||!Array.isArray(f.signals?.rows))return;
  const [,kind,field]=key.split(":");
  if(kind==="workflow"){
    const reason={interrupt:"interrupt",layout:"layout",sequence:"missing"}[field];
    const linked=new Set(Array.isArray(detail.corrections)?detail.corrections:[]);
    f.signals.rows=f.signals.rows.filter(row=>!(linked.has(row.key)&&row.key.startsWith("failed:")&&row.value===reason));
    return;
  }
  const service=f.signals.rows.find(row=>row.key==="service:"+kind);
  if(!service)return;
  const matches=value=>value===detail.value||value===detail.pin;
  const updated={...service};
  if(kind==="compare"&&field==="view"&&service.methodEvidence&&matches(service.methodEvidence.value))
    delete updated.methodEvidence;
  if(kind==="create"&&rules.includes(field)){
    const bit=1<<rules.indexOf(field);
    // Revert the forgotten choice to the ordinary clean-list default.
    const reset=mask=>!matches(mask&bit?"on":"off")?mask:
      (field==="trim"||field==="unique"?mask|bit:mask&~bit);
    if(service.recipeV1&&detail.pin){
      updated.recipeV1=reset(service.recipeV1);
      if(!updated.recipeV1)delete updated.recipeV1;
    }
    if(service.recipeDays?.value){
      const value=reset(service.recipeDays.value);
      if(value)updated.recipeDays={...service.recipeDays,value};
      else delete updated.recipeDays;
    }
  }
  f.signals.rows=f.signals.rows.map(row=>row===service?updated:row);
}
function forgetService(f,kind){
  if(!has(domains,kind))return false;
  let changed=false;
  for(const field of dimensions(kind))changed=forget(f,keyOf(kind,field))||changed;
  return changed;
}
function forget(f,key){
  if(!has(f.details?.rows??{},key))return false;
  const rows={...f.details.rows};delete rows[key];
  f.details={purpose:1,rows};
  return true;
}

// A versioned table has at most one row per task dimension. Exact timings,
// per-task undo stacks and opaque receipts are never serialized.
function workflow(f,req,time,chain){
  if(!permitted(f)||req.op!=="needFeedback"||!chain?.length)return false;
  const dimension=req.outcome==="helped"?"sequence":req.outcome==="failed"?
    ({layout:"layout",interrupt:"interrupt",missing:"sequence"})[req.reason]:undefined;
  if(!dimension||!has(domains.workflow,dimension))return false;
  const value=dimension==="sequence"?(req.outcome==="helped"?"helpful":"incomplete"):
    dimension==="layout"?"unsuitable":"tooOften";
  // A confirmed trial contains only a verdict, not the layout selected by
  // a model or a set of matching preview steps. Never infer those from its ID.
  const key=keyOf("workflow",dimension),prior=f.details.rows[key],day=dayOf(time);
  const row=prior?.value===value&&recent(prior,day)?{...prior}:{...zero(),from:"requested",
    value,origin:"user",source:"manual",active:"none"};
  row.last=day;
  if(req.outcome==="helped")row.completed=increment(row.completed);
  else{
    row.failures=increment(row.failures);
    // Only validated activity categories. No trial identifier or free text.
    const correction="failed:"+chain.join(":");
    row.corrections=[...new Set([...(row.corrections??[]),correction])].slice(-256);
  }
  f.details={purpose:1,rows:{...f.details.rows,[key]:row}};
  return true;
}

function create(){
  const runs=new Map();
  function open(f,req,time){
    runs.delete(req.service);
    if(!req.agent||!req.detail||!permitted(f))return false;
    const kind=req.service,{source,baseline,values,origins:origin}=req.detail;
    check(has(domains,kind)&&kind!=="workflow"&&sources.includes(source));
    const start=validateFields(kind,baseline),current=validateFields(kind,values);
    check(origin&&fields(kind).every(field=>has(start,field)&&has(current,field)&&origins.includes(origin[field])));
    const run={id:req.session,kind,source,origin,opened:time,elapsed:0,lastPulse:0,
      values:{...start},initial:start,stacks:{},before:{},completed:new Set()};
    runs.set(kind,run);
    const rows={...f.details.rows};
    for(const field of fields(kind)){
      run.stacks[field]=[];
      run.before[field]=rows[keyOf(kind,field)];
    }
    const changed=edit(rows,run,current,dayOf(time));
    if(changed)f.details={purpose:1,rows};
    return changed;
  }

  function rowFor(rows,run,field,value,day){
    const key=keyOf(run.kind,field),previous=rows[key];
    if(previous?.value===value&&!previous.blocked&&recent(previous,day)&&!previous.failures)
      return {...previous,last:day,source:run.source};
    const row={from:run.values[field],value,source:run.source,origin:run.origin[field],
      ...zero(),last:day,active:"none"};
    if(previous?.pin)row.pin=previous.pin;
    return row;
  }
  function checkpoint(rows,run,field,editing=false){
    const stack=run.stacks[field];
    // Keep/export add evidence to the same visible state. They must not
    // create invisible steps between B and A in an A → B → undo sequence.
    if(!editing&&stack.length)return;
    stack.push({value:run.values[field],row:rows[keyOf(run.kind,field)]});
    if(stack.length>12)stack.shift();
  }
  function rollback(rows,run,field,all=false){
    const key=keyOf(run.kind,field),stack=run.stacks[field];
    if(!stack.length)return false;
    const prior=all?{row:run.before[field],value:run.initial[field]}:stack.at(-1);
    if(all)stack.length=0;else stack.pop();
    if(prior.row)rows[key]={...prior.row,restored:true,undos:increment(prior.row.undos)};
    else rows[key]={...rows[key],...zero(),undos:1,active:"none",blocked:true,pin:undefined};
    run.values[field]=prior.value;
    run.completed.delete(field);
    return true;
  }
  function edit(rows,run,values,day){
    let changed=false;
    for(const [field,value] of Object.entries(values)){
      if(run.values[field]===value)continue;
      if(run.initial[field]===value&&run.stacks[field].length){
        changed=rollback(rows,run,field,true)||changed;
        continue;
      }
      if(run.stacks[field].at(-1)?.value===value){
        changed=rollback(rows,run,field)||changed;
        continue;
      }
      checkpoint(rows,run,field,true);
      const row=rowFor(rows,run,field,value,day);
      row.changes=increment(row.changes);
      rows[keyOf(run.kind,field)]=row;
      run.values[field]=value;
      run.completed.delete(field);
      changed=true;
    }
    return changed;
  }
  function preserve(rows,run,values,day){
    check(Object.entries(values).every(([field,value])=>run.values[field]===value));
    let changed=false;
    for(const [field,value] of Object.entries(values)){
      const key=keyOf(run.kind,field);
      if(rows[key]?.pin===value)continue;
      checkpoint(rows,run,field);
      const row=rowFor(rows,run,field,value,day);
      row.pin=value;
      row.keeps=increment(row.keeps);
      rows[key]=row;
      changed=true;
    }
    return changed;
  }
  function markUse(rows,run,day,req){
    const {event,method,snapshot}=req;
    let changed=false;
    for(const [field,value] of Object.entries(run.values)){
      const key=keyOf(run.kind,field),old=rows[key];
      // Only credit fields still matching the saved export. Legacy table
      // callers expose the selected view as the method without a snapshot.
      if(event==="export"&&((snapshot&&snapshot[field]!==value)||
        (run.kind==="compare"&&field==="view"&&method&&method!==value)))continue;
      // Defaults, untouched user input and a successfully computed preview
      // are not new preferences. Attribute only a matching real difference.
      if(!old||old.value!==value||old.blocked||old.failures||!recent(old,day)||
        (!old.changes&&!old.keeps)||run.completed.has(field))continue;
      if(event==="failed"&&!run.stacks[field].length)continue;
      checkpoint(rows,run,field);
      const row={...old,last:day};
      if(event==="failed")row.failures=increment(row.failures);
      else{
        if(row.completedDay!==day){
          if(row.completedDay!==undefined&&row.completedDay<day)row.reuseDays=increment(row.reuseDays);
          row.days=increment(row.days);
          row.completedDay=day;
        }
        row.completed=increment(row.completed);
        run.completed.add(field);
      }
      rows[key]=row;changed=true;
    }
    return changed;
  }
  function pulse(rows,run,time){
    const previous=run.lastPulse;
    run.lastPulse=time;
    if(!previous||time-previous<2000||time-previous>15000)return false;
    run.elapsed=Math.min(60000,run.elapsed+Math.min(5000,time-previous));
    const active=bucket(run.elapsed);
    let changed=false;
    for(const [field,value] of Object.entries(run.values)){
      const key=keyOf(run.kind,field),row=rows[key];
      if(row?.value!==value||row.blocked||activity.indexOf(row.active)>=activity.indexOf(active))continue;
      rows[key]={...row,active};changed=true;
    }
    return changed;
  }

  function update(f,req,time){
    const {event,service:kind,session}=req;
    if(!permitted(f))return false;
    if(event==="open")return open(f,req,time);
    if(event==="forget"){
      if(req.agent&&session!==undefined&&runs.get(kind)?.id!==session)return false;
      runs.delete(kind);
      return forgetService(f,kind);
    }
    if(!req.agent)return false;
    const run=runs.get(kind);
    if(!run||run.id!==session||time<run.opened||time-run.opened>30*60000)return false;
    const rows={...f.details.rows},day=dayOf(time);
    const specific=req.action==="detail";
    const values=specific&&req.values!==undefined?validateFields(kind,req.values):undefined;
    let changed=false;
    if(specific){
      check(["active","change","keep","undo","finish"].includes(event));
      if(event==="active")changed=pulse(rows,run,time);
      if(event==="finish")run.lastPulse=0;
      if(event==="change"){check(values&&kind!=="create");changed=edit(rows,run,values,day)}
      if(event==="keep"){check(values);changed=preserve(rows,run,values,day)}
      if(event==="undo"&&values){
        for(const [field,value] of Object.entries(values)){
          if(run.stacks[field].at(-1)?.value===value)changed=rollback(rows,run,field)||changed;
        }
      }
    }else if(["solved","export","reuse","failed"].includes(event)){
      changed=markUse(rows,run,day,req);
      if(event==="failed"&&!changed){
        // No edited field failed. Record the task result without blaming an
        // unchanged display preference or deleting an explicit choice.
        const key=keyOf(kind,"result"),prior=rows[key];
        rows[key]={...zero(),from:"pending",value:"failed",active:bucket(run.elapsed),
          source:run.source,origin:"user",last:day,failures:increment(recent(prior,day)?prior.failures:0)};
        changed=true;
      }
    }else if(event==="keep"&&kind==="create"){
      changed=preserve(rows,run,run.values,day);
    }else if(event==="unkeep"){
      for(const field of fields(kind)){
        const key=keyOf(kind,field),row=rows[key];
        if(!row||(row.pin??row.value)!==run.values[field])continue;
        // Unkeep is an explicit withdrawal, never an ordinary edit. Neither
        // a subsequent task undo nor a UI rollback may revive the old pin.
        const withdrawn={...row,pin:undefined,undos:increment(row.undos),blocked:true};
        rows[key]=withdrawn;
        run.before[field]=withdrawn;
        run.stacks[field].length=0;
        run.completed.delete(field);
        changed=true;
      }
    }
    if(event==="undo"&&!values){
      for(const field of fields(kind))changed=rollback(rows,run,field,true)||changed;
    }
    if(!specific&&(event==="undo"||event==="failed"))runs.delete(kind);
    if(changed)f.details={purpose:1,rows};
    return changed;
  }
  return {update,reset:()=>runs.clear(),forget:kind=>runs.delete(kind)};
}

function validateSnapshot(req){
  if(req.snapshot===undefined)return;
  const saved=validateFields(req.service,req.snapshot);
  check(fields(req.service).every(k=>has(saved,k)));
  if(req.service==="compare"&&req.method!==undefined)check(req.method===saved.view);
}
module.exports={create,summary,applyDefaults,forget,forgetService,forgetProjection,validateSnapshot,permitted,workflow};
