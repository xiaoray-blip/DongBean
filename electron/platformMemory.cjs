"use strict";
// Only keys already present in the engine's trusted operation table can be
// persisted. Tokens used to retract an outcome remain in this process.
const {dayOf}=require("./serviceExperience.cjs");
const types=new Set(["text","lines","table","numbers","number","date","tasks","metrics","chart","code","none"]);
const {createHmac,randomBytes}=require("node:crypto");
const permitted=f=>f?.platformMemory===true&&f.platformHistory?.purpose===2;
const researchAllowed=f=>permitted(f)&&f.platformResearch===true;
const legacy=f=>f?.platformMemory===true&&f.platformHistory?.purpose===1;
const blank=(paused=false)=>({paused,salt:randomBytes(32).toString("hex"),rows:{}});
function configure(f,on,research=false){
  if(!on){delete f.platformHistory;f.platformMemory=false;f.platformResearch=false;return}
  if(!permitted(f)){
    // Legacy observations coalesced unrelated tools. They cannot prove
    // adoption of any individual capability. Retain only explicit pauses.
    const rows={};
    if(legacy(f))for(const [domain,old] of Object.entries(f.platformHistory.rows||{}))
      if(old?.paused===true&&/^[a-zA-Z]+$/.test(domain))rows[domain]=blank(true);
    f.platformHistory={purpose:2,rows};
  }
  // Eligibility belongs to a specific settled outcome, not a date. A new
  // grant must not cover earlier events, even on the same day or after undo.
  if(research!==researchAllowed(f)){
    for(const item of Object.values(f.platformHistory.rows)){
      for(const days of Object.values(item.rows)){
        for(const [stamp,value] of Object.entries(days))
          if(value?.research===true)days[stamp]=value.event;
      }
    }
  }
  f.platformMemory=true;
  f.platformResearch=research===true;
}
// cap.id comes from a trusted runtime adapter. Never persist it or its label.
// A domain-local salt is erased along with its history on forget.
function keyFor(item,req){
  if(!item||!/^[a-f0-9]{64}$/.test(item.salt))return;
  const digest=createHmac("sha256",item.salt).update(req.capability).digest("hex").slice(0,32);
  return [req.code,req.input,req.output,digest].join(":");
}
const check=ok=>{if(!ok)throw Error("此项工作模块反馈已失效。")};
const kinds={complete:"accepted",dismissed:"dismissed",failed:"failed"};
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
function count(entries,day,researchOnly=false){
  const row={accepted:0,dismissed:0,failed:0,days:0};
  for(const [stamp,value] of Object.entries(entries||{})){
    const eligible=value?.research===true;
    if(researchOnly&&!eligible)continue;
    const event=eligible?value.event:value;
    if(!/^(0|[1-9]\d{0,6})$/.test(stamp)||+stamp>day||day-(+stamp)>=30||
      typeof event!=="string"||!Object.hasOwn(kinds,event))continue;
    row[kinds[event]]++;row.days++;
  }
  return row;
}
function create(catalog={}){
  const last=new Map(),seen=new Set();
  const domains=new Set(Object.values(catalog).map(x=>x.domain));
  function reset(){last.clear();seen.clear()}
  function valid(domain,code,input,output){
    return typeof code==="string"&&Object.hasOwn(catalog,code)&&catalog[code].domain===domain&&
      ["action","observe"].includes(catalog[code].kind)&&types.has(input)&&types.has(output);
  }
  function preferences(f,time){
    if(!permitted(f)&&!legacy(f))return [];
    const day=dayOf(time),result=[];
    for(const [domain,item] of Object.entries(f.platformHistory.rows)){
      if(!domains.has(domain))continue;
      const value={key:"platform:"+domain,domain,paused:item.paused===true,accepted:0,dismissed:0,failed:0};
      for(const [key,events] of Object.entries(item.rows)){
        const [code,input,output,digest]=key.split(":");
        if(!valid(domain,code,input,output)||!permitted(f)||!/^[a-f0-9]{32}$/.test(digest))continue;
        const counts=count(events,day);
        for(const field of Object.values(kinds))value[field]+=counts[field];
      }
      if(value.paused||value.accepted+value.dismissed+value.failed)result.push(value);
    }
    return result;
  }
  function forget(f,key){
    const domain=key.slice("platform:".length);
    if(!(permitted(f)||legacy(f))||!domains.has(domain)||!Object.hasOwn(f.platformHistory.rows,domain))return false;
    const rows={...f.platformHistory.rows};delete rows[domain];
    f.platformHistory={...f.platformHistory,rows};
    for(const key of last.keys())if(key.startsWith(domain+":"))last.delete(key);
    return true;
  }
  function handle(f,req,{allowed,level,time,save}){
    const {domain,code,input,output,token,event,capability,adoption}=req;
    check(req.agent===true&&domains.has(domain)&&typeof event==="string"&&
      Object.keys(req).every(k=>["action","agent","domain","code","input","output","token","event","capability","adoption"].includes(k)));
    check(Object.hasOwn(kinds,event)||["read","pause","resume","undo","forget"].includes(event));
    check(valid(domain,code,input,output)&&typeof capability==="string"&&
      (/^local\.[a-zA-Z0-9_.:-]{1,92}$/.test(capability)||
        capability.startsWith("host."+code+".")&&/^host\.[a-zA-Z0-9_.:-]{1,92}$/.test(capability)));
    check(adoption===undefined||event==="complete"&&typeof adoption==="string"&&uuid.test(adoption));
    const persistent=!!allowed&&permitted(f),day=dayOf(time);
    const research=persistent&&researchAllowed(f);
    const reply=changed=>{
      const item=(persistent||allowed&&legacy(f))?f.platformHistory.rows[domain]:undefined;
      const actions={};
      let researchSample;
      const key=persistent&&keyFor(item,req);
      if(key){
        const row=count(item.rows[key],day);
        if(row.days)actions[code]=row;
        if(research&&!item.paused){
          const sample=count(item.rows[key],day,true);
          if(sample.days)researchSample=sample;
        }
      }
      return {enabled:persistent,items:[],changed,platform:{persistent,paused:item?.paused===true,actions,
        research,...(researchSample?{researchSample}:{}),
        level:Number.isInteger(level)&&level>=0&&level<=5?level:3}};
    };
    if(!persistent||event==="read")return reply(false);
    const before=f.platformHistory,prior=before.rows[domain]||blank();
    const rows={...prior.rows},row={...prior,rows};
    const key=keyFor(prior,req);check(!!key);
    const slot=domain+":"+key;
    let settled;
    if(event==="forget"){
      if(!forget(f,"platform:"+domain))return reply(false);
    }else{
      if(event==="pause"||event==="resume")row.paused=event==="pause";
      else{
        check(typeof token==="string"&&uuid.test(token));
        const current=rows[key],ticket=slot+":"+token;
        if(event==="undo"){
          const proof=last.get(slot);
          if(!proof||proof.ticket!==ticket||proof.current!==current)return reply(false);
          if(proof.previous)rows[key]=proof.previous;else delete rows[key];
          settled=()=>last.delete(slot);
        }else{
          if(row.paused||seen.has(ticket))return reply(false);
          // One settled result per day and capability/port combination.
          // A later change replaces that day's evidence, never another day.
          const days=Object.fromEntries(Object.entries(current||{}).filter(([d])=>+d<=day&&day-(+d)<30));
          days[day]=research?{event,research:true}:event;rows[key]=days;
          if(Object.keys(rows).length>128)delete rows[Object.keys(rows)[0]];
          settled=()=>{
            // Replaying the same adopted draft must not establish its own
            // baseline. An independent later use supersedes the draft.
            const prior=last.get(slot);
            const replay=adoption&&prior?.adoption===adoption&&prior.current===current;
            last.set(slot,{ticket,adoption,current:days,previous:replay?prior.previous:current});
            if(last.size>1024)last.delete(last.keys().next().value);
            seen.add(ticket);if(seen.size>1024)seen.delete(seen.values().next().value);
          };
        }
      }
      f.platformHistory={purpose:2,rows:{...before.rows,[domain]:row}};
    }
    try{save()}catch(error){f.platformHistory=before;throw error}
    settled?.();return reply(true);
  }
  return {handle,reset,forget,preferences};
}
module.exports={create,configure,permitted,researchAllowed,legacy};
