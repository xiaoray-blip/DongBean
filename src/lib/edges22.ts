// This file is also used at the migration boundary. Only known in-app
// destinations can be stored. No user callbacks, selectors, URLs or shortcuts.
export const destinations22 = {
  resources:["资源库","book"], quick:["快速操作","star"], chat:["伙伴","talk"],
  apps:["应用","grid"], list:["我的空间","split"], plans:["工作流","list"],
  home:["桌面","home"], new:["创造","add"], personal:["个性化","palette"], settings:["环境设置","tune"]
} as const;
export type Destination22=keyof typeof destinations22;
export const sides22={left:"左边",top:"上边",right:"右边",bottom:"下边"} as const;
export type Side22=keyof typeof sides22;
export const anchors22={
  library:"左下入口",center:"中间入口",partner:"右下入口",
  west:"左侧感应",north:"上侧感应",east:"右侧感应",south:"下侧感应"
} as const;
export type Anchor22=keyof typeof anchors22;
export const ids22=Object.keys(anchors22) as Anchor22[];
export const directions22=Object.keys(sides22) as Side22[];
export type Trigger22={side:Side22;at:number;action:Destination22;pin:boolean;enabled:boolean};
export type EdgesConfig22={v:1;enabled:boolean;delay:number;items:Record<Anchor22,Trigger22>};
const trigger=(side:Side22,at:number,action:Destination22):Trigger22=>({side,at,action,pin:false,enabled:true});
export const defaultEdges22=():EdgesConfig22=>({
  v:1,enabled:true,delay:125,items:{
    library:trigger("bottom",4,"resources"),
    center:trigger("bottom",50,"quick"),
    partner:trigger("bottom",96,"chat"),
    west:trigger("left",50,"resources"),north:trigger("top",50,"list"),
    east:trigger("right",50,"chat"),south:trigger("bottom",72,"apps")
  }
});
const bound=(x:number,a:number,b:number)=>Math.max(a,Math.min(x,b));
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export function readEdges22(s:string):EdgesConfig22{
  const d=defaultEdges22();
  if(!s)return d;
  if(typeof s!=="string"||s.length>4000)throw Error("边缘设置过长。");
  const raw=JSON.parse(s);
  if(!object(raw)||raw.v!==1||!object(raw.items))throw Error("边缘设置版本不支持。");
  d.enabled=raw.enabled===true;
  if(typeof raw.delay==="number"&&[0,125,260,450].includes(raw.delay))d.delay=raw.delay;
  for(const id of ids22){
    const row=raw.items[id];
    if(!object(row))continue;
    const item=d.items[id];
    if(typeof row.side==="string"&&Object.hasOwn(sides22,row.side))item.side=row.side as Side22;
    if(typeof row.action==="string"&&Object.hasOwn(destinations22,row.action))item.action=row.action as Destination22;
    if(typeof row.at==="number"&&Number.isFinite(row.at))item.at=bound(Math.round(row.at),1,99);
    item.pin=row.pin===true;
    item.enabled=row.enabled===true;
  }
  return d;
}
export function cleanEdges22(s:string):string{
  return s?JSON.stringify(readEdges22(s)):"";
}
export function snap22(point:{x:number;y:number},width:number,height:number){
  const {x,y}=point;
  const d={left:x,right:width-x,top:y,bottom:height-y};
  const side=directions22.reduce((a,b)=>d[a]<d[b]?a:b);
  return {side,at:bound(Math.round(100*(side==="bottom"||side==="top"?x/width:y/height)),1,99)};
}
// Compute non-overlapping centres after resize or a drag. Keep original percentages
// unchanged so growing the window restores the chosen placement.
export function positions22(cfg:EdgesConfig22,width:number,height:number){
  const result:Partial<Record<Anchor22,number>>={};
  for(const side of directions22){
    const list=ids22.filter(id=>cfg.items[id].enabled&&cfg.items[id].side===side).sort((a,b)=>cfg.items[a].at-cfg.items[b].at);
    const size=side==="bottom"||side==="top"?width:height;
    const pad=Math.min(side==="bottom"||side==="top"?32:60,size/5);
    const step=Math.min(64,(size-pad*2)/Math.max(1,list.length-1));
    let low=pad;
    list.forEach((id,i)=>{
      const pos=bound(Math.round(cfg.items[id].at*size/100),low,size-pad-step*(list.length-i-1));
      result[id]=pos;
      low=pos+step;
    });
  }
  return result;
}
