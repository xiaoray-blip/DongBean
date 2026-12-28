import {readingLayout,tableOrder,type ReadingLayout,type TableOrder} from "./serviceDetails";
import {decodeCard,makeCard,type ToolCard,type Card,type DeskMode} from "./serviceDesk";
import {PLAYMATE_USER_STORAGE_KEY} from "./store";

// A single explicitly saved checkpoint. No autosave, OS paths, URLs or commands.
// IndexedDB holds a non-extractable key and ciphertext in the local app profile.
// This protects against casual inspection, not someone using the same app profile.
export type DeskSnapshot=
  | {mode:"compare";values:[string,string];sample:boolean;filter:boolean;calculated:boolean;order?:TableOrder}
  | {mode:"study";paragraphs:string[];index:number;shortened:boolean;notes:string;cards:Card[];word:string;layout?:ReadingLayout}
  | {mode:"create";card:ToolCard;input:string;result:string}
  | {mode:"media";sample:boolean;signature:string;position:number;start:string;end:string;note:string};
type RecordV1={version:1;mode:DeskMode;key:CryptoKey;iv:Uint8Array;cipher:ArrayBuffer};
const MAX_BYTES=6*1024*1024;
const encoder=new TextEncoder();
const invalid="这个现场无法恢复，请重新打开原资料。";
function valid(ok:unknown):asserts ok {if(!ok)throw Error(invalid)}
function text(x:unknown,max:number):string{
  valid(typeof x==="string"&&x.length<=max);return x;
}
function flag(x:unknown):boolean{valid(typeof x==="boolean");return x}
function isMode(x:unknown):x is DeskMode{
  return x==="compare"||x==="study"||x==="media"||x==="create";
}
export function validateDesk(input:unknown):DeskSnapshot{
  valid(input&&typeof input==="object");
  const v=input as DeskSnapshot;
  valid(isMode(v.mode));
  switch(v.mode){
    case "compare":{
      valid(Array.isArray(v.values)&&v.values.length===2);
      return {mode:v.mode,values:[text(v.values[0],262144),text(v.values[1],262144)],sample:flag(v.sample),
        filter:flag(v.filter),calculated:flag(v.calculated),...(v.order===undefined?{}:{order:tableOrder(v.order)})};
    }
    case "study":{
      valid(Array.isArray(v.paragraphs)&&v.paragraphs.length&&v.paragraphs.length<=4500);
      valid(Number.isInteger(v.index)&&v.index>=0&&v.index<v.paragraphs.length);
      valid(Array.isArray(v.cards)&&v.cards.length<=4500);
      return {mode:v.mode,paragraphs:v.paragraphs.map(p=>text(p,1420)),index:v.index,shortened:flag(v.shortened),
        ...(v.layout===undefined?{}:{layout:readingLayout(v.layout)}),
        notes:text(v.notes,64000),cards:v.cards.map(c=>makeCard(text(c.excerpt,1420),text(c.key,64))),word:text(v.word,64)};
    }
    case "create":
      return {mode:v.mode,card:decodeCard(JSON.stringify(v.card)),input:text(v.input,262144),result:text(v.result,40000)};
    case "media":
      valid(Number.isFinite(v.position)&&v.position>=0&&v.position<=360000);
      valid(typeof v.signature==="string"&&(v.sample?v.signature==="":/^[0-9a-f]{64}$/.test(v.signature)));
      return {mode:v.mode,sample:flag(v.sample),signature:v.signature,position:v.position,
        start:text(v.start,32),end:text(v.end,32),note:text(v.note,1200)};
  }
}

// Compare only a short sample and size when the user reselects the local file.
// A match authorizes no action. It only lets the player restore the playhead.
export async function mediaSignature(file:File){
  const sample=new Blob([String(file.size),file.slice(0,65536),file.slice(Math.max(0,file.size-65536))]);
  const digest=await crypto.subtle.digest("SHA-256",await sample.arrayBuffer());
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
export function deskAllowed(){
  if(typeof indexedDB==="undefined"||!globalThis.crypto?.subtle)return false;
  try{
    const raw=localStorage.getItem(PLAYMATE_USER_STORAGE_KEY);
    return !raw||!JSON.parse(raw).privacyMode;
  }catch{return false}
}
function checkPrivacy(){
  if(!deskAllowed())throw Error("私密模式下暂不保留或读取现场。");
}
function context(mode:DeskMode){return encoder.encode("dongbean:checkpoint:1:"+mode)}
export async function sealDesk(input:DeskSnapshot):Promise<RecordV1>{
  const snapshot=validateDesk(input);
  const bytes=encoder.encode(JSON.stringify(snapshot));
  if(bytes.byteLength>MAX_BYTES)throw Error("现场过大，请先导出成果。");
  const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:context(snapshot.mode)},key,bytes);
  return {version:1,mode:snapshot.mode,key,iv,cipher};
}
export async function unsealDesk(record:RecordV1,mode:DeskMode):Promise<DeskSnapshot>{
  valid(record?.version===1&&isMode(mode)&&record.mode===mode&&record.cipher instanceof ArrayBuffer&&record.cipher.byteLength<=MAX_BYTES+16);
  const bytes=await crypto.subtle.decrypt({name:"AES-GCM",iv:record.iv,additionalData:context(mode)},record.key,record.cipher);
  const snapshot=validateDesk(JSON.parse(new TextDecoder().decode(bytes)));
  valid(snapshot.mode===mode);return snapshot;
}
function access(action:"read"|"write"|"delete",record?:RecordV1):Promise<RecordV1|undefined>{
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open("dongbean.desk.local",1);
    const fail=()=>reject(Error("无法访问本机现场，请检查可用空间或先导出成果。"));
    open.onupgradeneeded=()=>open.result.createObjectStore("snapshot");
    open.onerror=fail;
    open.onsuccess=()=>{
      const db=open.result;
      try{
        checkPrivacy();
        const tx=db.transaction("snapshot",action==="read"?"readonly":"readwrite");
        tx.onabort=fail;
        const store=tx.objectStore("snapshot");
        const request=action==="read"?store.get("current"):action==="delete"?store.delete("current"):store.put(record,"current");
        tx.oncomplete=()=>resolve(action==="read"?request.result:undefined);
      }catch(e){reject(e)}
      finally{db.close()}
    };
  });
}
export async function lastDesk():Promise<DeskMode|undefined>{
  try{
    checkPrivacy();
    const record=await access("read");
    checkPrivacy();
    if(record?.version===1&&isMode(record.mode))return record.mode;
  }catch{/* Private or unavailable storage must not block the island. */}
}
export async function restoreDesk(mode:DeskMode){
  checkPrivacy();
  try{
    const record=await access("read");valid(record);
    const snapshot=await unsealDesk(record,mode);
    checkPrivacy();return snapshot;
  }catch{throw Error(invalid)}
}
export async function saveDesk(snapshot:DeskSnapshot){
  checkPrivacy();const record=await sealDesk(snapshot);
  checkPrivacy();await access("write",record);
  window.dispatchEvent(new Event("dongbean:checkpoint"));
}
export async function forgetDesk(){
  checkPrivacy();await access("delete");
  window.dispatchEvent(new Event("dongbean:checkpoint"));
}
