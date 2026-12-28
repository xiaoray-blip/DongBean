"use strict";
// One encrypted remote object per personal space. The host supplies its endpoint.
// A remote value can be reviewed, but never grants execution on this machine.
const {randomUUID}=require("node:crypto");
const {digest}=require("./handoffV3.cjs");
const {createTransport}=require("./syncTransportV4.cjs");
const {softwareV4}=require("./core.cjs");
const must=(ok,why)=>{if(!ok)throw Error(why)};
const groups=["resources","boards","skills","plans","memory","patterns","apps"];
const allowedId=id=>typeof id==="string"&&/^[a-zA-Z0-9_-]{1,86}$/.test(id)&&!Object.hasOwn(Object.prototype,id);
const token=(g,id)=>g+"/"+id;
const maxBytes=16*1024**2;
function ordered(value,depth=0){
  if(depth>32)throw Error("同步对象嵌套过深。");
  if(Array.isArray(value))return value.map(v=>ordered(v,depth+1));
  if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(k=>[k,ordered(value[k],depth+1)]));
  return value;
}
const fingerprint=value=>value==null?"-":digest(JSON.stringify(ordered(value)));
const groupOf=k=>k.split("/")[0];
function label(k,v){
  if(v==null)return "删除 "+k;
  const g=groupOf(k);
  if(g==="memory")return "本人确认的记忆";
  if(g==="patterns")return "活动时段与顺序";
  const name=g==="boards"?v.design?.title:g==="apps"?v.app?.name:v.name;
  return String(name||k).replace(/[\p{Cc}\p{Cf}]/gu," ").slice(0,120);
}
function project(snapshot,apps,scope){
  const {world,memory,shelf}=snapshot;
  const out=new Map();
  function include(g,v){
    const key=token(g,v.id);
    must(allowedId(v.id)&&!out.has(key),"同步对象编号异常。");
    out.set(key,JSON.parse(JSON.stringify(v)));
  }
  for(const g of scope){
    if(g==="patterns"){
      if(world.patterns)include(g,{id:"local",model:{...world.patterns,tail:null}});
    }else if(g==="plans"){
      for(const f of shelf.flows)if(f.steps.length)include(g,f);
    }else if(g==="apps"){
      for(const a of apps)if(!a.localOnly)include(g,{id:a.id,app:a.app});
    }else{
      for(const v of g==="memory"?memory.entries:world[g])include(g,v);
    }
  }
  return out;
}
function remote(raw,link){
  if(raw==null){
    must(!link.space,"远端档案已消失。为避免覆盖，请检查同步位置。");
    return {v:4,space:randomUUID(),seq:0,rows:[]};
  }
  must(raw.v===4&&Array.isArray(raw.rows)&&raw.rows.length<=2000&&allowedId(raw.space)&&
    (!link.space||link.space===raw.space)&&Number.isSafeInteger(raw.seq)&&raw.seq>0&&
    raw.seq>=link.seq&&Buffer.byteLength(JSON.stringify(raw))<=maxBytes,"远端空间不匹配、已回退或过大。");
  if(link.seq===raw.seq)must(link.hash===fingerprint(raw),"远端同一版本出现了不同内容，已暂停。");
  const seen=new Set();
  for(const row of raw.rows){
    const k=row?.key;
    must(typeof k==="string"&&k.length<=105&&!seen.has(k),"同步清单格式错误。");
    const [g,id,...extra]=k.split("/");
    must(groups.includes(g)&&allowedId(id)&&!extra.length&&
      (row.value===null||row.value?.id===id)&&(!row.value||g!=="patterns"||id==="local"),"远端同步条目无效。");
    seen.add(k);
  }
  return raw;
}
function compute(doc,ours,link){
  const entries=new Map(doc.rows.map(r=>[r.key,r.value]));
  const outgoing=[],incoming=[],matched=[];
  const keys=new Set([...ours.keys(),...entries.keys(),...Object.keys(link.base)]);
  for(const key of keys){
    if(!link.groups.includes(groupOf(key)))continue;
    const l=ours.get(key)??null,r=entries.get(key)??null;
    const left=fingerprint(l),right=fingerprint(r),base=link.base[key]??"-";
    if(left===right){matched.push([key,left]);continue}
    // A missing row is not a deletion. Only an explicit encrypted tombstone is.
    if(!entries.has(key)&&base!=="-")throw Error("远端缺少已知条目，请检查同步服务。");
    if(right===base&&!(entries.has(key)&&r===null&&!Object.hasOwn(link.base,key))){
      outgoing.push({key,value:l});continue;
    }
    incoming.push({key,conflict:left!==base,removed:r===null,name:label(key,r),local:left,remote:right});
  }
  return {outgoing,incoming,matched,entries};
}
function replicate({config,core,kit,now,log,save,guard,stage,validateKit,changed}){
  const transport=config?createTransport(config):null;
  function bound(){
    const p=kit.link;
    must(p&&transport&&p.target===transport.key,"尚未授权此同步位置。");
    return p;
  }
  function status(){
    const p=kit.link;
    if(!p||!transport||p.target!==transport.key)return {available:!!transport,linked:false};
    return {available:true,linked:true,groups:p.groups,automatic:p.auto,minutes:p.minutes,next:p.next,
      revision:p.seq,pending:p.pending,last:p.last,failures:p.failures,error:p.error||""};
  }
  function link(req){
    must(transport,"本机宿主没有配置受信任的同步位置。");
    const scope=req.groups,min=req.minutes??15;
    must(Array.isArray(scope)&&scope.length&&scope.length<=groups.length&&new Set(scope).size===scope.length&&
      scope.every(g=>groups.includes(g))&&Number.isInteger(min)&&min>=1&&min<=1440,"请明确选择同步范围和间隔。");
    const items=project(core.snapshot(),kit.apps,scope);
    const auto=req.automatic===true;
    return stage("syncLink",{groups:scope,minutes:min,automatic:auto,target:transport.key,
      location:config.directory||new URL(config.url).origin,
      items:[...items].map(([k,v])=>({key:k,name:label(k,v)})),
      notice:"范围含所选类别的现有与未来内容、修改和删除。软件包含代码和测试。远端内容需本机确认，运行权限、软件私有状态、对话和训练档案不随之同步。"},
      async()=>{
        const old=kit.link?.target===transport.key?kit.link:null;
        const base=Object.fromEntries(Object.entries(old?.base||{}).filter(([k])=>scope.includes(groupOf(k))));
        kit.link={target:transport.key,groups:scope,auto,minutes:min,next:now(),pending:[],failures:0,base,
          space:old?.space||"",seq:old?.seq||0,hash:old?.hash||""};
        log("sync-linked","",scope.join(","));save();return status();
      });
  }
  function unlink(){
    kit.link=null;log("sync-unlinked","");save();return status();
  }
  const due=()=>!!(kit.link?.auto&&transport&&kit.link.target===transport.key&&kit.link.next<=now());
  async function load(p,signal){
    guard();signal.throwIfAborted();
    const wire=await transport.read(signal);
    guard();signal.throwIfAborted();
    const doc=remote(wire.data,p);
    const ours=project(core.snapshot(),kit.apps,p.groups);
    return {ours,doc,version:wire.version,...compute(doc,ours,p)};
  }
  function mark(p,doc){
    if(doc.seq){p.seq=doc.seq;p.hash=fingerprint(doc);p.space=doc.space}
    p.failures=0;p.error="";p.last=now();p.next=now()+p.minutes*60000;
  }
  async function exchange(signal){
    const p=bound();
    try{
      const {outgoing,incoming,matched,entries,doc,version}=await load(p,signal);
      if(outgoing.length){
        for(const item of outgoing)entries.set(item.key,item.value);
        doc.rows=[...entries].map(([key,value])=>({key,value}));
        doc.seq++;
        must(doc.rows.length<=2000&&Buffer.byteLength(JSON.stringify(doc))<=maxBytes,"同步空间已满，未发送。");
        guard();signal.throwIfAborted();
        await transport.write(doc,version,signal);
        signal.throwIfAborted();guard();
      }
      for(const item of outgoing)p.base[item.key]=fingerprint(item.value);
      for(const [k,h] of matched)p.base[k]=h;
      p.pending=incoming;
      mark(p,doc);
      log("sync",String(p.seq),outgoing.length+" / "+incoming.length);save();
      return {...status(),sent:outgoing.map(i=>i.key)};
    }catch(e){
      if(!signal.aborted){
        p.failures++;p.next=now()+60000*Math.min(60,2**p.failures);
        if(p.failures>=3)p.auto=false;
        p.error=e.code==="SYNC_CONFLICT"?"远端同时发生修改，请重新同步。":"同步未完成，保留本机版本。";
        log("sync-error","",p.error);save();
      }
      throw e;
    }
  }
  function prepare(views,snapshot){
    const apps=structuredClone(kit.apps);
    for(const {key,value,copyFrom,replace} of views){
      const [g,id]=key.split("/");
      if(g==="apps"){
        const i=apps.findIndex(a=>a.id===id),old=apps[i];
        must(!old?.localOnly,"个人示范生成的软件只在本机使用，不接受远端替换。");
        if(i>=0)apps.splice(i,1);
        if(value){
          const app=old&&!replace?softwareV4.upgrade(value.app,old.app):softwareV4.validate(value.app);
          must(fingerprint({id,app})===fingerprint(value),"同步软件含未知字段。");
          const previous=old&&!replace?[old.app,...old.previous].slice(0,5):[];
          const copy=copyFrom&&kit.apps.find(a=>a.id===copyFrom);
          apps.unshift(copy?{...structuredClone(copy),id}:{id,app,enabled:false,state:replace?"":old?.state||"",previous});
        }
      }else if(g==="patterns"){
        snapshot.world.patterns=value?.model;
      }else{
        const rows=g==="memory"?snapshot.memory.entries:g==="plans"?snapshot.shelf.flows:snapshot.world[g];
        const i=rows.findIndex(v=>v.id===id);
        if(i>=0)rows.splice(i,1);
        if(value)rows.unshift(value);
      }
    }
    validateKit(apps);
    const prepared=core.prepareSync(snapshot,views.some(c=>["memory","patterns"].includes(groupOf(c.key))));
    const result=project(prepared.value,apps,bound().groups);
    for(const {key,value} of views){
      must(fingerprint(result.get(key))===fingerprint(value),"本机不支持该条目的格式。未覆盖。");
    }
    return ()=>{
      prepared.apply();kit.apps=apps;
      for(const {key} of views)if(groupOf(key)==="apps")changed?.(key.split("/")[1]);
    };
  }
  async function review(req,signal){
    const p=bound();
    const {incoming,entries,doc,ours,version}=await load(p,signal);
    // Resolve only an explicitly named conflict. Bulk review never picks a winner.
    const selected=req.key?incoming.filter(v=>v.key===req.key):incoming.filter(v=>!v.conflict&&!v.removed);
    must(selected.length>0,"没有可直接接收的条目。冲突或删除须逐项选择保留本机或接收远端。");
    const choice=req.choice||"incoming";
    must(["incoming","local","both"].includes(choice)&&(req.key||choice==="incoming"),"需要指定所处理的单个条目。");
    if(selected.some(i=>i.conflict||i.removed))must(req.choice,"请明确指定冲突或删除的处理方式。");
    const changes=[],edits=[];
    for(const row of selected){
      const key=row.key,other=entries.get(key)??null,local=ours.get(key)??null;
      if(choice==="both"){
        const g=groupOf(key);
        must(["resources","apps","memory","boards","plans"].includes(g)&&local&&other,"此条目不能另存副本。");
        const id=randomUUID();
        changes.push({key:token(g,id),value:{...local,id},copyFrom:local.id});
      }
      if(choice!=="local")changes.push({key,value:other,replace:choice==="both"});
      edits.push({key,local,incoming:other,willRemoveLocalState:groupOf(key)==="apps"&&other===null&&choice==="incoming"});
    }
    must(Buffer.byteLength(JSON.stringify(edits))<=8*1024**2,"请分批核对同步内容。");
    const apply=changes.length?prepare(changes,core.snapshot()):null;
    const revision=core.revision(),seen=fingerprint(doc);
    return stage("syncReview",{choice,edits,notice:"修改写入本机。收到的个人软件停用，须单独复验。选择本机后，下次同步将发送本机版本。"},
      async confirmSignal=>{
        const latest=await transport.read(confirmSignal);
        confirmSignal.throwIfAborted();guard();
        must(latest.version===version&&fingerprint(latest.data)===seen&&core.revision()===revision,"预览后内容已改变，请重新核对。");
        apply?.();
        for(const item of selected)p.base[item.key]=item.remote;
        p.pending=incoming.filter(r=>!selected.includes(r));
        mark(p,doc);log("sync-review",String(doc.seq),choice);save();
        return {...status(),applied:selected.length,keys:changes.map(c=>c.key)};
      });
  }
  return {status,link,unlink,due,exchange,review};
}
module.exports={replicate};
