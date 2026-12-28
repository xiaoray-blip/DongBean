import {useEffect,useState} from "react";
import {isEnglishLocale} from "../../lib/appLocale";
import type {Design,Field} from "../../lib/service/platform/contract";
import {empty,hasValue,missing,type Material} from "./model";

function Control({field,value,onInput}:{field:Field;value:string;onInput:(v:string)=>void}){
  const attr={"data-module-field":field.id,"aria-required":field.required};
  return <label>{field.label}{field.required&&<small> · 必填</small>}
    {field.type==="textarea"?<textarea {...attr} maxLength={65536} rows={8} value={value} onChange={e=>onInput(e.target.value)}/>:
    field.type==="select"?<select {...attr} value={value} onChange={e=>onInput(e.target.value)}>
      <option value="">请选择</option>{field.options?.map(option=><option key={option}>{option}</option>)}
    </select>:field.type==="checkbox"?<input {...attr} type="checkbox" checked={value==="true"} onChange={e=>onInput(String(e.target.checked))}/>:
    <input {...attr} maxLength={65536} type={field.type} step={field.type==="number"?"any":undefined} value={value} onChange={e=>onInput(e.target.value)}/>}
  </label>;
}
type Props={design:Design;material:Material;active:boolean;update:(value:Material,changed:string[])=>void;run:(allowPartial:boolean)=>void};
export function Inputs({design,material,active,update,run}:Props){
  const [allowPartial,keepPartial]=useState(false);
  // This choice belongs to one submission on the material now shown.
  // In particular an edit, a tab switch or a policy change cannot grant it.
  useEffect(()=>{keepPartial(false)},[material,active]);
  useEffect(()=>{
    const cancel=()=>keepPartial(false);
    window.addEventListener("dongbean:platform-permission",cancel);
    return ()=>window.removeEventListener("dongbean:platform-permission",cancel);
  },[]);
  const {fields,repeat}=design;
  const {inputs,rows}=material;
  const pending=hasValue(fields,inputs);
  const ready=!missing(fields,inputs)&&pending;
  const all=fields.map(f=>f.id);
  const add=()=>{
    if(rows.length<500&&ready)update({rows:[...rows,inputs],inputs:empty(fields)},all);
  };
  return <section className="gm-card gm-input">
    <div className="gm-fields">
      {fields.map(f=><Control key={f.id} field={f} value={inputs[f.id]??""} onInput={value=>
        update({inputs:{...inputs,[f.id]:value},rows},rows.length?[]:[f.id])}/>)}
    </div>
    {repeat&&<div className="gm-actions">
      <button data-module-add-row="" disabled={!ready||rows.length>=500} onClick={add}>＋ 添加一行</button>
      <span>已加入 {rows.length} 条</span>
    </div>}
    {repeat&&rows.length>0&&<div className="gm-table" tabIndex={0} role="region" aria-label="本次记录">
      <table><thead><tr>{fields.map(f=><th key={f.id}>{f.label}</th>)}<th>操作</th></tr></thead>
        <tbody>{rows.map((row,i)=><tr key={i}>
          {fields.map(f=><td key={f.id}>{f.type==="checkbox"?(row[f.id]==="true"?"是":"否"):row[f.id]}</td>)}
          <td><button disabled={pending} onClick={()=>update({inputs:row,rows:rows.filter((_,j)=>j!==i)},all)}>取出修改</button>
          <button data-module-remove-row="" onClick={()=>update({inputs,rows:rows.filter((_,j)=>j!==i)},all)}>删除</button></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {design.steps.length>1&&active&&<label className="gm-model"><input type="checkbox" data-module-allow-partial=""
      checked={allowPartial} onChange={e=>keepPartial(e.target.checked)}/>{isEnglishLocale()?
        "For this run only, show independently verified results early and keep them if other steps fail or time out.":
        "仅本次运行允许先显示独立通过核验的结果，超时或失败时也保留。运行前可取消勾选。"}</label>}
    <div className="gm-actions"><button className="gm-primary" data-module-run="" onClick={()=>{
      keepPartial(false);run(active&&allowPartial);
    }}>运行并核对</button>
      {repeat&&rows.length>0&&pending&&<small>请先将当前一条加入记录。</small>}
    </div>
  </section>;
}
