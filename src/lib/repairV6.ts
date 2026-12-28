import type {App} from "./softwareV4";

// Fault reports are a finite vocabulary. Never include arguments, outputs,
// exception messages, model strings or private state in a diagnostic.
type Test=App["tests"][number];
type Step=App["steps"][number];
const recommendations={
  empty:"空项或空白行。转换类型前逐项检查去除两端空白后的空串，不能把空值当成数字零。",
  overflow:"有限输入在运算后溢出。检查每个最终运算值是否有限，不能只检查原始输入。",
  nan:"非数字被转成 NaN，或被错误地接受。严格检查完整字段，不能只解析可读的前缀。",
  negative:"负号边界未按规则处理。区分负数、正数与零。",
  zero:"零值边界失败。确认允许零还是要求严格大于零。",
  columns:"字段数量发生改变。保留分隔符及空字段，核对每项的顺序。",
  exception:"隔离执行报错或超过限额。检查无效输入、边界、返回类型和循环终止条件。",
  unstable:"同一个输入重复执行的结果不一致。只使用确定性计算。",
  state:"私有状态与预期不符。保留原先状态步骤及顺序。",
  trim:"结果含额外的空白或空行，检查首尾空格和换行。",
  casing:"仅大小写不同，核对需保留或变换的大小写。",
  order:"输出行数相同但行顺序不同，检查排序与保序要求。",
  duplicates:"输出含重复行，核对去重及保序要求。",
  numeric:"数值结果有误，保留小数，核对公式、单位、运算顺序及精度。",
  format:"输出格式不匹配，检查分隔、标签、精度和附加说明。",
  mismatch:"实际文本与预期不一致，请重新检查要求与处理顺序。",
  structure:"步骤或函数结构不合法，只能用已授权模块和纯计算。",
  repeated:"上轮候选完全重复，改用不同实现，优先保护已经通过的用例。"
};
export type Fault=keyof typeof recommendations;
export type Issue={index:number;kind:"regression"|"new"|"probe";faults:Fault[]};
export type Report={pass:boolean;passed:number;total:number;issues:Issue[]};
export type Round={strategy:string;passed:number;total:number;faults:Fault[];regressions:number;probes:number;repeated?:boolean};
export type Policy={attempts?:number;textRecovery?:boolean;monitor?:(round:Round)=>void;prior?:Round[];
  seed?:Step[];remember?:(steps:Step[])=>void;validation?:(probes:Test[])=>void};
export const advice=(faults:Fault[])=>[...new Set(faults)].filter(x=>Object.hasOwn(recommendations,x)).map(x=>recommendations[x]).slice(0,7).join("\n");
const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const finite=(x:string)=>decimal.test(x.trim())&&Number.isFinite(Number(x));
const pieces=(s:string)=>s.split(/[,;，\t\n]/).map(v=>v.trim());
export function classify(test:Test,actual:{text:string;state:string}):Fault[]{
  const bad=new Set<Fault>();
  const {text,state}=actual;
  if(state!==(test.expectedState??""))bad.add("state");
  if(text===test.expected)return [...bad];
  const input=pieces(test.input),out=pieces(text),expected=pieces(test.expected);
  if(input.some(v=>!v))bad.add("empty");
  if(out.some(v=>/^[+-]?Infinity$/i.test(v))||input.some(v=>finite(v)&&Math.abs(Number(v))>1e290))bad.add("overflow");
  if(out.some(v=>/^NaN$/i.test(v))||input.some(v=>v&&!finite(v))&&input.some(finite)&&out.every(finite))bad.add("nan");
  if(input.some(v=>finite(v)&&Number(v)<0))bad.add("negative");
  if(input.some(v=>finite(v)&&Number(v)===0))bad.add("zero");
  if(out.length!==expected.length&&expected.length>1)bad.add("columns");
  if(text.trim()===test.expected.trim())bad.add("trim");
  else if(text.toUpperCase()===test.expected.toUpperCase())bad.add("casing");
  const lines=text.split("\n");
  if(lines.length>1&&lines.slice().sort().join("\n")===test.expected.split("\n").sort().join("\n"))bad.add("order");
  if(lines.length!==new Set(lines).size&&[...new Set(lines)].join("\n")===test.expected)bad.add("duplicates");
  if(out.every(finite)&&expected.every(finite)){
    bad.add(out.length===expected.length&&out.every((v,i)=>Number(v)===Number(expected[i]))?"format":"numeric");
  }
  return bad.size?[...bad]:["mismatch"];
}
export function round(strategy:string,report:Report,probes=0):Round{
  return {strategy,passed:report.passed,total:report.total,
    faults:[...new Set(report.issues.flatMap(issue=>issue.faults))],
    regressions:report.issues.filter(issue=>issue.kind==="regression").length,probes};
}

