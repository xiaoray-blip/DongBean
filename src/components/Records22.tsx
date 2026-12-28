import {useEffect,useRef,useState} from "react";
import {
  type Field22,type FieldType22,type RecordsData22,type Schema22,
  csvCandidate22, fieldTypes22, groupRecords22, migrateRecords22, modelSchema22,
  parseRecords22, recordsCsv22, seedRecords22, serializeRecords22
} from "../lib/records22";
import {err22} from "../lib/livingRun";
import "./Records22.css";

type Props={ask:(q:string)=>Promise<string>;value:string;onChange:(v:string)=>void;input:string;emit:(name:string,text:string)=>void;compact?:boolean;goal:string};
type Draft=Schema22 & {source:number[]};
type Mode="rows"|"edit"|"csv"|"schema";
const types=Object.keys(fieldTypes22) as FieldType22[];
const today=()=>{
  const d=new Date();
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
};

function FormField({field,value,set,options}:{field:Field22;value:string;set:(v:string)=>void;options:string[]}) {
  const [key]=useState(()=>crypto.randomUUID());
  return <label className={field.type==="memo"?"r22-wide":""}>{field.name}
    <small> · {fieldTypes22[field.type]}</small>
    {field.type==="memo"?<textarea aria-label={field.name} value={value} maxLength={8000} rows={3}
      onChange={e=>set(e.target.value)}/>:
      <input aria-label={field.name} type={field.type==="date"?"date":"text"} value={value} maxLength={1500}
        inputMode={field.type==="number"||field.type==="money"?"decimal":"text"}
        placeholder={field.type==="money"?"0.00":undefined} list={field.type==="tag"?key:undefined}
        onChange={e=>set(e.target.value)}/>}
    {field.type==="tag"&&<datalist id={key}>{options.map(v=><option key={v} value={v}/>)}</datalist>}
  </label>;
}
function Rows({table,rows,edit,remove}:{table:RecordsData22;rows:{row:string[];i:number}[];edit?:(i:number)=>void;remove?:(i:number)=>void}){
  return <div className="r22-scroll"><table>
    <thead><tr>{edit&&<th>操作</th>}{table.fields.map(f=><th key={f.name}>{f.name}</th>)}</tr></thead>
    <tbody>{rows.map(({row,i})=><tr key={i}>
      {edit&&<td><button aria-label={"编辑第 "+(i+1)+" 条"} onClick={()=>edit(i)}>编辑</button>
        <button aria-label={"删除第 "+(i+1)+" 条"} onClick={()=>remove?.(i)}>删除</button></td>}
      {row.map((v,j)=><td key={j} title={v}>{v||"—"}</td>)}
    </tr>)}</tbody>
  </table></div>;
}

