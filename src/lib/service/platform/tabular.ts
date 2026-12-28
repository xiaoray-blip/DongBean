import {importCsv22} from "../../records22";
import {check} from "../protocol";

// Values are exchanged as display text, never as formulae or executable HTML.
export function cell(value:string){
  const s=value.replace(/[\t\n\r]+/g," ").trim();
  return /^[=+@-]/.test(s)&&!Number.isFinite(Number(s))?"'"+s:s;
}
export const table=(rows:string[][])=>rows.map(row=>row.map(cell).join("\t")).join("\n");
const asNumber=(x:string)=>/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(x.trim())?Number(x):NaN;
export function parseTable(value:string){
  // Our tabular outputs never use quoted TSV. CSV inputs, on the other
  // hand, must go through the platform parser, including its quote checks.
  if(!value.split("\n",1)[0].includes("\t"))return importCsv22(value);
  const rows=value.replace(/^\uFEFF/,"").split(/\r?\n/).filter(s=>s.trim()).map(s=>s.split("\t"));
  const head=rows[0];
  check(rows.length>=2&&rows.length<=2501&&head.length<=24&&head.every(s=>s.trim())&&
    new Set(head).size===head.length&&rows.every(r=>r.length===head.length),"请检查标题与每行的列数。");
  return rows;
}
function series(value:string){
  const first=value.split(/\r?\n/,1)[0];
  const delimited=/[\t,]/.test(first);
  const values=value.trim().split(/[\s,，;；、]+/).filter(Boolean).map(asNumber);
  if(values.length&&values.every(Number.isFinite)){
    check(values.length<=12000,"请减少数值数量。");
    return {labels:values.map((_,i)=>String(i+1)),columns:[{name:"数值",values}]};
  }
  check(delimited,"请输入纯数值或带标题的数据表。");
  const [head,...rows]=parseTable(value);
  const columns=head.flatMap((name,i)=>{
    const series=rows.map(row=>asNumber(row[i]));
    return series.every(Number.isFinite)?[{name,values:series}]:[];
  });
  const key=head.findIndex(name=>!columns.some(col=>col.name===name));
  return {labels:rows.map((row,i)=>key<0?String(i+1):row[key]),columns};
}
function pretty(n:number){
  check(Number.isFinite(n),"结果超出本机数值范围。");
  return String(Number(n.toPrecision(12)));
}
export function describe(value:string){
  const {columns,labels}=series(value);
  check(columns.length>0,"汇总需要至少一列完整数字，请检查空格、缺失值和单位。");
  const output=["记录数 "+labels.length];
  for(const {name,values} of columns){
    const min=Math.min(...values),max=Math.max(...values),total=values.reduce((s,v)=>s+v,0);
    const mean=total/values.length;
    check(mean>=min-1e-10*Math.abs(min)&&mean<=max+1e-10*Math.abs(max),"统计结果无法核对。");
    for(const [key,n] of Object.entries({合计:total,均值:mean,最小值:min,最大值:max,极差:max-min}))
      output.push(name+"·"+key+" "+pretty(n));
  }
  return output.join("\n");
}
export function chart(value:string){
  const {columns,labels}=series(value);
  check(columns.length>0&&labels.length<=2500,"画图需要一列完整数字，最多 2500 条。");
  const output=table([["序号或标签",...columns.map(x=>x.name)],...labels.map((label,i)=>[label,...columns.map(c=>pretty(c.values[i]))])]);
  check(output.split("\n").length===labels.length+1,"图表数据行不完整。");
  return output;
}
export function frequency(value:string){
  const lines=value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const keys=/[\t,]/.test(lines[0]??"")?parseTable(value).slice(1).map(r=>r[0]):lines;
  const counts=new Map<string,number>();
  for(const key of keys)counts.set(key,(counts.get(key)??0)+1);
  check(counts.size>0&&counts.size<=2500&&[...counts.values()].reduce((n,x)=>n+x,0)===keys.length,"无法核对分组数量。");
  return table([["类别","次数"],...[...counts].map(([key,count])=>[key,String(count)])]);
}
export function distinctTable(value:string){
  const [head,...rows]=parseTable(value);
  return table([head,...new Map(rows.map(row=>[JSON.stringify(row),row])).values()]);
}
export function columns(value:string,column:string){
  const [head,...rows]=parseTable(value);
  const index=head.indexOf(column.trim());
  check(index>=0,"找不到指定的列名，请与表头保持一致。");
  return rows.map(r=>r[index]).join("\n");
}
export function order(value:string,name:string,descending:boolean){
  const [head,...rows]=parseTable(value);
  const index=head.indexOf(name.trim());
  check(index>=0,"找不到排序列。请检查表头或调整模块。");
  const number=rows.every(row=>Number.isFinite(asNumber(row[index])));
  const collator=new Intl.Collator("zh",{numeric:true});
  const compare=(a:string[],b:string[])=>(descending?-1:1)*(number?
    asNumber(a[index])-asNumber(b[index]):collator.compare(a[index],b[index]));
  rows.sort(compare);
  check(rows.every((row,i)=>!i||compare(rows[i-1],row)<=0),"排序结果未通过复核。");
  return table([head,...rows]);
}
export function group(value:string,category:string,quantity:string){
  const [head,...rows]=parseTable(value);
  const key=head.indexOf(category.trim()),amount=head.indexOf(quantity.trim());
  check(key>=0&&amount>=0&&key!==amount,"请填写不同的分组列名和数值列名。");
  const totals=new Map<string,number>();
  for(const row of rows){
    check(!!row[key].trim(),"分组列有空白，请先补全。");
    const n=asNumber(row[amount]);
    check(Number.isFinite(n),"汇总列包含空值或非数字。");
    totals.set(row[key],(totals.get(row[key])??0)+n);
  }
  return table([[head[key],head[amount]+"合计"],...[...totals].map(([k,n])=>[k,pretty(n)])]);
}
