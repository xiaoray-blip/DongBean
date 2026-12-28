import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {orderComparison,tableOrder,type TableLayout} from "../../lib/serviceDetails";
import {requestedLayout} from "./layoutState";
import {initialDetails} from "./useDetails";
import {LayoutActions,useLayoutChoices} from "./LayoutActions";
import {compareTables, comparisonFile, demoTables, fileAccept, type Comparison} from "../../lib/serviceDesk";
import {executeAgent, reportAgent, type AgentRun} from "../serviceAgent";
import {TaskAssistant} from "../assistance/TaskAssistant";
import {accepts, plainText} from "./files";
import {Mark} from "../Valley";
import {errorMessage, type Task} from "./contracts";
import {useCheckpoint} from "./Checkpoint";
import {Export, MethodHint, Receipt, feedbackFor} from "./Delivery";

const sides = ["左表","右表"] as const;
export function Compare({files,goal,report,preferred,snapshot,checkpoint,drafts,fillTable,suspended,quiet}:Task){
  const restored=snapshot?.mode==="compare"?snapshot:undefined;
  const [values,update]=useState<[string,string]>(["",""]);
  const [sample,setSample]=useState(!files.length);
  const [error,fail]=useState("");
  const [result,show]=useState<Comparison>();
  const [run,receipt]=useState<AgentRun<Comparison>>();
  const [editing,editSources]=useState(true);
  const [target,highlight]=useState<Comparison["rows"][number]>();
  const [progress,advance]=useState(0);
  const [busy,working]=useState(false);
  const personal=!sample&&!restored&&!quiet;
  const initial:TableLayout={order:tableOrder(restored?.order),
    view:(restored?.filter??(personal&&preferred==="changes"))?"changes":"all"};
  const requested=!sample&&!restored?requestedLayout("compare",goal):{};
  const layout=useLayoutChoices(initial,run,!personal||!!suspended,requested);
  function resetLayout(example:boolean){
    layout.reset({order:"original",view:!example&&!quiet&&preferred==="changes"?"changes":"all"});
  }
  const {order,view}=layout.value;
  const filter=view==="changes";
  const output=result&&orderComparison(result,order);
  const op=useRef(0);
  useCheckpoint(checkpoint,async()=>{
    if(busy)throw Error("等两份表格读取完成后再保留。");
    return {mode:"compare",values,sample,filter,order,calculated:!!result};
  });
  async function calculate(content: [string, string], {example = false, restoring = false} = {}){
    const generation=++op.current;
    working(true);fail("");receipt(undefined);show(undefined);highlight(undefined);
    try{
      const defaults=await initialDetails("compare",layout.signal,!!(example||restoring||quiet||restored));
      if(generation!==op.current)return;
      const choices=layout.start(defaults);
      const execution=await executeAgent("compare",{left:content[0],right:content[1],...choices},
        {demo:example,restored:restoring||!!restored,quiet:quiet||layout.signal.aborted},layout.signal);
      if(generation!==op.current)return;
      const output=execution?execution.result:compareTables(...content);
      if(!Array.isArray(output.rows))throw Error("没有收到逐项核对结果。");
      receipt(execution??undefined);show(output);editSources(false);
      if(!example&&!restoring&&!restored&&!quiet&&!execution)report("success");
    }catch(e){
      if(generation!==op.current)return;
      fail(errorMessage(e));editSources(true);
      // Invalid inputs carry no evidence about the usefulness of a prior method.
    }finally{if(generation===op.current)working(false)}
  }
  async function select(items:File[],side?:number){
    const generation=++op.current;
    working(true);fail("");
    try{
      if(!accepts("compare",items) || items.length>(side===undefined?2:1))
        throw Error("请选择一到两份 CSV 或 TSV 文件，每份最多 256 KB。");
      const texts=await Promise.all(items.map(f=>plainText(f,256*1024)));
      if(generation!==op.current)return;
      const pair:[string,string]=side===undefined||sample?["",""]:[...values];
      texts.forEach((v,i)=>{pair[side??i]=v});
      if(sample)resetLayout(false);
      update(pair);setSample(false);show(undefined);receipt(undefined);editSources(true);
      if(pair[0].trim()&&pair[1].trim())void calculate(pair);
    }catch(e){if(generation===op.current){fail(errorMessage(e))}}
    finally{if(generation===op.current)working(false)}
  }
  useEffect(()=>{
    if(restored){
      update(restored.values);setSample(restored.sample);
      if(restored.calculated)void calculate(restored.values, {example: restored.sample, restoring: true});
    }else if(files.length)void select(files);
    else setSample(false);
    return ()=>{op.current++};
  },[]);
  // A single incoming sheet can complete a pair without replacing the
  // current source or throwing away a hand-edited first sheet.
  useLayoutEffect(()=>{
    fillTable.current=file=>{
      if(busy){fail("请等当前表格读取完成，再带入下一份。");return true}
      const empty=values.findIndex(v=>!v.trim());
      if(sample||empty<0||!values[1-empty].trim())return false;
      void select([file],empty);
      return true;
    };
    return ()=>{fillTable.current=undefined};
  });
  function edit(side:number,value:string){
    const next:[string,string]=[...values];
    next[side]=value;
    drafts.edit(sides[side],!!value.trim());
    if(sample)resetLayout(false);
    update(next);show(undefined);receipt(undefined);setSample(false);fail("");
  }
  const shown=output?.rows.filter(row=>!filter||row.status!=="equal");
  return <>
    {(!result||editing)&&<section className="sd-card sd-inputs">
      <div className="sd-line"><h2>按项目名对齐</h2>
        <span className="sd-meta">CSV / TSV · 每份最多 256 条</span></div>
      <p className="sd-tip">按「项目、数值、单位」排列，首行为列名。两份都只有两列时按原文比较。可直接从表格粘贴。</p>
      <div className="sd-two">
        {values.map((value,i)=><div key={i} className="sd-source">
          <div className="sd-line"><label htmlFor={"sd-sheet"+i}>{i?"右表 · 新版":"左表 · 原版"}</label>
            <label className="sd-picker"><Mark name="folder" n={15}/>{i?"导入右表":"导入左表"}
              <input type="file" data-service-side={i} disabled={busy} accept={fileAccept.compare} onChange={e=>{
                const current=e.target.files?.[0];
                if(current)drafts.replace([sides[i]],()=>void select([current],i));
                e.target.value="";
              }}/></label></div>
          <textarea spellCheck={false} id={"sd-sheet"+i} data-service-sheet={i} disabled={busy}
            onChange={e=>edit(i,e.target.value)} rows={5} maxLength={65536} value={value} placeholder={"项目,数值,单位\n面粉,1,kg"}/>
        </div>)}
      </div>
      <div className="sd-actions"><button data-service-run="" className="sd-primary" disabled={busy||values.some(v=>!v.trim())}
        onClick={()=>void calculate(values, {example: sample})}>{busy?"读取中…":"核对差异"}<Mark name="right" n={15}/></button>
        {values.some(Boolean)?<button className="sd-link" disabled={busy} onClick={()=>drafts.replace([...sides],()=>{resetLayout(false);update(["",""]);setSample(false);show(undefined);receipt(undefined);fail("")})}>清空输入</button>:
          <button className="sd-link" data-agent-example="" disabled={busy} onClick={()=>{resetLayout(true);update(demoTables);setSample(true);void calculate(demoTables, {example: true})}}>用清单试一遍</button>}
        {error&&<span role="alert">{error}</span>}</div>
    </section>}
    {output&&result&&<div ref={layout.area} data-detail-area="compare"><section className="sd-card sd-delivery" data-service-result="">
      <div className="sd-line">
        <div className="sd-actions">{sample&&<span className="sd-label">示例清单</span>}<Receipt run={run} version={layout.version}/></div>
        <button className="sd-link" data-inspect-inputs="" aria-expanded={editing} onClick={()=>editSources(!editing)}>{editing?"收起原表":"查看与调整原表"}</button>
      </div>
      {personal&&!suspended&&!requested.view&&preferred==="changes"&&!layout.projected.view&&!layout.touched.has("view")&&filter&&<MethodHint reset={()=>{layout.change({view:"all"});void reportAgent({kind:"compare",session:""},"resetMethod")}}>沿用常用方式，先看变化与待核对项</MethodHint>}
      <div className="sd-line"><div>
        <h2>{result.changed} 项变化 <span className="sd-divider">/</span> {result.review} 项待核对</h2>
        <p className="sd-tip" role="status">{result.equal} 项相同 · {result.literal?"直接比较原值":result.converted+" 项已换算，差额为右表减左表"}</p>
      </div><div className="sd-actions">
        <label>排序 <select data-detail-order="" value={order} onChange={e=>{advance(n=>n+1);highlight(undefined);layout.change({order:tableOrder(e.target.value)})}}>
          <option value="original">原表顺序</option><option value="difference">变化优先</option><option value="name">项目名称</option>
        </select></label>
        <label className="sd-check"><input type="checkbox" data-service-changes="" checked={filter}
          onChange={e=>{advance(n=>n+1);highlight(undefined);layout.change({view:e.target.checked?"changes":"all"})}}/>隐藏相同项</label>
        <Export report={feedbackFor(run,report,!personal,layout.value)} onSaved={drafts.savedVersion()} method={filter?"changes":"all"} data={comparisonFile(output,filter)} disabled={filter&&!result.changed&&!result.review} type="text/csv;charset=utf-8" name="咚豆-表格对照.csv">导出 CSV</Export>
      </div></div>
      <LayoutActions layout={layout} label="表格视图"/>
      {!!result.review&&<p className="sd-attention">有 {result.review} 项缺失、重名或单位无法直接换算，已单独列出原因，请核对后再使用。</p>}
      <div className="sd-table"><table>
        <thead><tr><th>项目</th><th>左表</th><th>右表</th><th>变化与提示</th></tr></thead>
        <tbody>{shown?.map(row=><tr data-assist-target={row===target||undefined} tabIndex={row===target?-1:undefined} key={row.name}>
          <td>{row.name}</td>
          <td>{row.a||"—"}{row.linesA&&<small>行 {row.linesA}</small>}</td>
          <td>{row.b||"—"}{row.linesB&&<small>行 {row.linesB}</small>}</td>
          <td><span data-status={row.status}>{row.reason}</span></td>
        </tr>)}</tbody></table>
        {filter&&!result.changed&&!result.review&&<p>两份表格的值一致。</p>}
      </div>
    </section></div>}
    <TaskAssistant kind="compare" progress={progress} assistId={run?.assistId} disabled={!personal} suspended={suspended||busy}
      apply={offer=>{
        if(!result||offer.index===undefined||busy)return;
        const row=result.rows[offer.index];
        if(!row||row.status==="equal")return;
        const changes=offer.action==="changes";
        highlight(row);
        requestAnimationFrame(()=>{
          const cell=layout.area.current?.querySelector<HTMLElement>("[data-assist-target=true]");
          cell?.focus({preventScroll:true});cell?.scrollIntoView({block:"nearest"});
        });
        const summary=[row.name,"左表 "+(row.a||"—"),"右表 "+(row.b||"—"),row.reason].join(" · ");
        return {message:(changes?"已标出差异　":"请核对　")+summary,
          undo:()=>highlight(undefined)};
      }}/>
  </>;
}
