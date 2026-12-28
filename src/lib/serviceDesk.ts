import { compareForCycle } from "./comparisonCycle";

export type DeskMode = "compare" | "study" | "media" | "create";
export type DeskAction = "success" | "reuse" | "undo" | "export" | "failed";
export const fileAccept = {
  compare: ".csv,.tsv",
  study: ".txt,.md,.markdown,.pdf,.docx,.pptx",
  media: ".mp4,.m4v,.webm,.mkv,.mov,.ogv,.mp3,.wav,.m4a,.oga,.ogg,.flac,.opus,.aac",
  create: ".dbtool.json"
};
export const demoTables: [string, string] = [
  "项目,数值,单位\n面粉,1,kg\n糖,200,g\n盐,10,g\n水,500,g",
  "项目,数值,单位\n糖,250,g\n面粉,1000,g\n油,80,g\n水,470,g"
];

const problems = {
  "missing-unit": "缺少单位",
  "unsupported-unit": "未知单位",
  "different-dimensions": "单位不兼容",
  "invalid-number": "检查数值",
  "duplicate-key": "重名项目",
  "missing-key": "单侧缺失"
};
type Entry = { value:string; unit:string };
const display = (rows:Entry[]) => rows.map(x=>x.value + (x.unit ? " " + x.unit : "")).join(" / ");
// Keep identifiers, source lines and exact-decimal units from the same engine
// used by the human cycle. Only unitless two-column files get literal comparison.
export function compareTables(left:string, right:string) {
  return presentComparison(compareForCycle(left, right, "units"));
}
type Matched=ReturnType<typeof compareForCycle>;
export type ComparedRow=ReturnType<typeof formatComparison>;
export function presentComparison(result:Matched) {
  const literal = result.headers.left.columns.length===2 && result.headers.right.columns.length===2;
  const rows = result.rows.map(row=>formatComparison(row,literal));
  return summarizeComparison(rows,literal,result.stats.converted);
}
export function formatComparison(row:Matched["rows"][number],literal:boolean){
    const a=display(row.left), b=display(row.right);
    const raw=literal && row.reason==="missing-unit";
    const status=raw ? (a===b ? "equal" : "different") : row.status;
    let reason=row.reason?problems[row.reason]:"";
    if (status==="missing") reason=row.left.length ? "仅左表" : "仅右表";
    if (raw) reason=status==="equal"?"原值相同":"原值不同";
    if (row.normalized) {
      const {delta,unit}=row.normalized;
      reason=status==="equal" ? "相同" : (delta.startsWith("-")?"":"+")+delta+" "+unit;
    }
    return {
      name:row.key,a,b,status,reason,
      linesA:row.left.map(item=>item.line).join("、"),
      linesB:row.right.map(item=>item.line).join("、")
    };
}
export function summarizeComparison(rows:ComparedRow[],literal:boolean,converted:Matched["stats"]["converted"]){
  const changed=rows.filter(row=>row.status==="different").length;
  const equal=rows.filter(row=>row.status==="equal").length;
  return { rows,literal,changed,equal,review:rows.length-changed-equal,converted };
}

export type Comparison = ReturnType<typeof compareTables>;
function csvCell(value:string){
  // A unit or a computed positive delta can begin with spreadsheet syntax.
  const text=/^[=+@-]/.test(value.normalize("NFKC").trimStart()) ? "'"+value : value;
  return '"'+text.replace(/"/g,'""')+'"';
}
export function comparisonFile(result:Comparison, onlyChanges:boolean) {
  const data=result.rows.filter(row=>!onlyChanges || row.status!=="equal")
    .map(row=>[row.name,row.a,row.b,row.reason,row.linesA,row.linesB]);
  const columns=["项目","左表","右表","变化或说明","左表行号","右表行号"];
  return "\uFEFF"+[columns,...data].map(fields=>fields.map(csvCell).join(",")).join("\r\n");
}

export const studyExample="光从哪里来？\n\n太阳持续发出光。月亮自身并不发出我们看见的月光，它把太阳的光反射向地球。\n\n月球绕地球运行。我们从地球上看到的、被太阳照亮的月面比例不断改变，于是有了不同的月相。月相的变化与地球的影子无关。\n\n月食期间，地球运行到太阳与月球之间，太阳光被地球遮挡。月球进入地球的影子，亮度和颜色会发生变化。";
export function readPassages(text:string){
  const cleaned=text.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trim();
  if (!cleaned || /\0/.test(cleaned)) throw Error("没有可读文字，请换一份文本资料。");
  const paragraphs=cleaned.split(/\n+/).map(x=>x.trim()).filter(Boolean);
  const blocks:string[]=[];
  for(const p of paragraphs){
    if (p.length<=740) blocks.push(p);
    else {
      // Slice by code points, avoiding dangling surrogate pairs.
      const points=Array.from(p);
      for(let i=0;i<points.length;i+=710) blocks.push(points.slice(i,i+710).join(""));
    }
    if(blocks.length>4500) throw Error("资料段落过多，请分成几份导入。");
  }
  return blocks;
}

export type Card = { front:string; key:string; excerpt:string };
export function makeCard(quote:string, key:string):Card{
  const excerpt=quote.trim(),answer=key.trim();
  if(!excerpt || !answer || !excerpt.includes(answer)) throw Error("请在摘录中选择一个要记住的词。");
  if(answer.length>64 || !/[\p{L}\p{N}]/u.test(answer) || !/[\p{L}\p{N}]/u.test(excerpt.split(answer).join("")))
    throw Error("请选一个短词，保留足够的上下文。");
  return {front:excerpt.split(answer).join("____"), key:answer, excerpt};
}
export function correctRecall(guess:string,key:string){
  const normalize=(text:string)=>text.normalize("NFKC").trim();
  return !!normalize(guess) && normalize(guess)===normalize(key);
}
export function exportReading(notes:string, cards:Card[]){
  return ["阅读笔记",notes.trim(),...cards.map((c,i)=>"练习 "+(i+1)+"\n"+c.front),
    ...(cards.length?["参考答案\n"+cards.map((c,i)=>(i+1)+". "+c.key).join("\n")]:[])].filter(Boolean).join("\n\n");
}

export function toClock(n:number) {
  const ms=Math.round(Math.max(0,Number.isFinite(n)?n:0)*1000);
  return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,"0")).join(":")+"."+String(ms%1000).padStart(3,"0");
}
export function validSelection(start:number,end:number){
  return [start,end].every(Number.isFinite)&&start>=0&&end<=360000&&
    Math.round(end*1000)-Math.round(start*1000)>=100;
}
export function clipNotes(start:number,end:number,content:string) {
  if(!validSelection(start,end))throw Error("结束位置应至少比起点晚 0.1 秒。");
  const caption=(content.trim()||"我的片段").replace(/[\r\n]+/g," ").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  return "WEBVTT\n\n"+toClock(start)+" --> "+toClock(end)+"\n"+caption+"\n";
}

