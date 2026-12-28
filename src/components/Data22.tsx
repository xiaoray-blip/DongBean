import {useEffect,useState} from "react";
import {readDev22,runDev22,describeDev22} from "../lib/dev22";
import {err22,reportNumbers} from "../lib/livingRun";
import {type Board} from "../lib/living";
export function Chart22({value,table}:{value:string;table?:string[][]}){
  const rows=table?.slice(0,2501)??value.trim().split(/\r?\n/).slice(0,1001).map(row=>row.split(/[,，;；\t]/).slice(0,36));
  const [column,choose]=useState(-1),[index,hover]=useState(0),[bar,toggle]=useState(false);
  useEffect(()=>{if(column>=(rows[0]?.length??0))choose(-1)},[column,rows]);
  if(rows.length<2)return null;
  const selected=column>=0?column:Math.max(0,rows[0].findIndex((_,i)=>i>0&&rows.slice(1).some(r=>r[i]?.trim()&&Number.isFinite(Number(r[i])))));
  const cols=rows[0].map((s,i)=>isFinite(Number(s))?"列 "+(i+1):s.slice(0,48));
  const values=rows.map((r,i)=>({n:table&&i===0?NaN:Number(r[selected]),label:r[0]?.slice(0,40),i})).filter(x=>x.label!==undefined&&Number.isFinite(x.n)&&rows[x.i][selected]?.trim());
  const min=Math.min(0,...values.map(v=>v.n)),max=Math.max(0,...values.map(v=>v.n));
  const y=(v:number)=>120-(v-min)/(max-min||1)*110;
  const step=480/Math.max(1,values.length);
  const pt=values[index]??values[0];
  return <section>
    <div className="lv-line"><select value={selected} aria-label="绘图数据列" onChange={e=>choose(Number(e.target.value))}>{cols.map((c,i)=><option value={i} key={i}>{c}</option>)}</select>
      <button onClick={()=>toggle(!bar)}>{bar?"折线":"柱状"}</button>
      <small>{pt?pt.label+" · "+pt.n:"请选数值列"}</small></div>
    {pt&&<svg width="100%" height="155" viewBox="0 0 500 135" preserveAspectRatio="none" role="img" aria-label="数据趋势"
      onPointerMove={e=>{const r=e.currentTarget.getBoundingClientRect();hover(Math.max(0,Math.min(values.length-1,Math.floor(((e.clientX-r.x)/r.width*500-10)/step))))}}>
      <path d={"M10 "+y(0)+" H490"} stroke="#9eafa9"/>
      {bar?values.map((x,i)=><rect key={i} x={10+i*step} y={y(Math.max(x.n,0))} height={Math.abs(y(0)-y(x.n))} width={step*.85} fill="#338176"/>):
      <polyline points={values.map((p,i)=>(10+step*(.5+i))+","+y(p.n)).join(" ")} stroke="#24786d" strokeWidth="2" fill="none"/>}
      <circle cx={10+step*(.5+values.indexOf(pt))} cy={y(pt.n)} r="4" fill="#c16940"/>
    </svg>}
  </section>;
}
export function Terminal22({b,value,edit,input,emit}:{b?:Board;value:string;edit:(v:string)=>void;input:string;emit:(n:string,t:string)=>void}){
  const [q,type]=useState(""),[busy,wait]=useState(false);
  const dev=b?.design.cells.find(c=>c.kind==="dev"),src=dev&&b?b.values[dev.id]:"",files=src?readDev22(src).files:[];
  const help="help · ls · cat 文件名 · input · stats · run · clear";
  const run=async()=>{
    const cmd=q.trim();if(!cmd||busy)return;
    wait(true);type("");
    let result="";
    try{
      if(cmd==="clear"){edit("");return}
      if(cmd==="help")result=help;
      else if(cmd==="ls")result=files.map(f=>f.name).join("\n")||"请在此空间添加开发与仿真面板。";
      else if(cmd.startsWith("cat "))result=files.find(f=>f.name===cmd.slice(4).trim())?.text||"当前工程中没有此文件。";
      else if(cmd==="input")result=input||"未选资源";
      else if(cmd==="stats")result=reportNumbers(input);
      else if(cmd==="run"){
        if(!src)throw Error("请在本空间添加开发与仿真面板。");
        if(!confirm("仅运行当前开发台的沙箱工程？\n"+describeDev22(src).slice(0,1200)))return;
        result=await runDev22(src,input);
      }else result="不支持系统命令。\n"+help;
    }catch(e){result=err22(e)}
    finally{wait(false)}
    edit(("$ "+cmd+"\n"+result+"\n\n"+value).slice(0,30000));
  };
  return <div className="lv-terminal"><small>限定在当前工程 · {help}</small>
    <form className="lv-line" onSubmit={e=>{e.preventDefault();void run()}}>
      <input aria-label="沙箱命令" className="lv-grow" placeholder="ls" value={q} onChange={e=>type(e.target.value)} maxLength={220}/>
      <button disabled={busy}>执行</button><button type="button" disabled={!value} onClick={()=>emit("终端记录",value)}>发布</button></form>
    <pre className="lv-text">{value||"输入 help 查看可用命令。"}</pre></div>;
}
