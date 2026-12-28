"use strict";

// A finite, independently authorized table. No engine names, plans, URLs,
// coordinates, text or opaque task/offer IDs are part of the stored schema.
const {dayOf}=require("./serviceExperience.cjs");
const kinds=["study","compare","create","media"];
const actions={
  study:["practice","excerpt","resources"],compare:["review","changes","resources"],
  create:["list","save","resources"],media:["first","subtitle","clip","resources"]
};
const permitted=f=>f?.assistMemory===true&&f.assistance?.purpose===1;
const check=ok=>{if(!ok)throw Error("帮助记录已失效。")};
const cap=value=>Number.isSafeInteger(value)&&value>=0?Math.min(30,value):0;
const keyFor=kind=>"assist:"+kind;
function configure(f,enabled){
  if(!enabled){delete f.assistance;f.assistMemory=false;return}
  if(!permitted(f))f.assistance={purpose:1,rows:{}};
  f.assistMemory=true;
}
function read(f,kind,day){
  const raw=f.assistance?.rows?.[kind];
  const row={paused:raw?.paused===true,actions:{}};
  for(const code of actions[kind]){
    const item=raw?.actions?.[code];
    if(!Number.isSafeInteger(item?.last)||item.last>day||day-item.last>30)continue;
    row.actions[code]={accepted:cap(item.accepted),dismissed:cap(item.dismissed),last:item.last};
  }
  return row;
}
function preferences(f,time){
  if(!permitted(f))return [];
  return kinds.flatMap(kind=>{
    const row=read(f,kind,dayOf(time)),actions=Object.values(row.actions);
    return row.paused||actions.length?[{key:keyFor(kind),kind,paused:row.paused,
      accepted:actions.reduce((n,item)=>n+item.accepted,0),dismissed:actions.reduce((n,item)=>n+item.dismissed,0)}]:[];
  });
}
function forget(f,key){
  const kind=kinds.find(k=>keyFor(k)===key);
  if(!kind||!permitted(f)||!f.assistance.rows?.[kind])return false;
  const rows={...f.assistance.rows};
  delete rows[kind];f.assistance={purpose:1,rows};return true;
}

function create(){
  const undo=new Map();
  function handle(f,req,{allowed,level,time,save}){
    const {service:kind,event,code,token}=req;
    check(req.agent===true&&kinds.includes(kind));
    const persistent=!!allowed&&permitted(f);
    const day=dayOf(time);
    const result=changed=>({enabled:persistent,items:[],changed,
      assistance:{level:Number.isInteger(level)&&level>=0&&level<=5?level:3,
        persistent,...(persistent?read(f,kind,day):{paused:false,actions:{}})}});
    if(!persistent||event==="read")return result(false);
    const before=f.assistance,rows={...before.rows},row=read(f,kind,day);
    let reversal;
    if(event==="forget"){
      delete rows[kind];
    }else if(event==="pause"||event==="resume"){
      row.paused=event==="pause";rows[kind]=row;
    }else if(event==="undo"){
      const prior=undo.get(kind);
      if(!prior||prior.token!==token||prior.current!==before.rows[kind])return result(false);
      if(prior.previous)rows[kind]=prior.previous;else delete rows[kind];
    }else{
      check(!row.paused&&["accepted","dismissed"].includes(event)&&actions[kind].includes(code)&&
        typeof token==="string"&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(token));
      const previous=row.actions[code];
      // One vote per type and task day. A reversal retires conflicting
      // evidence; multiple opens, attempts or auto-runs add no votes.
      if(previous?.last===day&&previous[event])return result(false);
      row.actions[code]={accepted:0,dismissed:0,last:day,[event]:cap((previous?.[event]||0)+1)};
      rows[kind]=row;
      reversal={token,previous:before.rows[kind],current:row};
    }
    f.assistance={purpose:1,rows};
    try{save()}catch(error){f.assistance=before;throw error}
    if(reversal)undo.set(kind,reversal);else undo.delete(kind);
    return result(true);
  }
  return {handle,reset:()=>undo.clear()};
}
module.exports={create,configure,permitted,preferences,forget};
