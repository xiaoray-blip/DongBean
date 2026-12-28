import { useState, type CSSProperties } from "react";
import { canvasModes22, type CanvasKind22 } from "../lib/canvas22";
import type { Flow36, Step36 } from "../lib/draft36";
import type { Scene36 } from "../lib/scenes36";
import { panels } from "../lib/living";
import { days } from "../lib/dayV2";
import { Icon } from "./Art36";
import "./Preview37.css";

type Start = Scene36["start"];
type Tone = Scene36["tone"];
type Props = {
  flows: Flow36[];
  select: (i: number) => void;
  selected: number;
  start: Start;
  tone: Tone;
  dock: boolean;
  motion: boolean;
  reasons: string[];
  onRemove: (i: number) => void;
  onMode: (mode: CanvasKind22) => void;
  onStart: (start: Start) => void;
  onDock: (dock: boolean) => void;
  onTone: (tone: Tone) => void;
};
const starts: Record<Start,string> = {
  schedule:"跟随时段", last:"继续上次", desk:"我的桌面", room:"咚豆的房间"
};
const tones: Record<Tone,string> = { lake:"青湖", linen:"暖纸", ink:"夜色" };
const modeHints: Record<CanvasKind22,string> = {
  grid:"并排看，方便对照", single:"一次专注一件事", float:"拖动、调整每扇窗口",
  plane:"缩放画布，铺开思路", cards:"把每一步排成卡片", swipe:"上下刷动，一步一步来", desktop:"从图标打开所需窗口"
};
const titleOf = (flow:Flow36) => flow.title.trim() || flow.steps.find(s=>s.label.trim())?.label || "未命名安排";
const labelOf = (step:Step36) => step.label.trim() || (step.kind ? panels[step.kind][0] : "待选择工具");
const timing = (f:Flow36) => [days[f.day], f.at || "不定时"].filter(Boolean).join(" · ");

function Mountains(){
  return <svg aria-hidden="true" className="pv37-horizon" viewBox="0 0 640 180" preserveAspectRatio="none">
    <circle cx="515" cy="51" r="19" fill="var(--pv-sun)"/>
    <path fill="var(--pv-ridge)" opacity=".34" d="M0 24l93 40 26-6 96 26 74 12 93-8 79-22 22 7 79-28 78-25v126H0Z"/>
    <path fill="var(--pv-ridge)" opacity=".7" d="M0 51q68 22 107 31l22-3q100 34 174 30Q455 110 640 45v81H0Z"/>
    <path fill="var(--pv-water)" d="M0 114h640v66H0Z"/>
    {[0,1,2,3,4,5,6,7,8,9,10].map(i=><path key={i} d={"M"+(55+i*167%540)+" "+(117+i*13%60)+"h"+(18+i*2)} stroke="#fff" opacity=".45" strokeLinecap="round"/>)}
    <path fill="var(--pv-evergreen)" opacity=".68" d="M0 67Q36 96 87 99L219 121Q53 128 0 151ZM640 69Q606 95 561 102L437 119Q578 129 640 158Z"/>
    <path fill="var(--pv-evergreen)" d="M0 110q46 29 116 35T304 180H0ZM640 104q-33 28-108 35t-158 41h266Z"/>
    <path d="M113 36q6-2 10 4q3-8 10-6m10-13q4-1 7 3q2-6 7-5" fill="none" stroke="var(--pv-evergreen)" strokeWidth="1.6" strokeLinecap="round"/>
  </svg>;
}

// Small inert illustrations. No tool instances, personal data or network requests.
function Sketch({kind}:{kind:Step36["kind"]}){
  if(!kind)return <span className="pv37-pending">待选择工具</span>;
  if(kind==="player"||kind==="board")return <span className="pv37-video">
    <Mountains/>{kind==="player"&&<i/>}
  </span>;
  if(kind==="record")return <svg className="pv37-wave" viewBox="0 0 180 54" aria-hidden>
    <path stroke="currentColor" strokeWidth="2" fill="none" d="M1 25H17V7H36V25H57V7H75V25H96V7H114V25H134V7H153V25H179M1 48H40V35H91V48H136V35H179"/>
  </svg>;
  if(kind==="game")return <span className="pv37-board">{Array.from({length:28},(_,i)=><i key={i}/>)}</span>;
  if(["data","records","life","launch"].includes(kind)){
    return <span className={"pv37-cells pv37-"+kind}>{Array.from({length:20},(_,i)=><i key={i}/>)}</span>;
  }
  if(kind==="talk")return <span className="pv37-chat"><i/><i/><i/></span>;
  return <span className={"pv37-lines pv37-"+kind}>
    {[52,87,69,77,43].map(n=><i key={n} style={{width:n+"%"}}/>)}
  </span>;
}

