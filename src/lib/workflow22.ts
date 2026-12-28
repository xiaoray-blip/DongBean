import {actions,types,type Action,type Board} from "./living";

export const actors22={app:"应用",human:"我来核对",assistant:"本机伙伴",pair:"我和伙伴"};
export const gates22={always:"总是执行",contains:"包含文字",missing:"不含文字",empty:"没有输入",present:"有输入",greater:"首个数值大于",less:"首个数值小于",skip:"跳过此步"};
export const triggers22={now:"立即",delay:"等待一段时间",time:"指定时间",event:"等待新输入"};
export type Rule22={
  op:Action;actor:keyof typeof actors22;gate:keyof typeof gates22;match:string;
  repeat:number;trigger:keyof typeof triggers22;seconds:number;at:number;
  from:string;prompt:string;
};
export type Decision22={kind:"event"|"review";title:string;input:string;hint:string;prompt:string};
export type Hooks22={
  authorized?:boolean;
  ask?:(system:string,text:string,privateMode:boolean,signal:AbortSignal)=>Promise<string>;
  decide?:(data:Decision22,signal:AbortSignal)=>Promise<string>;
  trace?:(line:string)=>void;
};
export const defaultRule22=(op:Action):Rule22=>({
  op,actor:"app",gate:"always",match:"",repeat:1,trigger:"now",seconds:3,at:0,from:"previous",prompt:""
});
function must(ok:unknown):asserts ok{
  if(!ok)throw Error("流程配置无效，请核对条件、参与者、时间和次数。");
}
function parse(value:string):Rule22[]{
  must(typeof value==="string"&&value.length<=24000);
  const v=JSON.parse(value);
  must(v?.version===1&&Array.isArray(v.rules)&&v.rules.length<=16);
  return v.rules.map((r:Rule22)=>{
    must(r&&types.includes(r.op)&&typeof r.actor==="string"&&Object.hasOwn(actors22,r.actor)
      &&typeof r.gate==="string"&&Object.hasOwn(gates22,r.gate)
      &&typeof r.trigger==="string"&&Object.hasOwn(triggers22,r.trigger));
    must(typeof r.match==="string"&&r.match.length<=100&&typeof r.prompt==="string"&&r.prompt.length<=360);
    must(Number.isInteger(r.repeat)&&r.repeat>=1&&r.repeat<=8&&Number.isInteger(r.seconds)&&r.seconds>=1&&r.seconds<=3600);
    must(Number.isSafeInteger(r.at)&&r.at>=0&&r.at<=8640000000000000);
    must(typeof r.from==="string"&&/^[a-zA-Z0-9_-]{1,100}$/.test(r.from));
    const {op,actor,gate,match,repeat,trigger,seconds,at,from,prompt}=r;
    return {op,actor,gate,match,repeat,trigger,seconds,at,from,prompt};
  });
}
export function cleanAutomation22(value:string){
  if(value==="")return "";
  return JSON.stringify({version:1,rules:parse(value)});
}
export const packAutomation22=(rules:Rule22[])=>cleanAutomation22(JSON.stringify({version:1,rules}));
export function rules22(b:Board){
  const steps=b.design.steps;
  if(!b.design.automation)return steps.map(defaultRule22);
  const rules=parse(b.design.automation);
  if(steps.length!==rules.length||rules.some((r,i)=>r.op!==steps[i]))throw Error("步骤与设置不一致，请重置步骤设置再执行。");
  return rules;
}
export function accepts22(r:Rule22,text:string):boolean{
  const argument=r.match.trim();
  switch(r.gate){
    case "always":return true;
    case "skip":return false;
    case "empty":return !text.trim();
    case "present":return !!text.trim();
    case "contains":case "missing":
      if(!argument)throw Error("请填写条件文字。");
      return text.includes(argument)===(r.gate==="contains");
    case "greater":case "less":{
      if(!argument||!Number.isFinite(Number(argument)))throw Error("请填写条件数值。");
      const value=text.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i)?.[0];
      return value!==undefined&&Number.isFinite(Number(value))&&
        (r.gate==="greater"?Number(value)>Number(argument):Number(value)<Number(argument));
    }
  }
}
export const needsAuthorization22=(rules:Rule22[])=>rules.some(r=>
  ["dev","forge","summarize"].includes(r.op)||r.actor==="assistant"||r.actor==="pair"||r.trigger!=="now"||r.repeat>1);
export function runLabel22(r:Rule22,index:number){
  return (index+1)+" "+actions[r.op]+" · "+actors22[r.actor];
}
export function sleep22(ms:number,signal:AbortSignal):Promise<void>{
  signal.throwIfAborted();
  if(!Number.isFinite(ms)||ms<0||ms>86400000)throw Error("请选择未来 24 小时内的时间。");
  return new Promise((resolve,reject)=>{
    const cancel=()=>{clearTimeout(timer);reject(Error("已停止等待。"))};
    const timer=setTimeout(()=>{signal.removeEventListener("abort",cancel);resolve()},ms);
    signal.addEventListener("abort",cancel,{once:true});
  });
}
export function verifyRun22(rules:Rule22[],hooks:Hooks22){
  if(!rules.length||rules.length>16||rules.some(r=>!types.includes(r.op)))throw Error("请选择 1 至 16 个有效步骤。");
  if(rules.reduce((total,r)=>total+r.repeat,0)>40)throw Error("一轮最多执行 40 次，请减少重复次数。");
  const calls=rules.reduce((n,r)=>n+r.repeat*(Number(r.op==="summarize")+Number(r.actor==="assistant"||r.actor==="pair")),0);
  if(calls>8)throw Error("一轮最多调用 8 次本机模型。");
  if(needsAuthorization22(rules)&&!hooks.authorized)throw Error("本次流程需要重新核对并授权。");
  for(const r of rules){
    accepts22(r,"");
    if(r.trigger==="time"&&(r.at<=Date.now()||r.at-Date.now()>86400000))throw Error("请选择未来 24 小时内的时间。");
  }
}
