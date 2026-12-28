import {routeFiles} from "../../lib/serviceIntent";
import type {WorldTask} from "../../lib/worldNeeds";

// A preview is not consent to send. This classifier runs only on local
// metadata. A reader must still validate the actual content when opened.
type FileInfo=Pick<File,"name"|"type"|"size">;
function image(f:FileInfo){
  if(!f||typeof f.name!=="string"||typeof f.type!=="string"||f.name.length>255||
     !Number.isSafeInteger(f.size)||f.size<=0||f.size>12*1024*1024||
     /[\p{Cc}\p{Cf}\p{Cs}<>\/\\:]/u.test(f.name))return false;
  const ext=/^.+\.(png|jpe?g|webp)$/i.exec(f.name)?.[1].toLowerCase();
  return !!ext&&(!f.type||f.type.toLowerCase()==="image/"+(ext==="jpg"?"jpeg":ext));
}
export function fileTask(files:readonly FileInfo[]):WorldTask|undefined{
  if(!Array.isArray(files)||!files.length||files.length>12)return;
  if(Array.from(files).every(image))return "board";
  return routeFiles(files)?.kind;
}

// Never turn the prefix of a longer (possibly negative) instruction into a
// complete command. Even a complete transcript is only an editable draft.
export function dictated(draft:string,transcript:string):string|undefined{
  const text=transcript.trim();
  if(!text||draft.length+text.length+(draft?1:0)>4000)return;
  return draft?draft+" "+text:text;
}

type Draft={draft:string;excerpt:string;files:readonly FileInfo[]};
type Intent={text:string;clip:string;source:WorldTask|undefined};
type Issue={issue:"files"|"size"};

// Read only on explicit submission in the active workspace. Never promote
// a highlighted preview into an attachment, pass file names to a planner,
// or fall through to a model if the submitted material cannot be routed.
export function intake(allowed:boolean,home:boolean,read:()=>Draft):Intent|Issue|undefined{
  if(allowed!==true)return;
  const {draft,excerpt,files}=read();
  if(draft.length>4000||excerpt.length>2400)return {issue:"size"};
  const text=draft.trim();
  if(!text&&!files.length)return;
  if(files.length&&(!home||excerpt))return {issue:"files"};
  const source=fileTask(files);
  if(files.length&&!source)return {issue:"files"};
  return {text,clip:excerpt,source};
}