// Small repair operators are selected by behavior, not the application name,
// constants, test inputs or version. The candidate remains untrusted QuickJS.
// A rejection literal must already be explicitly named in the request.
export function numericContract(old:App|null,goal:string,tests:Test[]){
  if(!old||old.stateful||old.steps.length!==1||old.steps[0].kind!=="js")return;
  const invalid=goal.match(/(?:返回|输出|return)\s*(?:整个|固定|字符串|文本|\s)*[“「"‘']([^"'\n“”「」‘’]{1,32})[”」"’']/i)?.[1];
  if(!invalid||!tests.some(t=>t.expected===invalid)||!tests.some(t=>t.expected!==invalid))return;
  const valid=tests.filter(t=>t.expected!==invalid);
  const rejected=tests.filter(t=>t.expected===invalid);
  const separators=[",",";","，","\t","\n"];
  // Fixed-width numeric records may produce one scalar (ratios, rates,
  // areas…). Require explicit arity AND independent examples of missing or
  // extra columns. A sample of pairs alone must not constrain a list reducer.
  const stated=goal.match(/(?:恰好|必须有|固定|仅有|正好|exactly)\s*([2-8两二三四五六七八])\s*(?:个)?(?:字段|列|项|数(?:字)?|fields|values|numbers)/i)?.[1];
  const width=stated?(Number(stated)||"零一二三四五六七八".indexOf(stated.replace("两","二"))):0;
  const scalar=width>=2&&valid.length>=2&&valid.every(t=>finite(t.expected))&&
    separators.find(mark=>valid.every(t=>t.input.split(mark).length===width&&t.input.split(mark).every(finite))
      &&rejected.some(t=>t.input.split(mark).length!==width&&t.input.split(mark).every(finite)));
  const arity=scalar?width:0;
  const sep=scalar||separators.find(mark=>valid.some(v=>v.input.includes(mark)&&v.expected.includes(mark)));
  // Single input, single numeric output. Only infer a guard for an explicit
  // request to preserve the formula and reject exceptions and non-finite
  // results. In particular, one example does not imply a scalar contract.
  if(!sep&&!width&&!finite(invalid)&&valid.every(t=>finite(t.input)&&finite(t.expected))&&
    /保留|保持|preserv|unchanged/i.test(goal)&&/异常|exception|catch/i.test(goal)&&
    /非有限|溢出|无穷|non.?finite|overflow/i.test(goal)&&
    !/分隔|批量|每一项|列表|数组|batch|delimit|list|array/i.test(goal)){
    const stop=JSON.stringify(invalid);
    const code=[
      "try {","const value=(function(input){",old.steps[0].code,"})(input);",
      'if((typeof value!=="string"&&typeof value!=="number")||!String(value).trim()||!Number.isFinite(Number(value)))return '+stop+";",
      "return value;","} catch {return "+stop+";}"
    ].join("\n");
    return {code,probes:[] as Test[],sep:"",invalid,checkResult:true,zero:false,arity:1};
  }
  if(!sep||!valid.every(t=>{
    const before=t.input.split(sep),after=t.expected.split(sep);
    return before.every(finite)&&after.every(finite)&&(arity?before.length===arity&&after.length===1:before.length===after.length);
  }))return;
  const has=(pred:(s:string)=>boolean)=>rejected.some(t=>t.input.split(sep).some(pred));
  const negative=has(v=>finite(v)&&Number(v)<0)&&!valid.some(t=>t.input.split(sep).some(v=>Number(v)<0));
  const zero=has(v=>finite(v)&&Number(v)===0)&&!valid.some(t=>t.input.split(sep).some(v=>Number(v)===0))&&/正数|大于零|positive|非零/.test(goal);
  const rejectEmpty=has(v=>!v.trim());
  const rejectText=has(v=>!!v.trim()&&!finite(v));
  const checkResult=has(v=>finite(v)&&Math.abs(Number(v))>=1e290)||/有限|溢出|finite|overflow/i.test(goal);
  if(!arity&&!negative&&!zero&&!rejectEmpty&&!rejectText&&!checkResult)return;
  const rules=[
    ...(rejectEmpty?["!s"]:[]),
    ...(rejectText?["!"+decimal.toString()+".test(s)","!Number.isFinite(Number(s))"]:[]),
    ...(negative?["Number(s)<0"]:[]),...(zero?["Number(s)===0"]:[])
  ];
  const lit=JSON.stringify(sep),stop=JSON.stringify(invalid);
  const code=[
    "const fields=input.split("+lit+").map(x=>x.trim());",
    ...(arity?["if(fields.length!=="+arity+")return "+stop+";"]:[]),
    ...(rules.length?["if(fields.some(s=>"+rules.join("||")+"))return "+stop+";"]:[]),
    "const value=(function(input){",old.steps[0].code,"})(fields.join("+lit+"));",
    ...(checkResult?["if(String(value).split("+lit+").some(x=>!x.trim()||!Number.isFinite(Number(x))))return "+stop+";"]:[]),
    "return value;"
  ].join("\n");
  const mutants:string[][]=[];
  if(rejectEmpty)mutants.push(["7.25","   ","4"],["","8.5"],["0.1",""]);
  if(rejectText)mutants.push(["7.125","2x"],[".5","NaN"],["Infinity","1.25"]);
  if(negative)mutants.push(["0.25","-0.0025"]);
  if(zero)mutants.push(["2","0"]);
  if(arity){
    for(const row of mutants)while(row.length<arity)row.push("3.25");
    mutants.push(Array(arity-1).fill("6.5"),Array(arity+1).fill("2.4"));
  }
  const probes=mutants.map(row=>({input:row.join(sep),expected:invalid})).filter(t=>!tests.some(x=>x.input===t.input));
  // Induce an independent overflow example by testing the installed program
  // on exponential magnitudes. No scale or conversion is assumed.
  return {code,probes,sep,invalid,checkResult,zero,arity};
}

