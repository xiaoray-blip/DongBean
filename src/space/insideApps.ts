import {embeddedSite} from "./embedSites";
import {accountSite} from "./accountSites";
import type {WebChoice} from "./workDiscovery";
import {loadState} from "../lib/store";

export type Station="board"|"data"|"todo"|"library";
type Local=Station|"calc"|"note"|"code"|"media"|"browser"|"vms"|"charmap";
export type Place={kind:Local;label:string}|{kind:"web";label:string;web:WebChoice};
export type Session={id:string;place:Place};
const adapters=new Map<string,Place>();
function local(group:string,kind:Local,label:string){
 for(const id of group.split(" "))adapters.set(id,{kind,label});
}
local("charmap","charmap","本机窗口");
local("notepad typora obsidian npp","note","内置笔记");
local("cursor idea pycharm clion visualstudio","code","内置代码编辑");
local("calc","calc","内置计算器");
local("chrome firefox edge","browser","内置浏览器");
local("vlc potplayer","media","内置播放器");
local("paint krita inkscape","board","内置画板 · 草图");
local("blender","board","内置画板 · 基础几何体");
local("dbeaver access","data","内置表格 · CSV / TSV");
local("project","todo","内置任务清单");
local("sumatra","library","内置 PDF 文字摘录");
local("vmware","vms","本机运行状态");
export function insideApp(id:string):Place|undefined{
 const native=adapters.get(id);
 if(native)return native;
 const web=embeddedSite(id)||accountSite(id);
 if(!web)return;
 return {kind:"web",label:web.title,web};
}
export function canVisit(url:string){
 const prefs=loadState().homeBrowsePrefs;
 const host=new URL(url).hostname.replace(/^www\./,"");
 const blocked=[...Object.keys(prefs.hostBlockedAt),...Object.keys(prefs.hostCooldownUntil).filter(k=>prefs.hostCooldownUntil[k]>Date.now())];
 return !blocked.some(k=>{const rule=k.replace(/^www\./,"");return host===rule||host.endsWith("."+rule)});
}
export function requestInside(id:string){
 if(insideApp(id))window.dispatchEvent(new CustomEvent("dongbean:inside-app",{detail:id}));
}
