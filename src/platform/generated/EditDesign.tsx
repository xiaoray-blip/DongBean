import {useState} from "react";
import type {Design,Field,Step,View,Capability} from "../../lib/service/platform/contract";
import {fieldTypes,viewTypes,outputType,problem,runnable} from "./model";

// IDs don't get recycled after removing an input. An explicit rename keeps
// its identity, deleting and adding a different field never inherits a value.
const key=(prefix:string)=>prefix+crypto.randomUUID().replaceAll("-","");
const patch=<T extends {id:string},>(items:T[],id:string,change:Partial<T>)=>items.map(item=>item.id===id?{...item,...change}:item);
const without=<T extends {id:string},>(items:T[],id:string)=>items.filter(item=>item.id!==id);
const ports=(cap?:Capability)=>cap?.ports??(cap?.input==="none"?[]:[{label:"使用",type:cap?.input}]);
function connect(cap:Capability,sources:{id:string}[]){
  if(cap.id==="local.record"||cap.id==="local.join")return sources.map(f=>f.id);
  return ports(cap).map((_,i)=>sources.at(i===0?-1:i-1)?.id??"");
}
type Props={design:Design;catalog:Capability[];apply:(value:Design)=>void;cancel:()=>void};
export function EditDesign({design,catalog,apply,cancel}:Props){
  const [draft,set]=useState(design);
  const {fields,steps,views}=draft;
  const tools=catalog.filter(runnable);
  const [tool,pick]=useState(tools[0]?.id);
  const change=(partial:Partial<Design>)=>set({...draft,...partial});
  const setFields=(next:Field[])=>change({fields:next,steps:steps.map(s=>s.op==="local.record"?{...s,from:next.map(f=>f.id)}:s)});
  const field=(id:string,edit:Partial<Field>)=>setFields(patch(fields,id,edit));
  const step=(id:string,edit:Partial<Step>)=>change({steps:patch(steps,id,edit)});
  const view=(id:string,edit:Partial<View>)=>change({views:patch(views,id,edit)});
  const shift=(i:number,by:number)=>{
    const next=[...steps];
    next.splice(i+by,0,...next.splice(i,1));change({steps:next});
  };
  const append=()=>{
    const cap=tools.find(c=>c.id===tool);
    if(!cap)return;
    const id=key("s");
    const from=connect(cap,cap.id==="local.record"?fields:[...fields,...steps]);
    change({steps:[...steps,{id,op:cap.id,label:cap.label,from}],views:views.length===12?views:
      [...views,{id:key("v"),type:outputType(cap),label:cap.label,from:id}]});
  };
  const error=problem(draft);
  return <section className="gm-card gm-editor" data-module-editor="">
    <label>名称<input maxLength={48} value={draft.title} onChange={e=>change({title:e.target.value})}/></label>
    <h3>录入内容</h3>
    <label><input type="checkbox" checked={!!draft.repeat} onChange={e=>change({repeat:e.target.checked})}/>逐条记录</label>
    {fields.map(f=><div className="gm-actions" key={f.id}>
      <input data-module-label="" value={f.label} aria-label="栏目名" maxLength={40} onChange={e=>field(f.id,{label:e.target.value})}/>
      <select value={f.type} aria-label="字段类型" onChange={e=>field(f.id,{type:e.target.value as Field["type"],options:e.target.value==="select"?["选项一","选项二"]:undefined})}>
        {Object.entries(fieldTypes).map(([t,name])=><option key={t} value={t}>{name}</option>)}
      </select>
      {f.type==="select"&&<input aria-label="用逗号分隔选项" value={f.options?.join(",")??""} onChange={e=>field(f.id,{options:e.target.value.split(/[,，]/)})}/>}
      <label><input type="checkbox" checked={f.required} onChange={e=>field(f.id,{required:e.target.checked})}/>必填</label>
      <button data-module-remove-field="" onClick={()=>setFields(without(fields,f.id))}>删除栏目</button>
    </div>)}
    <button data-module-add-field="" disabled={fields.length>=16} onClick={()=>setFields([...fields,{id:key("f"),label:"新栏目",type:"text",required:false}])}>＋ 添加栏目</button>
    <h3>如何处理</h3><p>选择本机已开放的能力和对应材料。逐步从上往下执行。</p>
    {steps.map((s,i)=>{
      const cap=tools.find(t=>t.id===s.op);
      const sources=[...fields,...steps.slice(0,i)];
      const args=ports(cap);
      return <section className="gm-step" data-module-editor-step="" key={s.id}>
        <div className="gm-actions">
          <strong>{i+1}</strong>
          <select aria-label="处理能力" value={s.op} onChange={e=>{
            const picked=tools.find(t=>t.id===e.target.value);
            if(picked)step(s.id,{op:picked.id,label:picked.label,columns:undefined,from:connect(picked,picked.id==="local.record"?fields:sources)});
          }}>{!cap&&<option value={s.op}>此能力当前不可用</option>}
            {tools.map(t=><option value={t.id} key={t.id}>{t.label}</option>)}</select>
          <button disabled={i===0} onClick={()=>shift(i,-1)}>上移</button>
          <button disabled={i===steps.length-1} onClick={()=>shift(i,1)}>下移</button>
          <button data-module-remove-step="" onClick={()=>change({steps:without(steps,s.id),views:views.filter(v=>v.from!==s.id)})}>删除步骤</button>
        </div>
        {cap&&<small>{cap.description}</small>}
        <div className="gm-actions">
          {s.op==="local.record"?<span>使用全部录入栏目</span>:s.op==="local.join"?sources.map(({id,label})=>
            <label key={id}><input type="checkbox" checked={s.from.includes(id)} onChange={e=>step(s.id,
              {from:e.target.checked?[...s.from,id]:s.from.filter(k=>k!==id)})}/>{label}</label>):
          args.slice(0,Math.max(0,args.length-(s.columns?.length??0))).map((p,j)=>
            <label key={j}>{p.label}<select data-module-from="" value={sources.some(f=>f.id===s.from[j])?s.from[j]:""} onChange={e=>{
              const from=[...s.from];from[j]=e.target.value;step(s.id,{from});
            }}>
              <option value="">选择来源</option>
              {sources.map(f=><option value={f.id} key={f.id}>{f.label}</option>)}
            </select></label>)}
          {s.columns?.map((column,j)=><label key={j}>按列<input value={column} onChange={e=>step(s.id,{columns:s.columns?.map((x,k)=>k===j?e.target.value:x)})}/></label>)}
        </div>
      </section>;
    })}
    <div className="gm-actions">
      <select aria-label="要新增的能力" data-module-capability="" value={tool} onChange={e=>pick(e.target.value)}>
        {tools.map(t=><option value={t.id} key={t.id}>{t.label}</option>)}
      </select>
      <button data-module-add-step="" disabled={!tool||steps.length>=12} onClick={append}>＋ 添加步骤</button>
    </div>
    <h3>结果展示</h3>
    {views.map(v=><div className="gm-actions" key={v.id}>
      <input aria-label="结果标题" value={v.label} onChange={e=>view(v.id,{label:e.target.value})}/>
      <select aria-label="结果内容" value={v.from} onChange={e=>view(v.id,{from:e.target.value})}>
        {steps.map(s=><option value={s.id} key={s.id}>{s.label}</option>)}
      </select>
      <select aria-label="呈现方式" value={v.type} onChange={e=>view(v.id,{type:e.target.value as View["type"]})}>
        {Object.entries(viewTypes).map(([t,name])=><option key={t} value={t}>{name}</option>)}
      </select>
      <button onClick={()=>change({views:without(views,v.id)})}>删除展示</button>
    </div>)}
    <button disabled={views.length>=12||!steps.length} onClick={()=>change({views:[...views,{id:key("v"),label:"新结果",type:"text",from:steps.at(-1)!.id}]})}>＋ 添加展示</button>
    {error&&<p role="status">{error}</p>}
    <div className="gm-actions">
      <button data-module-apply="" disabled={!!error} className="gm-primary" onClick={()=>apply(draft)}>核对并应用</button>
      <button onClick={cancel}>取消修改</button>
    </div>
  </section>;
}
