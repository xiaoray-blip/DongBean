export const startTargets22={
  default:"沿用原启动设置",desktop:"桌面",minimal:"极简",quick:"快速操作",
  last:"上次空间",adaptive:"按习惯打开空间",browse:"浏览",play:"游戏",chat:"对话"
};
export const startStyles22={
  font:{inherit:"原字体",sans:"微软雅黑",serif:"宋体",mono:"等宽"},
  scale:{inherit:"原字号",small:"偏小",large:"偏大",larger:"大字"},
  density:{inherit:"标准",tight:"紧凑",open:"宽松"},
  motion:{inherit:"跟随原设置",still:"减少动态"},
  theme:{inherit:"随桌面",lake:"清湖",night:"夜色",linen:"暖沙"},
  ai:{manual:"只用规则",assist:"按需协助",auto:"主动建议"}
} as const;
type Preferences={[K in keyof typeof startStyles22]:keyof typeof startStyles22[K]};
export type StartRule22={from:string;until:string;min:number;max:number;target:string};
export type StartConfig22=Preferences&{v:1;target:string;rules:StartRule22[]};
export function defaultStart22():StartConfig22{
  return {v:1,target:"default",rules:[],font:"inherit",scale:"inherit",density:"inherit",motion:"inherit",theme:"inherit",ai:"assist"};
}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
function target(v:unknown){
  if(typeof v!=="string"||!/^[\da-z_-]{1,86}$/i.test(v)||Object.hasOwn(Object.prototype,v))throw Error("无效的启动目标。");
  return v;
}
function minute(v:unknown){
  if(typeof v!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))throw Error("请检查启动时段。");
  return v;
}
function pixels(v:unknown){
  if(typeof v!=="number"||!Number.isInteger(v)||v<0||v>32000)throw Error("请检查窗口宽度。");
  return v;
}
function parse(s:string){
  const result=defaultStart22();
  if(!s)return result;
  if(typeof s!=="string"||s.length>6000)throw Error("启动设置过长。");
  const raw:unknown=JSON.parse(s);
  if(!object(raw)||raw.v!==1||!Array.isArray(raw.rules)||raw.rules.length>12)throw Error("启动设置格式不正确。");
  result.target=target(raw.target);
  for(const k of Object.keys(startStyles22) as (keyof Preferences)[]){
    const val=raw[k];
    if(typeof val==="string"&&Object.hasOwn(startStyles22[k],val))Object.assign(result,{[k]:val});
  }
  for(const r of raw.rules){
    if(!object(r))throw Error("请检查启动条件。");
    const min=pixels(r.min),max=pixels(r.max);
    if(max&&min>max)throw Error("窗口宽度范围不正确。");
    result.rules.push({min,max,from:minute(r.from),until:minute(r.until),target:target(r.target)});
  }
  return result;
}
export function cleanStart22(s:string){return s?JSON.stringify(parse(s)):""}
export function readStart22(s:string):StartConfig22{
  try{return parse(s)}catch{return defaultStart22()}
}
// A fixed destination always takes priority over saved conditional rules.
// The width is measured in CSS pixels in this window. Never enumerate displays.
export function chooseStart22(value:string,now=new Date(),width=typeof window==="undefined"?1280:window.innerWidth):string{
  const cfg=readStart22(value);
  if(cfg.target!=="default")return cfg.target;
  const time=[now.getHours(),now.getMinutes()].map(n=>String(n).padStart(2,"0")).join(":");
  for(const {from,until,min,max,target} of cfg.rules){
    if(width<min||(max&&width>max))continue;
    if(from===until||(from<until?time>=from&&time<until:time>=from||time<until))return target;
  }
  return "default";
}
export function applyStyle22(value:string):()=>void{
  const html=document.documentElement, cfg=readStart22(value);
  const old=new Map<string,string|null>();
  for(const key of ["font","scale","density","theme","motion"] as const){
    const attr="data-start22-"+key;
    old.set(attr,html.getAttribute(attr));
    if(cfg[key]==="inherit")html.removeAttribute(attr);
    else html.setAttribute(attr,cfg[key]);
  }
  return ()=>{for(const [k,v] of old)if(v===null)html.removeAttribute(k);else html.setAttribute(k,v)};
}
