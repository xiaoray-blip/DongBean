import {categories,newCell,type Design,type World,type Kind,kinds,panels} from "./living";
import {parseCanvas22} from "./canvas22";
export const combos=["Ctrl+Space","Ctrl+Shift+Space","Alt+Q","Ctrl+Shift+P"];
export const modelModes={base:"主模型 · Qwen3.5 2B",lite:"轻量 · Qwen2.5 1.5B",auto:"自动分配 · 短问答优先轻量"};
export const modes={manual:"手动",book:"阅读时右侧放笔记",code:"编程时右侧放数据表"};
export type Profile22={goal:string;interests:string;level:string;environment:string;rule:keyof typeof modes;hidden:Kind[];combo:string;global:boolean;minimal:boolean;model:keyof typeof modelModes;favorites:string[]};
export function profile22(s=""):Profile22{
  const raw=s?JSON.parse(s):{};
  const prompt=(k:string)=>typeof raw?.[k]==="string"?raw[k].slice(0,220):"";
  return {goal:prompt("goal"),interests:prompt("interests"),level:prompt("level"),environment:prompt("environment"),
    rule:Object.hasOwn(modes,prompt("rule"))?raw.rule:"manual",combo:combos.includes(raw.combo)?raw.combo:combos[0],
    global:raw.global===true,minimal:raw.minimal===true,model:Object.hasOwn(modelModes,prompt("model"))?raw.model:"base",
    hidden:kinds.filter(k=>Array.isArray(raw.hidden)&&raw.hidden.includes(k)),
    favorites:Array.isArray(raw.favorites)?raw.favorites.filter((x:unknown)=>typeof x==="string"&&x.length<=120).slice(0,320):[]};
}
export const cleanProfile22=(s:string)=>JSON.stringify(profile22(s));
export function rule22(q:string){
  if(!/以后|每次|默认|总是/.test(q))return null;
  if(/取消|清空|忘掉/.test(q)&&/布局|默认|右侧|右边/.test(q))return "manual";
  if(/论文|阅读|文档/.test(q)&&/笔记|手记/.test(q)&&/右边|右侧|旁边/.test(q))return "book";
  if(/编程|写代码|开发/.test(q)&&/数据|表格/.test(q))return "code";
  return null;
}
export function tune22(d:Design,p:Profile22){
  const first=p.rule==="book"?"library":p.rule==="code"?"dev":null;
  const second=p.rule==="book"?"pad":"data";
  if(p.hidden?.length){
    const keep=d.cells.filter(c=>!p.hidden.includes(c.kind)||d.goal.includes(c.title)||categories.some(([k,re])=>c.kind===k&&re.test(d.goal)));
    if(keep.length)d={...d,cells:keep,steps:d.steps.filter(s=>!["dev","forge","data","record","pad"].includes(s)||keep.some(c=>c.kind===s))};
  }
  if(!first||!d.cells.some(c=>c.kind===first))return d;
  const a=d.cells.find(c=>c.kind===first)!,b=d.cells.find(c=>c.kind===second)??newCell(second);
  const cells=[{...a,size:8},{...b,size:4},...d.cells.filter(c=>c.id!==a.id&&c.id!==b.id)];
  return {...d,cells};
}
export function preferenceSummary(p:Profile22,w:World){
  const views=w.boards.slice(0,6).map(b=>parseCanvas22(b.design.canvas||"").kind);
  return [p.interests&&"兴趣 "+p.interests,p.level&&"经验 "+p.level,p.goal&&"目标 "+p.goal,
    p.environment&&"环境 "+p.environment,views.length?"已有布局 "+views.join(","):"",p.hidden.length?"尽量避免 "+p.hidden.map(k=>panels[k][0]).join(","):""].filter(Boolean).join("\n");
}