// Imported tool files can select known recipes and edit fixed parameters only.
// No programs, templates, runtime paths, data rows, or URLs are deserialized.
export const recipes={
  list:{name:"整理清单",count:0},
  stats:{name:"数据速览",count:0},
  csv:{name:"清理表格",count:0},
  budget:{name:"收支记账",count:1},
  unit:{name:"单位换算",count:2}
};
export type Recipe=keyof typeof recipes;
export type DeskMethod=Recipe|"changes"|"all"|"recall"|"excerpt";

// Prefer the opened tool's own definition. A preference can never restore
// previous inputs, names, document excerpts, paths or fixed parameters.
export function preferredMethod(mode:DeskMode,method?:string,hasFile=false):DeskMethod|undefined{
  if(!method)return;
  if(mode==="create"&&!hasFile&&Object.hasOwn(recipes,method))return method as Recipe;
  if(mode==="compare"&&(method==="changes"||method==="all"))return method;
  if(mode==="study"&&(method==="recall"||method==="excerpt"))return method;
}
export const cleaningSteps=["trim","compact","unique","sort","number"] as const;
export type CleanStep=typeof cleaningSteps[number];
export function isRuleSet(raw:unknown):raw is CleanStep[]{
  return Array.isArray(raw)&&raw.length>0&&raw.length<=cleaningSteps.length&&
    new Set(raw).size===raw.length&&raw.every(s=>cleaningSteps.includes(s));
}
export type ToolCard={v:1|2;recipe:Recipe;name:string;params:string[];numbered:boolean;rules?:CleanStep[]};
export function decodeCard(source:string):ToolCard {
  if(source.length>16384)throw Error("工具文件超过 16 KB。");
  let value:unknown;
  try{value=JSON.parse(source)}catch{throw Error("请选择由这里导出的工具文件。")}
  const invalid=()=>Error("工具结构不正确，请选择咚豆导出的工具文件。");
  if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();
  const {v,recipe,name,params,numbered,rules}=value as ToolCard;
  const customized=v===2&&recipe==="list"&&isRuleSet(rules)&&rules.includes("number")===numbered;
  if((v!==1&&!customized) || Object.keys(value).length!==(customized?6:5) || typeof recipe!=="string"||!Object.hasOwn(recipes,recipe) ||
    typeof name!=="string" || !name.trim()||name.length>40 || /[\p{C}<>]/u.test(name)||
    typeof numbered!=="boolean"||!Array.isArray(params)||params.length!==recipes[recipe].count ||
    params.some(p=>typeof p!=="string"||p.length>24||!/^[\p{L}\d .-]+$/u.test(p)||!p.trim()))throw invalid();
  return {v,recipe,name:name.trim(),params,numbered,...(customized?{rules:cleaningSteps.filter(rule=>rules.includes(rule))}:{})};
}
export function presentOutput(output:string,numbered:boolean) {
  if(!output.trim())throw Error("没有有效内容，请补充输入。");
  if(output.length>=5000)throw Error("结果过长，请分批处理，避免遗漏。");
  return numbered ? output.split(/\r?\n/).map((line,i)=>(i+1)+". "+line).join("\n") : output;
}
