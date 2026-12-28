import {emptyHabits,restoreHabits,type Habits} from "./habits";
import {site,localApps,webResource,type Surface} from "./workflows";

export type SpaceLayout={id:string;name:string;apps:Surface[];ratio:number;project?:string};
export type Workspace={
  title:string;start:string;theme:"lake"|"night"|"linen";quiet:boolean;
  shortcuts:string[];spaces:SpaceLayout[];learn:boolean;habits:Habits;
};
export const initial=():Workspace=>({
  title:"我的桌面",start:"desktop",theme:"lake",quiet:false,
  shortcuts:["study","code","home","play"],spaces:[],learn:false,habits:emptyHabits()
});
export const byId=(id:string)=>id===webResource.id?webResource:localApps.find(a=>a.id===id);
export function safeLayout(raw:SpaceLayout):SpaceLayout{
  if(!raw||typeof raw.id!=="string"||typeof raw.name!=="string"||!Array.isArray(raw.apps)||raw.apps.length<1||raw.apps.length>2)
    throw Error("空间无法识别");
  const apps=raw.apps.map(a=>{
    const x=a.url?site(a.name,a.url):localApps.find(b=>b.id===a.id);
    if(!x)throw Error("无效的应用地址");
    return x;
  });
  if(apps.length===2&&apps[0].id===apps[1].id)throw Error("同一应用只能展示一次");
  return {id:raw.id,name:raw.name.slice(0,48),apps,ratio:clampRatio(raw.ratio),project:typeof raw.project==="string"?raw.project:undefined};
}
export const clampRatio=(x:number)=>Number.isFinite(x)?Math.min(72,Math.max(28,x)):50;
export function restoreWorkspace(raw?:Workspace):Workspace{
  const d=initial();
  if(!raw)return d;
  const spaces=(Array.isArray(raw.spaces)?raw.spaces:[]).map(safeLayout);
  return {
    title:typeof raw.title==="string"?raw.title.slice(0,30):d.title,
    start:typeof raw.start==="string"&&raw.start!==webResource.id&&(byId(raw.start)||spaces.some(s=>s.id===raw.start))?raw.start:"desktop",
    theme:raw.theme==="night"||raw.theme==="linen"?raw.theme:"lake",quiet:raw.quiet===true,
    shortcuts:Array.isArray(raw.shortcuts)?[...new Set(raw.shortcuts.filter(id=>typeof id==="string"&&id!==webResource.id))].slice(0,7):d.shortcuts,
    learn:raw.learn===true,habits:restoreHabits(raw.habits),spaces
  };
}
export function memoryId(app:Surface|undefined,pinned:Surface[]){
  if(!app)return "";
  if(!app.url)return localApps.some(x=>x.id===app.id)?app.id:"";
  return pinned.some(x=>x.id===app.id)?new URL(app.url).origin:"";
}
export function fromMemory(id:string,pinned:Surface[]){
  const matches=pinned.filter(x=>x.url&&new URL(x.url).origin===id);
  return localApps.find(x=>x.id===id)??(matches.length===1?matches[0]:undefined);
}
