import {useEffect,useRef,useState} from "react";
import {cleanLife22,day22,due22,localMinute22,month22,parseLife22,validWhen22,type Appointment22,type LifeData22} from "../lib/life22";
import "./Life22.css";

type Props={active:boolean;value:string;onChange:(s:string)=>void;privateMode:boolean;notice:(s:string)=>void;openSite:(name:string,url:string)=>void};
const withTime=(day:string,hour:string)=>day+"T"+hour;
const dayOf=(e:Appointment22)=>e.when.slice(0,10);
const errorText=(e:unknown)=>String((e as Error)?.message||e).slice(0,120);

function Photo22(){
  const input=useRef<HTMLInputElement>(null);
  const [photo,set]=useState<{name:string;url:string}|null>(null);
  const [error,warn]=useState("");
  const rev=useRef(0);
  useEffect(()=>()=>{rev.current++},[]);
  useEffect(()=>()=>{if(photo)URL.revokeObjectURL(photo.url)},[photo]);
  async function pick(file?:File){
    if(!file)return;
    const ticket=++rev.current;
    warn("");
    try{
      if(file.size>8*1024*1024)throw Error("图片请控制在 8 MB 内。");
      const h=String.fromCharCode(...new Uint8Array(await file.slice(0,12).arrayBuffer()));
      if(ticket!==rev.current)return;
      const ok=file.type==="image/jpeg"&&h.startsWith("\xff\xd8\xff") ||
        file.type==="image/png"&&h.startsWith("\x89PNG\r\n\x1a\n") ||
        file.type==="image/webp"&&h.startsWith("RIFF")&&h.endsWith("WEBP");
      if(!ok)throw Error("请选用 PNG、JPG 或 WebP 图片。");
      set({name:file.name,url:URL.createObjectURL(file)});
    }catch(e){if(ticket===rev.current)warn(errorText(e))}
  }
  return <>
    <input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp"
      onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";void pick(f)}}/>
    <button onClick={()=>input.current?.click()} title="本次预览，不保存路径和图片">本机看图</button>
    {photo&&<div className="life22-photo">
      <div className="life22-line"><span>{photo.name}</span><button onClick={()=>{rev.current++;set(null)}}>关闭预览</button></div>
      <img src={photo.url} alt={photo.name} onError={()=>{warn("图片解码失败。");set(null)}}/>
      <small>仅在此面板预览，不加入日程与共享资源。</small>
    </div>}
    {error&&<small role="alert">{error}</small>}
  </>;
}

