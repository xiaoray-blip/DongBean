// A scene only references user-owned boards. Capabilities, URLs and tool bodies
// remain in their respective registries and never travel as display preferences.
export type Scene36={
  version:1; current:string; focus:string; tone:"lake"|"linen"|"ink"; scale:number;
  locked:string[]; favorites:string[]; motion:boolean; start:"desk"|"last"|"room"|"schedule";
  dock:boolean; first:boolean; dense:boolean; cursors:Record<string,number>
};
export const initialScene36=():Scene36=>({version:1,current:"",focus:"",tone:"lake",scale:1,
  locked:[],favorites:[],motion:true,start:"last",dock:true,first:true,dense:false,cursors:{}});
function key(s:unknown){
  if(typeof s!=="string"||!/^[a-zA-Z0-9_-]{1,86}$/.test(s)||Object.hasOwn(Object.prototype,s))throw Error("无效的工作现场引用。");
  return s;
}
function list(s:unknown){
  if(s===undefined)return [];
  if(!Array.isArray(s)||s.length>120)throw Error("固定项目过多。");
  return Array.from(new Set(s.map(key)));
}
export function readScene36(raw:unknown):Scene36{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("请先选择一个工作现场。");
  const x=raw as Omit<Scene36,"start"> & { start?:unknown };
  if(x.version!==1)throw Error("不支持的工作现场版本。");
  const cursors:Record<string,number>={};
  for(const [id,n] of Object.entries(x.cursors??{}).slice(-100)){
    if(Number.isSafeInteger(n)&&n>=0&&n<10000000)cursors[key(id)]=n;
  }
  return {version:1,current:x.current?key(x.current):"",focus:x.focus?key(x.focus):"",
    tone:x.tone==="ink"||x.tone==="linen"?x.tone:"lake",scale:[.9,1,1.15,1.3].includes(x.scale)?x.scale:1,
    locked:list(x.locked),favorites:list(x.favorites),motion:x.motion!==false,dense:x.dense===true,
    start:x.start==="browse"?"desk":x.start==="desk"||x.start==="schedule"||x.start==="room"?x.start:"last",
    first:x.first!==false,dock:x.dock!==false,cursors};
}
