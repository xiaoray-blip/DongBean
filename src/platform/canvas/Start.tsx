import { Backdrop } from "../Backdrop";
import { Mark } from "../Valley";
import { LaunchArt, type Art } from "../LaunchArt";
import { findTools, type Destination } from "../Portal";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PlatformActionCallbacks } from "./contracts";

type Actions = Pick<PlatformActionCallbacks,
  "link" | "onIntent" | "onOpenNativeFilePicker" | "onQuickNavigate" | "openDesk">;

export default function OmniStartView({ cb }: { cb: Actions }) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [ask,setAsk]=useState(false);
  const [examples,showExamples]=useState(false);
  const [searching,showSearch]=useState(false);
  const [suggest,setSuggest]=useState(false);
  const [pick,highlight]=useState<number|null>(null);
  const tools=useMemo(()=>cb.link==="ready"&&!ask?findTools(text).slice(0,3):[],[cb.link,ask,text]);
  const active=pick??(tools[0]?.score>=4?0:-1);
  const expanded=suggest&&tools.length>0;
  function enterTool(to:Destination){
    setSuggest(false);highlight(null);setText("");cb.openDesk(to);
  }

  useEffect(() => {
    if(searching)inputRef.current?.focus();
  }, [searching]);

  function submit() {
    const q = text.trim();
    if (!q) {cb.openDesk("all");return}
    if (expanded&&tools[active]){enterTool(tools[active].item[0]);return}
    if(ask){cb.onIntent?.(q);return}
    // The catalog is the only authority for exact names, synonyms and ranking.
    if (tools[0]?.score >= 4) { enterTool(tools[0].item[0]); return; }
    cb.onIntent?.(q);
  }

  return (
    <div className="pf-omni-stage">
      <Backdrop/>
      <div className="pf-omni-center">
        {searching&&<><h1>今天想做点什么<span>？</span>
          <svg className="db-glints" viewBox="0 0 54 44" aria-hidden="true">
            <path d="M27 2q2 17 17 18-15 3-17 18-3-15-17-18Q24 18 27 2" fill="#ffb534" stroke="#fff8ce" strokeWidth="2.25"/>
            <path d="M46 24q1 8 8 9-7 1-8 10-1-9-8-10 7-1 8-9M9 3q1 6 6 7-5 1-6 6-1-5-6-6 5-1 6-7" fill="#fffef1"/>
          </svg>
        </h1>
        <div className="db-searchbox" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setSuggest(false)}}>
        <form className="pf-omni-form" onSubmit={e=>{e.preventDefault();submit()}}>
          <Mark name={ask?"chat":"search"} n={23}/>
          <input ref={inputRef} className="pf-omni-input" value={text} role="combobox" aria-autocomplete="list"
            aria-expanded={expanded} aria-controls={expanded?"db-local-options":undefined}
            aria-activedescendant={expanded&&active>=0?"db-tool-"+active:undefined}
            onChange={e=>{setText(e.target.value);highlight(null);setSuggest(true)}} onFocus={()=>setSuggest(true)} onKeyDown={e=>{
              if(e.nativeEvent.isComposing)return;
              if(e.key==="Escape"&&expanded){e.preventDefault();e.stopPropagation();setSuggest(false);highlight(null)}
              if(tools.length&&(e.key==="ArrowUp"||e.key==="ArrowDown")){
                e.preventDefault();setSuggest(true);
                highlight(e.key==="ArrowDown"?(active+1)%tools.length:active<=0?tools.length-1:active-1);
              }
            }}
            placeholder={ask?"问问咚豆，或说说你的想法…":"查找工具或描述需求"} aria-label={ask?"问咚豆":"查找本机工具或描述需求"} maxLength={2000}/>
          <button type="button" className="db-mode" aria-label={ask?"切换为搜索":"切换为问咚豆"} title={ask?"正在问咚豆，点此切回搜索":"切换到本机问答"} aria-pressed={ask} onClick={()=>{setAsk(!ask);inputRef.current?.focus()}}>
            <Mark name={ask?"check":"spark"} n={17}/>问咚豆
          </button>
          <button type="button" className="db-clip" aria-label="打开本机文件" title="打开本机文件" onClick={cb.onOpenNativeFilePicker}><Mark name="clip" n={20}/></button>
          <button type="submit" className="pf-omni-go" aria-label={text.trim()?"前往":"查找本机功能"}><Mark name={text.trim()?"send":"right"} n={22}/></button>
        </form>
        {expanded&&<div className="db-suggest" id="db-local-options" role="listbox" aria-label="打开本机功能">
          {tools.map(({item:[to,icon,label,desc]},idx)=>
           <button key={to} role="option" id={"db-tool-"+idx} aria-selected={active===idx} tabIndex={-1}
             onMouseDown={e=>e.preventDefault()} onClick={()=>enterTool(to)}>
             <Mark name={icon}/><b>{label}</b><small>{desc}</small><Mark name="right" n={16}/>
           </button>)}
        </div>}
        </div>
        </>}
        <div className="db-reentry" data-closed={!searching}>
          <button data-reopen-guide="" onClick={()=>cb.openDesk("welcome")}><Mark name="leaf" n={17}/>返回小岛</button>
          <button data-show-search="" onClick={()=>{showSearch(!searching);showExamples(false)}}><Mark name={searching?"close":"search"} n={17}/>{searching?"收起搜索":"搜索与问答"}</button>
          <button data-examples="" aria-expanded={examples} onClick={()=>showExamples(!examples)}>看看示例<Mark name="down" n={15}/></button></div>
        {examples&&<div className="pf-omni-whisper">
          {([
            ["paper","资料与计算示例",()=>cb.onQuickNavigate("chip")],
            ["art","自由创作空间",()=>cb.onQuickNavigate("free")],
            ["game","专注娱乐",()=>cb.onQuickNavigate("entertainment")],
            ["folder","打开本机文件",cb.onOpenNativeFilePicker],
          ] as [Art,string,()=>void][]).map(([icon,title,go])=><button type="button" key={icon} onClick={go}><i><LaunchArt kind={icon}/></i><strong>{title}</strong></button>)}
        </div>}
      </div>
    </div>
  );
}