function DesktopPreview({flow,tone,dock}:{flow?:Flow36;tone:Tone;dock:boolean}){
  const [current,setCurrent]=useState(0);
  const steps=flow?.steps??[];
  const active=Math.min(current,Math.max(0,steps.length-1));
  const mode=flow?.mode;
  const paged=mode==="single"||mode==="swipe";
  const capacity=paged?1:mode==="desktop"?8:mode==="plane"||mode==="cards"?6:4;
  const first=Math.floor(active/capacity)*capacity;
  const visible=steps.slice(first,first+capacity);
  const advance=(d:number)=>setCurrent((active+d+steps.length)%steps.length);
  const currentStep=steps[active];
  const stepHint=currentStep?.kind?panels[currentStep.kind][0]:"待选择工具";
  return <div className="pv37-desktop" data-skin={tone} data-view={mode} data-docked={dock}>
    <Mountains/>
    {flow&&currentStep?
      <>
        <div className="pv37-bar">
          <span>{mode&&modeHints[mode]}</span>
          <div className="pv37-cycle">
            {steps.length>1&&<button type="button" aria-label="预览上一步" onClick={()=>advance(-1)}>‹</button>}
            <span title={labelOf(currentStep)+" · "+stepHint}>{active+1}/{steps.length}　{stepHint}</span>
            {steps.length>1&&<button type="button" aria-label="预览下一步" onClick={()=>advance(1)}>›</button>}
          </div>
        </div>
        <div className="pv37-surface" data-count={visible.length}>
          {visible.map((s,i)=>{
            const j=i+first;
            const activeStep=j===active;
            return <button type="button" key={j} title={labelOf(s)} onClick={()=>setCurrent(j)}
              style={{"--offset":i,"--stack":activeStep?10:visible.length-i} as CSSProperties}
              aria-label={"预览第 "+(j+1)+" 步，"+labelOf(s)} aria-pressed={activeStep} className="pv37-window">
              <span className="pv37-windowbar">
                <Icon id={s.kind||"settings"} n={14}/><strong>{labelOf(s)}</strong>
              </span>
              {mode!=="desktop"&&<span className="pv37-ghost" aria-hidden><Sketch kind={s.kind}/></span>}
            </button>;
          })}
        </div>
      </>:<div className="pv37-unset">{flow?"还没有安排步骤":"先留一张空白桌面"}</div>}
    {dock?<span className="pv37-dock" aria-hidden>
      {["home","apps","spaces","flows","files","partner","room"].map(id=><Icon key={id} id={id} n={13}/>)}
    </span>:<span className="pv37-handle" aria-hidden/>}
  </div>;
}

export function Preview37({flows,select,selected,start,tone,dock,motion,reasons,onRemove,onMode,onStart,onDock,onTone}:Props){
  const flow=flows[selected];
  const reason=reasons[selected]?.trim();
  return <section className="meet37-proposal" aria-label="个人流程与界面预览" data-animated={motion}>
    <div className="pv37-top"><strong>{flows.length?"你的日常安排":"你的桌面"}</strong><span>仅预览，不会启动应用</span></div>
    {!!flows.length&&<div role="group" aria-label="选择一条安排预览" className="pv37-plans">
      {flows.map((item,i)=>{
        const title=titleOf(item);
        const one=item.steps.length===1?item.steps[0]:undefined;
        const sequence=one?.kind&&labelOf(one)===title?panels[one.kind][0]:item.steps.map(labelOf).join(" → ");
        return <div key={i} className="pv37-plan" data-selected={selected===i}>
          <button type="button" data-plan37={i} aria-pressed={selected===i} onClick={()=>select(i)} className="pv37-select">
            <span className="pv37-date">{days[item.day]||"未指定"}<strong>{item.at||"不定时"}</strong></span>
            <span className="pv37-description">
              <strong title={title}>{title}</strong>
              <span title={sequence}>{sequence||"待补充步骤"}</span>
            </span>
          </button>
          <button type="button" data-remove37={i} className="pv37-remove"
            aria-label={"从建议中移除"+title+"，"+timing(item)} title="从建议中移除" onClick={()=>onRemove(i)}>
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M5 5L15 15M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
          </button>
        </div>;
      })}
    </div>}
    {flow&&reason&&<div className="pv37-reason" aria-live="polite">
      <Icon id="forge" n={16}/><span>{reason}</span>
    </div>}
    {flow&&<div className="pv37-header">
      <strong title={titleOf(flow)}>{titleOf(flow)}</strong>
      <select aria-label="布局方式" data-mode37="" value={flow.mode} onChange={e=>onMode(e.target.value as CanvasKind22)}>
        {(Object.keys(canvasModes22) as CanvasKind22[]).map(mode=><option key={mode} value={mode}>{canvasModes22[mode]}</option>)}
      </select>
    </div>}
    <DesktopPreview key={selected} flow={flow} dock={dock} tone={tone}/>
    {flow&&flow.steps.length>1&&<details className="pv37-steps">
      <summary>查看全部 {flow.steps.length} 步</summary>
      <ol>{flow.steps.map((step,i)=><li key={i}>{labelOf(step)}<small>{step.kind?panels[step.kind][0]:"待选择工具"}</small></li>)}</ol>
    </details>}
    <div className="pv37-options">
      <label>打开时
        <select aria-label="启动方式" data-start37="" value={start} onChange={e=>onStart(e.target.value as Start)}>
          {(Object.keys(starts) as Start[]).map(k=><option key={k} value={k}>{starts[k]}</option>)}
        </select>
      </label>
      <div className="pv37-tones" role="group" aria-label="桌面配色">
        {(Object.keys(tones) as Tone[]).map(t=><button type="button" onClick={()=>onTone(t)} key={t}
          data-tone37={t} aria-pressed={tone===t}><i aria-hidden/>{tones[t]}</button>)}
      </div>
      <label><input data-dock37="" type="checkbox" checked={dock} onChange={e=>onDock(e.target.checked)}/>常驻底栏</label>
    </div>
  </section>;
}