export function Life22({active,value,onChange,privateMode,notice,openSite}:Props){
  const [now,setNow]=useState(()=>new Date());
  const [selected,choose]=useState(()=>day22(new Date()));
  const [draft,edit]=useState<Appointment22|null>(null);
  const [error,warn]=useState("");
  const [everything,all]=useState(false);
  const [search,filter]=useState("");
  const callbacks=useRef({onChange,notice});
  callbacks.current={onChange,notice};
  useEffect(()=>{
    if(!active)return;
    let state:LifeData22;
    try{state=parseLife22(value)}catch{return}
    const tick=()=>{
      const date=new Date();
      setNow(last=>localMinute22(last)===localMinute22(date)?last:date);
      if(document.hidden)return;
      const due=due22(state,date);
      if(!due.length)return;
      state={...state,events:state.events.map(e=>due.includes(e)?{...e,seen:true}:e)};
      callbacks.current.onChange(JSON.stringify(state));
      callbacks.current.notice("日程提醒 · "+due[0].title.slice(0,46)+(due.length>1?" 等 "+due.length+" 项":""));
    };
    const token=window.setInterval(tick,5000);
    const initial=window.setTimeout(tick,250);
    document.addEventListener("visibilitychange",tick);
    return ()=>{
      clearInterval(token);clearTimeout(initial);
      document.removeEventListener("visibilitychange",tick);
    };
  },[active,value]);
  let data:LifeData22;
  try{data=parseLife22(value)}catch(e){return <div role="alert">{errorText(e)}</div>}
  const today=day22(now), [year,month]=selected.split("-").map(Number);
  const days=month22(selected);
  const events=data.events.filter(e=>(everything||dayOf(e)===selected)&&
    (e.title+" "+e.note+" "+e.when).toLowerCase().includes(search.toLowerCase().trim()));
  const pending=data.events.find(e=>!e.done&&e.when>=localMinute22(now));
  function jump(day:string){
    choose(day);all(false);filter("");
  }
  function move(n:number){
    const d=new Date(year,month+n-1,1,12);
    if(d.getFullYear()>=1000&&d.getFullYear()<=9999)jump(day22(d));
  }
  function change(next:LifeData22){
    try{
      if(next.events.length>500||JSON.stringify(next).length>180000)throw Error("日程已满，请清理已完成的旧记录。");
      onChange(cleanLife22(JSON.stringify(next)));warn("");return true;
    }catch(e){warn(errorText(e));return false}
  }
  function update(next:Appointment22){
    const entries=data.events.some(e=>e.id===next.id)?data.events.map(e=>e.id===next.id?next:e):[...data.events,next];
    return change({...data,events:entries});
  }
  function add(){
    const base=selected===today?localMinute22(new Date(Date.now()+30*60000)):withTime(selected,"09:00");
    edit({id:crypto.randomUUID(),when:base,title:"",note:"",done:false,seen:false,notify:true});warn("");
  }
  function submit(){
    if(!draft)return;
    if(!draft.title.trim()){warn("请填写日程标题。");return}
    if(!validWhen22(draft.when)||localMinute22(new Date(draft.when))!==draft.when){
      warn("请选择有效的本地日期和时间。");return;
    }
    const old=data.events.find(e=>e.id===draft.id);
    if(update({...draft,seen:old?.when===draft.when?old.seen:false})){
      edit(null);jump(dayOf(draft));
    }
  }
  return <section className="life22" aria-label="生活日历">
    <div className="life22-line">
      <button aria-label="上个月" onClick={()=>move(-1)}>‹</button>
      <strong>{year} 年 {month} 月</strong>
      <button aria-label="下个月" onClick={()=>move(1)}>›</button>
      <span className="life22-space"/>
      <button onClick={()=>jump(today)}>今天</button>
      <button disabled={!!draft} className="life22-primary" onClick={add}>＋ 日程</button>
    </div>
    <div className="life22-month">
      {Array.from("一二三四五六日").map(d=><small key={d}>{d}</small>)}
      {days.map((day,i)=>day?<button key={day} aria-label={day} aria-current={day===today?"date":undefined}
        aria-pressed={day===selected} onClick={()=>jump(day)}>
        {Number(day.slice(-2))}
        {data.events.some(e=>dayOf(e)===day&&!e.done)&&<i/>}
      </button>:<span key={i}/>)}
    </div>
    {draft?<form onSubmit={e=>{e.preventDefault();submit()}}>
      <label>日程标题<input aria-label="日程标题" required maxLength={100} placeholder="例如晚饭后去散步"
        value={draft.title} onChange={e=>edit({...draft,title:e.target.value})}/></label>
      <label>本地时间<input aria-label="日程时间" type="datetime-local" required min="1000-01-01T00:00" max="9999-12-31T23:59"
        value={draft.when} onChange={e=>edit({...draft,when:e.target.value})}/></label>
      <label>备注<textarea rows={2} maxLength={800} value={draft.note} onChange={e=>edit({...draft,note:e.target.value})}/></label>
      <div className="life22-line">
        <label><input type="checkbox" checked={draft.notify} onChange={e=>edit({...draft,notify:e.target.checked})}/> 到时提示</label>
        <span className="life22-space"/>
        <button type="button" onClick={()=>{edit(null);warn("")}}>取消</button>
        <button type="submit" className="life22-primary">保存日程</button>
      </div>
    </form>:<>
      {pending&&<button className="life22-next" onClick={()=>jump(dayOf(pending))}>下一项　{pending.when.replace("T"," ")} · {pending.title}</button>}
      <div className="life22-line">
        <button aria-pressed={!everything} onClick={()=>all(false)}>{selected.slice(5)}</button>
        <button aria-pressed={everything} onClick={()=>all(true)}>全部日程</button>
        <input type="search" aria-label="搜索日程" placeholder="搜索" value={search} onChange={e=>filter(e.target.value)}/>
      </div>
      {!events.length&&<small>没有符合条件的日程。</small>}
      <div className="life22-list">
        {events.map(e=><article key={e.id}>
          <label><input type="checkbox" checked={e.done} aria-label={"完成 "+e.title}
            onChange={()=>update({...e,done:!e.done})}/>
            <b>{e.done?<s>{e.title}</s>:e.title}</b></label>
          <div className="life22-line">
            <small>{everything?e.when.replace("T"," "):e.when.slice(11)} · {e.done?"已完成":e.seen?"已提示":
              e.when<localMinute22(now)?"已过期":e.notify&&data.enabled?"到时提示":"静音"}</small>
            <span className="life22-space"/>
            <button onClick={()=>edit(e)}>编辑</button>
            <button onClick={()=>{if(confirm("移除这条日程？"))change({...data,events:data.events.filter(item=>item.id!==e.id)})}}>删除</button>
          </div>
          {e.note&&<p>{e.note}</p>}
        </article>)}
      </div>
    </>}
    {error&&<span role="alert">{error}</span>}
    <label><input type="checkbox" checked={data.enabled} onChange={e=>change({...data,enabled:e.target.checked})}/> 开启应用内提醒</label>
    <small>仅本空间打开且咚豆可见时，在到期当分钟轻提示，不发系统通知。{privateMode?"隐私模式的日程仅在本次有效。":""}</small>
    <div className="life22-line">
      <button title="联网打开中国天气网" onClick={()=>openSite("中国天气网","https://www.weather.com.cn/")}>查天气 ↗</button>
      <Photo22/>
    </div>
  </section>;
}
