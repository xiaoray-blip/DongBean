import {useLayoutEffect, useState} from "react";
import {pages} from "./conversation";

export type Spot={host:HTMLElement|null;owner:string;kind:string;blocked:boolean;label:string};

// A shelf and each mounted resource own distinct conversations. Neither URLs
// nor user-entered content are suitable identifiers for these boundaries.
const owners = new WeakMap<Element, string>();
function resourceOwner(root: ParentNode) {
 const element = root.querySelector("[data-resource-shelf] webview, [data-resource-shelf] .db-task-web .db-task-web")
   ?? root.querySelector("[data-resource-shelf] .db-task-web")
   ?? root.querySelector("[data-resource-shelf]");
 if (!element) return "";
 if (!owners.has(element)) owners.set(element, crypto.randomUUID());
 return owners.get(element);
}

// Only the visible surface may own the helper. A nested desk needs its own
// dialogue so a selection cannot follow a user into a different document.
function spot(route:string):Spot{
 const active=[...document.querySelectorAll<HTMLDialogElement>("dialog[open]:not([data-bean-panel])")].at(-1);
 const main=document.querySelector<HTMLElement>("[data-bean-board]");
 const host=[...(active||document).querySelectorAll<HTMLElement>("[data-bean-anchor]")].find(el=>!el.closest("[hidden]"))||null;
 const blocked=!!document.querySelector("[data-haven-resting]")||!!active&&(!host||!!active.querySelector(".d36-review")||active.matches(".sa-confirm,.db-wall-editor"));
 const desk=document.querySelector<HTMLElement>(".hv-service:not([hidden]) [data-service-desk]:not([hidden])");
 const local=desk?.dataset.serviceDesk||(document.querySelector(".hv-service:not([hidden]) [data-focus-room]")?"focus":
   document.querySelector(".hv-service:not([hidden]) [data-sketch-room]")?"board":
   document.querySelector("[data-haven]")?"haven":"");
 const module=active?.matches("[data-module-studio]")&&host?.dataset.beanKind==="generated";
 const kind=module?"generated":active?route:local||(document.querySelector(".db-task-web")?"web":host?.dataset.beanKind||route);
 const label=active?.getAttribute("aria-label")?.slice(0,24)||pages[kind]||"当前页面";
 const owner=[route,module?host?.dataset.moduleOwner||"modules":"",main?.dataset.beanBoard||"",local,desk?.dataset.embedded||"",desk?.dataset.serviceSource||"",resourceOwner(active||document)].join("|");
 return {host,owner,kind,blocked,label};
}
export function selection(){
 const field=document.activeElement;
 if(field instanceof HTMLTextAreaElement||field instanceof HTMLInputElement){
   if(field instanceof HTMLInputElement&&!["text","search"].includes(field.type))return "";
   if(field.autocomplete==="one-time-code"||field.autocomplete.includes("password")||field.closest("[data-bean-panel]"))return "";
   const start=field.selectionStart??0,end=field.selectionEnd??0;
   return field.value.slice(start,Math.min(end,start+2400)).trim();
 }
 const s=window.getSelection();
 if(!s||s.isCollapsed||s.anchorNode?.parentElement?.closest("[data-bean-panel]"))return "";
 return s.toString().slice(0,2400).trim();
}

export function useHelpLocation(route: string) {
 const [place,move]=useState<Spot>(()=>spot(route));
 useLayoutEffect(()=>{
   function refresh(){
     const x=spot(route);
     move(p=>x.host===p.host&&x.owner===p.owner&&x.kind===p.kind&&x.blocked===p.blocked&&x.label===p.label?p:x);
   }
   refresh();
   const watched="[data-haven-resting],dialog,[data-bean-anchor],.db-task-web,[data-resource-shelf],webview,[data-haven],[data-service-desk],[data-focus-room],[data-sketch-room]";
   const watch=new MutationObserver(records=>{
     if(records.some(r=>r.type==="attributes"||[...r.addedNodes,...r.removedNodes].some(n=>n instanceof Element&&
       (n.matches(watched)||n.querySelector(watched)))))refresh();
   });
   watch.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["data-service-source","hidden","open","data-bean-board","data-bean-kind","data-module-owner"]});
   return ()=>watch.disconnect();
 },[route]);
 return place;
}
