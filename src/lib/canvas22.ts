export const canvasModes22 = {
  grid:"多窗分屏", single:"单页沉浸", float:"自由浮窗", plane:"无限画布",
  cards:"卡片", swipe:"上下刷动", desktop:"传统桌面"
} as const;
export type CanvasKind22=keyof typeof canvasModes22;
export type Rect22={x:number;y:number;w:number;h:number};
export type Camera22={x:number;y:number;zoom:number};
export type CanvasState22={
  version:1;
  kind:CanvasKind22;
  active:string;
  max:string;
  stack:string[];
  open:string[];
  windows:Record<string,Rect22>;
  plane:Record<string,Rect22>;
  camera:Camera22;
  pages:Record<string,number>;
  gridTop:number;
  cardsTop:number;
};
const blank=():CanvasState22=>({
  version:1,kind:"grid",active:"",max:"",stack:[],open:[],windows:{},plane:{},
  camera:{x:0,y:0,zoom:1},pages:{},gridTop:0,cardsTop:0
});
export const clamp22=(x:number,min:number,max:number)=>Math.max(min,Math.min(x,max));
const screen=(x:number)=>clamp22(x,-1e7,1e7);
const check=(ok:unknown)=>{if(!ok)throw Error("呈现方式或窗口位置无效。")};
function id(s:string){
  check(typeof s==="string"&&/^[a-z\d_-]{1,86}$/i.test(s)&&!Object.hasOwn(Object.prototype,s));
  return s;
}
function list(a:string[]){
  check(Array.isArray(a)&&a.length<=160&&new Set(a).size===a.length);
  return a.map(id);
}
function n(x:number,min:number,max:number){
  check(Number.isFinite(x)&&x>=min&&x<=max);
  return Math.round(x*1000)/1000;
}
function map<T>(raw:Record<string,T>,validate:(v:T)=>T){
  check(!!raw&&typeof raw==="object"&&!Array.isArray(raw)&&Object.keys(raw).length<=160);
  return Object.fromEntries(Object.entries(raw).map(([key,value])=>[id(key),validate(value)]));
}
const position=(v:number)=>n(v,-1e7,1e7);
const scroll=(v:number)=>n(v,0,5e7);
const rect=(r:Rect22)=>({x:position(r.x),y:position(r.y),w:n(r.w,1,4000),h:n(r.h,1,4000)});
export function parseCanvas22(value:string):CanvasState22{
  check(typeof value==="string"&&value.length<=160000);
  if(!value)return blank();
  const raw=JSON.parse(value) as CanvasState22;
  check(raw?.version===1&&typeof raw.kind==="string"&&Object.hasOwn(canvasModes22,raw.kind));
  return {
    version:1,kind:raw.kind,active:raw.active===""?"":id(raw.active),max:raw.max===""?"":id(raw.max),
    stack:list(raw.stack),open:list(raw.open),windows:map(raw.windows,rect),plane:map(raw.plane,rect),
    camera:{x:position(raw.camera.x),y:position(raw.camera.y),zoom:n(raw.camera.zoom,.08,3)},
    pages:map(raw.pages,scroll),gridTop:scroll(raw.gridTop),cardsTop:scroll(raw.cardsTop)
  };
}
export function cleanCanvas22(value:string):string{
  return value===""?"":JSON.stringify(parseCanvas22(value));
}
export function initialCanvas22(goal:string){
  const choose:[RegExp,CanvasKind22][]=[
    [/画布|无边界|思维导图/,"plane"],[/传统桌面|桌面图标|仿桌面/,"desktop"],
    [/浮窗|自由窗口|窗口叠放/,"float"],[/单页|沉浸|一次一[页个]/,"single"],
    [/上下刷|刷动|滑动切换|上下滑/,"swipe"],[/卡片|瀑布流/,"cards"]
  ];
  const kind=choose.find(([re])=>re.test(goal))?.[1];
  return kind?JSON.stringify({...blank(),kind}):"";
}
export function pruneCanvas22(state:CanvasState22,ids:string[]):CanvasState22{
  const ok=(s:string)=>ids.includes(s);
  function keep<T>(all:Record<string,T>){return Object.fromEntries(Object.entries(all).filter(([s])=>ok(s)))}
  return {...state,active:ok(state.active)?state.active:ids[0]||"",max:ok(state.max)?state.max:"",
    stack:state.stack.filter(ok),open:state.open.filter(ok),windows:keep(state.windows),plane:keep(state.plane),pages:keep(state.pages)};
}
export function contain22(box:Rect22,width:number,height:number):Rect22{
  const w=Math.min(width,clamp22(box.w,260,4000)),h=Math.min(height,clamp22(box.h,160,4000));
  return {x:clamp22(box.x,0,width-w),y:clamp22(box.y,0,height-h),w,h};
}
export function changeRect22(box:Rect22,dx:number,dy:number,resize:boolean):Rect22{
  return resize?{...box,w:clamp22(box.w+dx,260,4000),h:clamp22(box.h+dy,160,4000)}:
    {...box,x:screen(box.x+dx),y:screen(box.y+dy)};
}
export function shiftCamera22(c:Camera22,dx:number,dy:number):Camera22{
  return {...c,x:screen(c.x+dx),y:screen(c.y+dy)};
}
export function zoomCamera22(c:Camera22,factor:number,x:number,y:number):Camera22{
  const zoom=clamp22(c.zoom*factor,.08,3);
  return {zoom,x:screen(x-(x-c.x)*zoom/c.zoom),y:screen(y-(y-c.y)*zoom/c.zoom)};
}
export function fitCamera22(rects:Rect22[],width:number,height:number):Camera22{
  if(!rects.length)return {x:0,y:0,zoom:1};
  const left=Math.min(...rects.map(r=>r.x)),right=Math.max(...rects.map(r=>r.x+r.w));
  const top=Math.min(...rects.map(r=>r.y)),bottom=Math.max(...rects.map(r=>r.y+r.h));
  const zoom=clamp22(Math.min((width-32)/(right-left),(height-32)/(bottom-top)),.08,1);
  return {zoom,x:screen((width-(left+right)*zoom)/2),y:screen((height-(top+bottom)*zoom)/2)};
}
