import {useMemo,useState} from "react";
import {isEnglishLocale} from "../../lib/appLocale";
import type {Design,View} from "../../lib/service/platform/contract";
import {downloadLocal} from "../localDownload";
import {grid,safeCSV,type Result} from "./model";

function Table({rows}:{rows:string[][]}){
  const [limit,show]=useState(60);
  const [sort,set]=useState<{column:number;sign:number}>();
  const body=useMemo(()=>{
    const values=rows.slice(1);
    if(sort)values.sort((a,b)=>sort.sign*(a[sort.column]??"").localeCompare(b[sort.column]??"","zh",{numeric:true}));
    return values;
  },[rows,sort]);
  const headers=rows[0]??[];
  return <div className="gm-table" tabIndex={0} role="region" aria-label="结果表格">
    <table><thead><tr>{headers.slice(0,80).map((label,column)=>
      <th key={column} aria-sort={sort?.column===column?sort.sign===1?"ascending":"descending":"none"}>
        <button title="按列查看顺序，导出保留原顺序" onClick={()=>set({column,sign:sort?.column===column?-sort.sign:1})}>
          {label} {sort?.column===column?sort.sign===1?"↑":"↓":"↕"}</button></th>)}</tr></thead>
      <tbody>{body.slice(0,limit).map((row,i)=><tr key={i}>{row.slice(0,80).map((text,j)=><td key={j}>{text}</td>)}</tr>)}</tbody>
    </table>
    {headers.length>80&&<p>仅预览前 80 列，导出包含全部列。</p>}
    {body.length>limit&&<button onClick={()=>show(limit+60)}>继续查看（共 {body.length} 行）</button>}
  </div>;
}

function Chart({rows}:{rows:string[][]}){
  const [column,choose]=useState(1);
  const header=rows[0]??[],body=rows.slice(1);
  const series=body.map(row=>Number(row[column]?.trim()||NaN));
  if(!series.length||!series.every(Number.isFinite))return <><p>此列没有完整数值，保留原表供核对。</p><Table rows={rows}/></>;
  const min=series.reduce((a,b)=>Math.min(a,b)),max=series.reduce((a,b)=>Math.max(a,b));
  const scale=Math.max(Math.abs(min),Math.abs(max),1);
  const x=(i:number)=>series.length===1?260:22+(i*476)/(series.length-1);
  const y=(n:number)=>min===max?95:170-150*((n/scale-min/scale)/(max/scale-min/scale));
  return <>
    <div className="gm-actions">
      <select aria-label="图表数列" value={column} onChange={e=>choose(Number(e.target.value))}>
        {header.slice(1).map((label,i)=><option key={i} value={i+1}>{label}</option>)}
      </select>
      <span>最低 {min}　最高 {max}　共 {series.length} 项</span>
    </div>
    <svg data-module-chart="" viewBox="0 0 520 218" role="img" aria-label={header[column]+"趋势，数值范围 "+min+" 至 "+max}>
      {[20,95,170].map(n=><path key={n} d={"M 22 "+n+" H 498"} stroke="currentColor" opacity=".15"/>)}
      <polyline fill="none" stroke="#137160" strokeWidth={3} strokeLinejoin="round" points={series.map((n,i)=>x(i)+","+y(n)).join(" ")}/>
      {series.length<=180&&series.map((n,i)=><circle key={i} r={4} cx={x(i)} cy={y(n)} fill="#137160">
        <title>{body[i][0]} · {n}</title></circle>)}
      <text x="22" y="200">{body[0][0]?.slice(0,16)}</text>
      {body.length>1&&<text textAnchor="end" x="498" y="200">{body.at(-1)?.[0]?.slice(0,16)}</text>}
    </svg>
    <details><summary>核对原始数值</summary><Table rows={rows}/></details>
  </>;
}

function Output({view,text,continueWith}:{view:View;text:string;continueWith:(source:string)=>void}){
  const [notice,note]=useState("");
  const table=view.type==="chart"||view.type==="table";
  const rows=useMemo(()=>table?grid(text):[],[table,text]);
  const lines=text.split(/\r?\n/).filter(Boolean);
  const save=()=>{
    const blob=new Blob([table?safeCSV(rows):text],{type:table?"text/csv;charset=utf-8":"text/plain;charset=utf-8"});
    note("正在准备…");
    downloadLocal(blob,table?"结果.csv":"结果.txt",state=>note(({saved:"已保存",failed:"未能保存",cancelled:"已取消",unknown:"请查看下载记录"})[state]));
  };
  return <section className="gm-card" data-module-result={view.type}>
    <h3>{view.label}</h3>
    {view.type==="chart"?<Chart rows={rows}/>:view.type==="table"?<Table rows={rows}/>:
      view.type==="metrics"?<dl className="gm-metrics">{lines.slice(0,100).map((line,i)=>{
        const pair=/^(.*?)\s+(\S+)$/.exec(line);
        return <div key={i}><dt>{pair?.[1]||"结果"}</dt><dd>{pair?.[2]||line}</dd></div>;
      })}</dl>:view.type==="list"?<div className="gm-check">{lines.slice(0,500).map((line,i)=>
        <label key={i}><input type="checkbox"/>{line}</label>)}</div>:<pre>{text}</pre>}
    {(view.type==="list"&&lines.length>500||view.type==="metrics"&&lines.length>100)&&<p>预览已截短，导出可查看全部。</p>}
    <div className="gm-actions">
      <button data-module-export="" onClick={save}>导出 {table?"CSV":"文本"}</button>
      <button data-module-forward="" onClick={()=>continueWith(text)}>接着处理</button>
      <small role="status">{notice}</small>
    </div>
  </section>;
}

export function Results({design,result,continueWith,historical}:{design:Design;result:Result;continueWith:(source:string)=>void;historical?:boolean}){
  const visible=(id:string)=>Object.hasOwn(result.outputs,id)&&(!result.partial||result.checks.some(c=>c.id===id&&c.verified));
  return <div className="gm-results">
    {historical?<div className="gm-issue" data-module-history="" role="status">{isEnglishLocale()?
      "These results are from an earlier run. Run again to verify the current request.":
      "下方是上次保留的结果。本次尚未完成核验。"}</div>:
      result.partial&&<div className="gm-issue" data-module-partial="" role="status">{isEnglishLocale()?
        "This run is incomplete. Only independently verified results are shown.":
        "本次运行未全部完成，仅显示已独立通过核验的结果。"}</div>}
    {design.views.filter(v=>visible(v.from)).map(view=>
      <Output key={view.id+view.type+result.outputs[view.from]} view={view} text={result.outputs[view.from]} continueWith={continueWith}/>)}
    <details><summary>核对各步结果</summary>{design.steps.filter(step=>!result.partial||visible(step.id)).map(step=>
      <details key={step.id} data-module-step={step.id}><summary>{step.label} · {result.checks.some(c=>c.id===step.id&&c.verified)?"已核验":
        Object.hasOwn(result.outputs,step.id)?"可查看":"待运行"}</summary>
        <pre>{result.outputs[step.id]}</pre></details>)}</details>
  </div>;
}
