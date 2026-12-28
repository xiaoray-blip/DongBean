import {useRef} from "react";
import {createPortal} from "react-dom";
import type {WorldTask} from "../lib/worldNeeds";
import {TaskResources} from "../space/TaskResources";
import {DecisionReceipt} from "./adaptive/DecisionEvidence";
import type {Allocation} from "./adaptive/evidence";
import {Mark} from "./Valley";
const modules:Record<WorldTask,[string,string]>={
  study:["阅读","查资料、摘录与练习"],
  compare:["表格","对比数据与图表"],
  create:["工坊","制作与测试小工具"],
  media:["影音","播放、标记与剪辑"],
  board:["画室","绘画与图片整理"],
  focus:["专注","计时与休息"]
};

type Props = {
  kind: WorldTask;
  allocation?:Allocation;
  active:boolean;
  topic?:string;
  lesson?:boolean;
  quiet:boolean;
  onSwitch:(kind:WorldTask)=>void;
  openTools:()=>void;
  suspended?:(active:boolean)=>void;
};

function ModuleOverview({kind,active,onSwitch,openTools,allocation}:Props){
  const menu=useRef<HTMLDialogElement>(null);
  function pick(next:WorldTask){
    menu.current?.close();
    if(next!==kind)onSwitch(next);
  }
  return <>
    <button data-module-overview="" data-current-module={kind} disabled={!active}
      type="button" aria-haspopup="dialog" title="查看所有模块" onClick={()=>menu.current?.showModal()}>
      <Mark name="grid" n={16}/>{modules[kind][0]}<Mark name="down" n={14}/>
    </button>
    {createPortal(<dialog ref={menu} className="tr-modules" aria-label="任务模块">
      <header><h2>任务模块</h2><button type="button" onClick={()=>menu.current?.close()}>返回</button></header>
      <DecisionReceipt kind="plan" value={allocation}/>
      <div>{(Object.keys(modules) as WorldTask[]).map(id=>
        <button key={id} type="button" data-module-item={id} aria-current={id===kind?"page":undefined}
          onClick={()=>pick(id)}><b>{modules[id][0]}{id===kind?" · 当前":""}</b><small>{modules[id][1]}</small></button>)}
      </div>
      <button type="button" data-module-tools="" onClick={()=>{menu.current?.close();openTools()}}>查看工作空间与全部功能 ›</button>
    </dialog>,document.body)}
  </>;
}

// Only the outer task creates a resource bar. Embedded editors share the same
// discard guard as their own close button and never create recursive shelves.
export default function ResourceShelf(props:Props){
  const {kind,active,quiet,lesson,topic,suspended}=props;
  return <TaskResources kind={kind==="board"?"draw":kind} board={"service-"+kind} active={active}
    label={modules[kind][0]} menu={<ModuleOverview {...props}/>} suspended={suspended}
    topic={topic||(lesson&&kind==="media"?"视频剪辑教学":undefined)} quiet={quiet||kind==="focus"}
    />;
}
