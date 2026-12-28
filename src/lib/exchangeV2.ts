import {actions,boardFrom,newCell,panels,type Board,type Design,type Kind,type Action} from "./living";
import {canvasModes22,parseCanvas22,type CanvasKind22} from "./canvas22";

const format="dongbean.layout/1";
const styles=["pine","ink","clay"];
const needsCell:Action[]=["dev","forge","data","record","pad"];
export const templateLimit=32000;
export type TemplateV2={
  format:typeof format;
  mode:CanvasKind22;
  style:Design["style"];
  cells:{kind:Kind;size:number;height:number}[];
  steps:Action[];
};
function ensure(ok:unknown,message:string):asserts ok{if(!ok)throw Error(message)}
function fields(raw:unknown,keys:string[]):asserts raw is Record<string,unknown>{
  ensure(raw&&typeof raw==="object"&&!Array.isArray(raw)&&Object.keys(raw).length===keys.length&&
    keys.every(k=>Object.hasOwn(raw,k)),"模板字段有缺失或包含不支持的内容。");
}
function known<T extends object>(dict:T,key:unknown):key is keyof T{
  return typeof key==="string"&&Object.hasOwn(dict,key);
}
// Templates contain only fixed tokens and integers. Rebuild the object rather than
// retaining anything from a source workspace, including its IDs, names and workflow inputs.
export function readTemplateV2(text:string):TemplateV2{
  ensure(typeof text==="string"&&text.length<=templateLimit,"模板文本最多 3.2 万字。");
  const input=text.replace(/^\uFEFF/,"");
  let raw:unknown;
  try{raw=JSON.parse(input)}catch{throw Error("请粘贴咚豆导出的完整 JSON 空白模板。")}
  fields(raw,["format","mode","style","cells","steps"]);
  ensure(raw.format===format&&known(canvasModes22,raw.mode),"模板版本或视图不支持。");
  ensure(typeof raw.style==="string"&&styles.includes(raw.style),"模板配色不支持。");
  ensure(Array.isArray(raw.cells)&&raw.cells.length>=1&&raw.cells.length<=160,"请保留 1 到 160 个面板。");
  const cells=raw.cells.map(c=>{
    fields(c,["kind","size","height"]);
    ensure(known(panels,c.kind),"存在未知的组件。");
    ensure(typeof c.size==="number"&&[4,6,8,12].includes(c.size)&&typeof c.height==="number"&&
      Number.isInteger(c.height)&&c.height>=240&&c.height<=960,"面板尺寸无效。");
    return {kind:c.kind,size:c.size,height:c.height};
  });
  ensure(Array.isArray(raw.steps)&&raw.steps.length<=16,"空白模板最多包含 16 个步骤。");
  const steps=raw.steps.map(op=>{
    ensure(known(actions,op),"存在未知的步骤。");
    ensure(!needsCell.includes(op)||cells.some(c=>c.kind===op),"有步骤缺少对应面板，请先调整流程或只分享布局。");
    return op;
  });
  ensure(steps.filter(op=>op==="summarize").length<=8,"本机模型步骤超过 8 项。");
  // Valid tokens contain no whitespace or escapes. Reject duplicate keys and alternate encodings.
  ensure(input.replace(/[ \t\n\r]/g,"")===JSON.stringify(raw),"请使用原始模板格式，避免重名字段及转义内容。");
  return {format,mode:raw.mode,style:raw.style as Design["style"],cells,steps};
}
export function templateTextV2(board:Board,withSteps=false):string{
  const {canvas,style,cells,steps}=board.design;
  const safe={format,mode:parseCanvas22(canvas||"").kind,style,
    cells:cells.map(({kind,size,height})=>({kind,size,height})),steps:withSteps?steps:[]};
  return JSON.stringify(readTemplateV2(JSON.stringify(safe)),null,2);
}
export function templateBoardV2(text:string,keepSteps=false):Board{
  const template=readTemplateV2(text);
  const cells=template.cells.map(c=>({...newCell(c.kind),size:c.size,height:c.height}));
  const canvas=JSON.stringify({...parseCanvas22(""),kind:template.mode});
  return boardFrom({title:cells[0].title+" · 新空间",goal:"",label:"空白模板",cells,canvas,
    steps:keepSteps?template.steps:[],style:template.style,at:Date.now()});
}
export function warningsV2(template:TemplateV2){
  const has=(kind:Kind)=>template.cells.some(c=>c.kind===kind);
  const rows=["不会自动运行流程、连接网页或安装程序。模板不携带任何授权。"];
  if(has("web"))rows.push("网页地址已移除，试用时需要自行选择。");
  if(has("dev")||has("forge")||has("board")||has("records"))
    rows.push("开发、工具、画板与数据库组件会使用本机初始示例，原有程序与数据不随模板传递。");
  if(template.steps.length)rows.push("只保留动作顺序。执行条件、计时、循环、参与者与输入全部重置，运行前请重新配置。");
  if(template.steps.some(s=>s==="dev"||s==="forge"||s==="summarize"))
    rows.push("含需单独授权的本机计算或模型处理步骤，执行前请核对示例与输入。");
  if(template.steps.some(s=>["publish","pad","record","data","todos"].includes(s)))
    rows.push("执行后可能新增资源、写入笔记、覆盖清单或数据表。");
  return rows;
}