export function Records22({ask,value,onChange,input,emit,compact,goal}:Props){
  const [mode,show]=useState<Mode>("rows");
  const [search,query]=useState(""), [group,groupBy]=useState(-1);
  const [page,go]=useState(0);
  const [sort,order]=useState({column:-1,dir:1});
  const [previous,undo]=useState<{before:string;after:string}|null>(null);
  const [error,warn]=useState("");
  const [position,move]=useState(-1), [draft,set]=useState<string[]>([]);
  const [schema,design]=useState<Draft>({name:"",fields:[],source:[]});
  const [request,prompt]=useState(goal.slice(0,650));
  const [busy,wait]=useState(false);
  const [csv,paste]=useState(""), [replace,overwrite]=useState(false);
  const [preview,inspect]=useState<RecordsData22|null>(null);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  const base=value||seedRecords22(goal);
  let table:RecordsData22;
  try{table=parseRecords22(base)}
  catch(e){return <section className="r22" role="alert">{err22(e)}</section>}

  const filtered=table.rows.map((row,i)=>({row,i})).filter(r=>!search.trim()||
    r.row.some(v=>v.toLowerCase().includes(search.trim().toLowerCase())));
  const field=table.fields[sort.column];
  if(field)filtered.sort((a,b)=>{
    const x=a.row[sort.column],y=b.row[sort.column];
    return sort.dir*(field.type==="money"||field.type==="number"?Number(x)-Number(y):x.localeCompare(y,"zh-CN",{numeric:true}));
  });
  const rows=filtered.map(r=>r.row);
  const totals=groupRecords22(table,rows,group);
  const pageSize=compact?10:20;
  const last=Math.max(0,Math.ceil(rows.length/pageSize)-1);
  const current=Math.min(page,last);

  function back(){
    controller.current?.abort();controller.current=null;
    wait(false);warn("");show("rows");inspect(null);set([]);paste("");
  }
  function commit(candidate:RecordsData22,reset=false){
    try{
      const after=serializeRecords22(candidate);
      onChange(after);undo({before:base,after});back();
      if(reset){groupBy(-1);order({column:-1,dir:1});query("");go(0)}
    }catch(e){warn(err22(e))}
  }
  function edit(index:number){
    move(index);warn("");show("edit");
    set(index<0?table.fields.map(f=>f.type==="date"?today():""):table.rows[index]);
  }
  function remove(index:number){
    if(confirm("删除这条记录？"+table.rows[index].join(" · ").slice(0,90)))
      commit({...table,rows:table.rows.filter((_,i)=>i!==index)});
  }
  function saveRow(){
    if(!draft.some(v=>v.trim())){warn("请先填写至少一个字段。");return}
    commit({...table,rows:position<0?[draft,...table.rows]:table.rows.map((row,i)=>i===position?draft:row)},position<0);
  }
  function openSetup(){
    warn("");design({name:table.name,fields:table.fields,source:table.fields.map((_,i)=>i)});show("schema");
  }
  function patch(index:number,change:Partial<Field22>){
    design({...schema,fields:schema.fields.map((f,i)=>i===index?{...f,...change}:f)});
  }
  function insertOrMove(index:number,dir:0|1|-1){
    const fields=[...schema.fields],source=[...schema.source];
    const [f]=fields.splice(index,1),[s]=source.splice(index,1);
    if(dir){fields.splice(index+dir,0,f);source.splice(index+dir,0,s)}
    design({...schema,fields,source});
  }
  const dropped=table.fields.filter((_,i)=>!schema.source.includes(i)).map(f=>f.name);
  function applySchema(){
    try{
      const candidate=migrateRecords22(table,schema,schema.source);
      if(dropped.length&&table.rows.length&&!confirm("以下字段和这些字段中的内容将被移除。继续吗？\n"+dropped.join("、")))return;
      commit(candidate,true);
    }catch(e){warn(err22(e))}
  }
  async function suggest(){
    if(busy||!request.trim())return;
    const token=controller.current=new AbortController();
    wait(true);warn("");
    try{
      const reply=await ask(
        '请为用户设计简洁的数据登记表。仅返回一个 JSON 对象，格式为 {"name":"清单","fields":[{"name":"事项","type":"text"},{"name":"类别","type":"tag"}]}。使用中文表名和不重复的中文字段名，设计 3 到 8 个合适字段。type 只能选择 text、number、money、date、tag、memo。不输出记录、代码、说明或标签。'+ '\n'+request);
      if(token.signal.aborted)return;
      const proposal=modelSchema22(reply);
      design({...proposal,source:proposal.fields.map(f=>table.fields.findIndex(old=>f.name===old.name))});
    }catch(e){if(!token.signal.aborted)warn(err22(e))}
    finally{if(controller.current===token){controller.current=null;wait(false)}}
  }
  const notice=error&&<span role="alert" className="r22-error">{error}</span>;
  const previousAction=previous&&previous.after===base&&<button onClick={()=>{
    onChange(previous.before);undo(null);query("");go(0);order({column:-1,dir:1});groupBy(-1);warn("");
  }}>撤销上次修改</button>;
  return <section aria-label="自定义记录库" className={"r22"+(compact?" r22-compact":"")}>
    <div className="r22-row">
      <strong>{table.name}</strong><small>{table.rows.length} 条</small>
      <span className="r22-space"/>
      {mode==="rows"?<>
        <button onClick={openSetup}>设计字段</button>
        <button className="r22-main" onClick={()=>edit(-1)}>＋ 新增</button>
      </>:<button onClick={back}>取消</button>}
    </div>
    {mode==="rows"&&<>
      <div className="r22-row">
        <input className="r22-search" type="search" aria-label="筛选记录" placeholder="搜索全部字段" value={search}
          onChange={e=>{query(e.target.value);go(0)}}/>
        <select aria-label="按字段分组" value={group} onChange={e=>groupBy(+e.target.value)}>
          <option value={-1}>不分组</option>
          {table.fields.map((f,i)=><option key={f.name} value={i}>按{f.name}分组</option>)}
        </select>
      </div>
      {(rows.length>0||!!search)&&<div className="r22-summary" aria-label="筛选汇总">
        {totals.map((t,k)=><div key={k} className="r22-row">
          <b>{t.name}</b><small>{t.count} 条</small>
          {t.totals.map((v,i)=><span key={i}>{v.name} <b>{v.value}</b></span>)}
        </div>)}
        {!rows.length&&<small>未找到匹配项。</small>}
      </div>}
      <Rows table={table} rows={filtered.slice(current*pageSize,(current+1)*pageSize)} edit={edit} remove={remove}/>
      {!table.rows.length&&<div className="r22-empty">点击“新增”记录第一条，或导入现有 CSV。用“设计字段”定制表单。</div>}
      {rows.length>1&&<div className="r22-row">
        <select aria-label="记录排序" value={sort.column} onChange={e=>{order({column:+e.target.value,dir:1});go(0)}}>
          <option value={-1}>原始顺序</option>
          {table.fields.map((f,i)=><option key={f.name} value={i}>按{f.name}排序</option>)}
        </select>
        {field&&<button onClick={()=>{order({...sort,dir:-sort.dir});go(0)}}>{sort.dir>0?"升序 ↑":"降序 ↓"}</button>}
        {last>0&&<><button disabled={!current} onClick={()=>go(current-1)}>上一页</button>
          <small>{current+1} / {last+1}</small><button disabled={current===last} onClick={()=>go(current+1)}>下一页</button></>}
      </div>}
      <div className="r22-row">
        <button onClick={()=>{show("csv");paste(input);overwrite(!table.rows.length);warn("")}}>导入 CSV</button>
        <button disabled={!rows.length} onClick={()=>{
          const result=recordsCsv22(table,rows);
          if(result.length>120000){warn("共享内容超过 12 万字，请先筛选再发布。");return}
          emit(table.name+".csv",result);warn("");
        }}>共享{search?"筛选结果":" CSV"}</button>
        {previousAction}
      </div>
      {notice}
    </>}
    {mode==="edit"&&<form onSubmit={e=>{e.preventDefault();saveRow()}}>
      <div className="r22-form">{table.fields.map((f,i)=>
        <FormField key={f.name} field={f} value={draft[i]??""} set={v=>set(draft.map((x,j)=>i===j?v:x))}
          options={f.type==="tag"?[...new Set(table.rows.map(r=>r[i]).filter(Boolean))].slice(0,60):[]}/>)}</div>
      {notice}
      <button className="r22-main" type="submit">{position<0?"添加记录":"保存修改"}</button>
    </form>}
    {mode==="schema"&&<>
      <label>希望这张表管理什么？
        <textarea aria-label="表单需求" rows={2} value={request} maxLength={650} disabled={busy}
          onChange={e=>prompt(e.target.value)} placeholder="例如整理物品名称、数量和存放位置"/>
      </label>
      <div className="r22-row">
        {busy?<button onClick={()=>controller.current?.abort()}>停止生成</button>:
          <button onClick={suggest} disabled={!request.trim()}>请咚豆设计字段</button>}
        <small>仅把上面的文字交给本机模型。请核对后应用。</small>
      </div>
      <fieldset disabled={busy}>
        <label>表名<input aria-label="表名" value={schema.name} maxLength={42} onChange={e=>design({...schema,name:e.target.value})}/></label>
        {schema.fields.map((f,i)=><div key={i} className="r22-row r22-field">
          <input aria-label={"字段名 "+(i+1)} value={f.name} maxLength={42} placeholder="字段名" onChange={e=>patch(i,{name:e.target.value})}/>
          <select aria-label={"字段类型 "+(i+1)} value={f.type} onChange={e=>patch(i,{type:e.target.value as FieldType22})}>
            {types.map(t=><option key={t} value={t}>{fieldTypes22[t]}</option>)}
          </select>
          <button aria-label={"上移字段 "+(i+1)} disabled={!i} onClick={()=>insertOrMove(i,-1)}>↑</button>
          <button aria-label={"下移字段 "+(i+1)} disabled={i===schema.fields.length-1} onClick={()=>insertOrMove(i,1)}>↓</button>
          <button aria-label={"移除字段 "+(i+1)} disabled={schema.fields.length===1} onClick={()=>insertOrMove(i,0)}>×</button>
        </div>)}
        <button disabled={schema.fields.length>=24} onClick={()=>design({...schema,
          fields:[...schema.fields,{name:"",type:"text"}],source:[...schema.source,-1]})}>＋ 添加字段</button>
      </fieldset>
      {!!dropped.length&&!!table.rows.length&&<span className="r22-error">将移除 {dropped.join("、")} 列的内容。可取消返回。</span>}
      {notice}
      <button disabled={busy} className="r22-main" onClick={applySchema}>确认应用字段</button>
    </>}
    {mode==="csv"&&<>
      <label>粘贴 CSV 或从当前资源读取，首行为字段名
        <textarea aria-label="CSV 内容" maxLength={200000} rows={5} value={csv}
          onChange={e=>{paste(e.target.value);inspect(null);warn("")}}/>
      </label>
      <div className="r22-row">
        <button disabled={!input} onClick={()=>{paste(input);inspect(null);warn("")}}>取共享输入</button>
        <select aria-label="CSV 导入方式" value={replace?"replace":"append"}
          onChange={e=>{overwrite(e.target.value==="replace");inspect(null);warn("")}}>
          <option value="append">按列名追加</option><option value="replace">按 CSV 重建表</option>
        </select>
        <button disabled={!csv.trim()} onClick={()=>{
          try{const candidate=csvCandidate22(table,csv,replace);serializeRecords22(candidate);inspect(candidate);warn("")}
          catch(e){warn(err22(e));inspect(null)}
        }}>预览</button>
      </div>
      {notice}
      {preview&&<>
        <small>{replace?"重建将替换整张表":"追加到当前表"}，合计 {preview.rows.length} 条。以下预览前 5 条新增记录。</small>
        <Rows table={preview} rows={preview.rows.slice(replace?0:table.rows.length).slice(0,5).map((row,i)=>({row,i}))}/>
        <button className="r22-main" onClick={()=>{
          if(!replace||!table.rows.length||confirm("重建将覆盖现有全部字段和记录。继续吗？"))commit(preview,true);
        }}>确认导入</button>
      </>}
    </>}
  </section>;
}