// A fresh numeric program may apply Number.isFinite to the strings from
// split() before converting them. A narrow correction is possible without
// inferring the formula, constants, separator or error text from test answers.
// The candidate stays untrusted and runs only in the existing QuickJS guest.
export function positiveFields(goal:string,tests:Test[]){
  if(!/有限.{0,6}正数|正数.{0,6}有限/.test(goal)||/非负|允许零|允许负|允许为空|非正数/.test(goal))return;
  const width=goal.match(/(?:恰有|恰好|必须有|固定|仅有|正好)\s*([2-8两二三四五六七八])\s*个?(?:字段|列|项|数)/)?.[1];
  const sep=goal.includes("英文逗号")?",":goal.includes("英文分号")?";":undefined;
  const literal=goal.match(/(?:返回|输出)\s*(?:字符串|文本)?\s*[“「"‘']([^"'\n“”「」‘’]{1,32})[”」"’']/)?.[1];
  if(!width||!sep||!literal||finite(literal)||goal.includes("英文逗号")&&goal.includes("英文分号"))return;
  const n=Number(width)||"零一二三四五六七八".indexOf(width.replace("两","二"));
  const numeric=tests.filter(t=>t.expected!==literal),invalid=tests.filter(t=>t.expected===literal);
  const conforms=(s:string)=>{
    const row=s.split(sep);
    return row.length===n&&row.every(x=>finite(x)&&Number(x)>0);
  };
  if(numeric.length<2||!invalid.some(t=>!conforms(t.input))||
     !numeric.every(t=>conforms(t.input)&&finite(t.expected.replace(/%$/,""))))return;
  const valid=Array<string>(n).fill("2.25");
  const cases=[valid.slice(1),[...valid,"1.5"],...["","0","-0.01","NaN","3.4x","1e999","0x10"]
    .map((v,i)=>valid.map((x,j)=>i%n===j?v:x))];
  const probes=cases.map(row=>({input:row.join(sep),expected:literal})).filter(p=>!tests.some(t=>t.input===p.input));
  function repair(steps:Step[]):Step[]|undefined{
    if(steps.length!==1||steps[0].kind!=="js")return;
    const source=steps[0].code;
    const split=source.match(/\b(?:const|let|var)\s+([a-zA-Z_]\w*)\s*=\s*input\.split\(\s*(['"])([,;])\2\s*\)\s*;/);
    if(!split||split[3]!==sep)return;
    let changes=0;
    const fixed=source.replace(/\bNumber\.isFinite\(\s*([a-zA-Z_]\w*)\s*\[\s*([0-7])\s*\]\s*\)/g,
      (full,name:string,index:string)=>{
        if(name!==split[1]||Number(index)>=n)return full;
        changes++;
        return "Number.isFinite(Number("+name+"["+index+"]))";
      });
    if(!changes)return;
    const stop=JSON.stringify(literal);
    const code=[
      "const parts=input.split("+JSON.stringify(sep)+").map(x=>x.trim());",
      "if(parts.length!=="+n+"||parts.some(x=>!"+decimal.toString()+".test(x)||!Number.isFinite(Number(x))||Number(x)<=0))return "+stop+";",
      "const result=(function(input){",fixed,"})(input);",
      "const number=String(result).trim().replace(/%$/,'');",
      "if(!"+decimal.toString()+".test(number)||!Number.isFinite(Number(number)))return "+stop+";",
      "return result;"
    ].join("\n");
    if(code.length<=3200)return [{kind:"js",code}];
  }
  return {probes,repair};
}

export function textPatch(steps:Step[],report:Report):Step[]|undefined{
  if(steps.length>=8||steps.some(s=>["store","append","accumulate"].includes(s.kind)))return;
  const faults=new Set(report.issues.flatMap(x=>x.faults));
  if(faults.size!==1)return;
  if(faults.has("trim"))return [...steps,{kind:"trim"}];
  if(faults.has("duplicates"))return [...steps,{kind:"unique"}];
}
