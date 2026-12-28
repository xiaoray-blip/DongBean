import {runListTool} from "../listTool";
import {exactAnswer} from "./exactAnswer";

// Only an explicit instruction line followed by its complete data block is
// eligible. Never infer the operation from prose, a previous turn or a file.
// Reuse checked, pure tools. Decline the entire batch on ambiguity or error.
export function directAnswer(question:string):string|undefined{
  if(question.length>4000||!question.includes("\n")||
      /[\p{C}]/u.test(question.replace(/\r?\n|\t/g,"")))return;
  const [first,...rows]=question.split(/\r?\n/);
  const label=/^(?:请)?([^:：\n]{2,32})[:：]$/.exec(first.trim())?.[1];
  if(!label||rows.length<2||rows.length>512)return;
  if(/^(?:统计|计算)(?:下列|以下|下面)(?:文本|清单)的非空行数$/.test(label)){
    return String(rows.filter(row=>row.trim()).length);
  }
  if(rows.some(s=>!s.trim()))return;
  if(/^逐行计算(?:[，,](?:仅|只)输出结果)?$/.test(label)){
    if(rows.length>32)return;
    const result=[];
    for(const line of rows){
      const value=exactAnswer(line);
      if(value===undefined)return;
      result.push(value);
    }
    return result.join("\n");
  }
  const aggregate=/^(?:(?:计算|求)?(?:下列|下面|以下)数字(?:的|按行))(总和|平均值|求和|均值)$/.exec(label);
  if(aggregate){
    if(rows.length>16)return;
    const items=rows.map(s=>s.trim());
    if(items.some(s=>!/^-?\d{1,24}(?:\.\d{1,12})?$/.test(s)))return;
    const sum=items.map(s=>"("+s+")").join("+");
    const expr=/^(平均值|均值)$/.test(aggregate[1])?"("+sum+")/"+items.length:sum;
    return exactAnswer("计算 "+expr);
  }
  // runListTool verifies every row and the exact sequence against a second
  // implementation. Avoid promising whitespace preservation a view cannot show.
  const strip=/^(?:去掉|去除)每行首尾空格[，,]?再/.exec(label);
  if(!strip&&rows.some(s=>s!==s.trim()))return;
  const action=label.slice(strip?.[0].length??0);
  const rules:string[]=strip?["trim"]:[];
  if(/^(?:按行|逐行)?去重(?:[，,]保留首次出现的顺序|并编号)?$/.test(action)){
    rules.push("unique");
    if(action.endsWith("并编号"))rules.push("number");
  }else if(!strip&&/^(?:为(?:以下|下列)清单)?逐行编号$/.test(action))rules.push("number");
  else return;
  try{
    const result=runListTool(rows.join("\n"),rules).result.output;
    if(result.length<=4000)return result;
  }catch{ /* Unverified data is ineligible for direct delivery. */ }
}
