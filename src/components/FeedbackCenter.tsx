import {useEffect,useState} from "react";
import {feedback,feedbackEngines,feedbackHost,type FeedbackEngine,type FeedbackOptions,type FeedbackState} from "../lib/unifiedFeedback";
import type {RoomPanelProps} from "../space/Room36";
import {platformCategory} from "../lib/platformCategory";
import {DetailHistory} from "./DetailHistory";
import {FeedbackActions} from "./FeedbackActions";

type Props = Pick<RoomPanelProps,"data"|"task"|"go"|"notice">;
const describe = (e:unknown)=>e instanceof Error?e.message:"未能读取本机反馈。";
const engines = Object.keys(feedbackEngines) as FeedbackEngine[];

export function FeedbackCenter({data,task,go,notice}:Props){
  const [state,setState]=useState<FeedbackState>();
  const [loadedFor,loaded]=useState<typeof data>();
  const [error,report]=useState("");
  const [draft,edit]=useState<FeedbackOptions>();
  const [engine,choose]=useState<FeedbackEngine>("needs");
  const [clearing,confirmClear]=useState(false);
  useEffect(()=>{
    let active=true;
    if(feedbackHost())void feedback({action:"status"}).then(next=>{
      if(active){setState(next);report("");edit(undefined);loaded(data)}
    }).catch(e=>{if(active){setState(undefined);report(describe(e))}});
    const stop=window.dongBeanEngine?.onInterrupted?.(()=>{
      active=false;setState(undefined);edit(undefined);report("授权已中断，请刷新房间。");
    });
    return ()=>{active=false;stop?.()};
  },[data]);
  if(!feedbackHost())return <p>私密会话和独立网页中不使用本机反馈。</p>;
  if(error)return <p role="alert">{error}</p>;
  if(!state||loadedFor!==data)return <p role="status">正在读取本机学习设置…</p>;
  const {enabled,habits,memory,includePreferences}=draft??state;
  const resourceMemory=enabled&&habits&&memory&&(draft??state).resourceMemory===true;
  const detailMemory=enabled&&habits&&memory&&(draft??state).detailMemory===true;
  const assistMemory=enabled&&habits&&memory&&(draft??state).assistMemory===true;
  const platformMemory=enabled&&habits&&memory&&(draft??state).platformMemory===true;
  const platformResearch=platformMemory&&(draft??state).platformResearch===true;
  const options:FeedbackOptions={enabled,habits,memory,resourceMemory,detailMemory,assistMemory,platformMemory,platformResearch,includePreferences};
  const dirty=(Object.keys(options) as (keyof FeedbackOptions)[]).some(key=>options[key]!==Boolean(state[key]));
  const canObserve=state.learningAllowed&&state.needsAllowed;
  const counts=state.ratings[engine];
  const total=Object.values(state.ratings).reduce((sum,row)=>sum+row.up+row.down,0);
  return <article data-feedback-center="">
    <div className="r36line">
      <h3>反馈与偏好</h3>
      <small>{state.enabled?"本机已开启":"未开启"}</small>
    </div>
    {!state.persistence?<>
      <p>先在偏好中开启本机加密档案，再选择是否保留反馈和学习习惯。</p>
      <button type="button" onClick={()=>go("enableContinuity")}>设置本机加密档案</button>
    </>:<>
      <p>评价用于统计效果和触发已授权的复验。经你核对的问答和筛选通过的偏好可供本机 LoRA 使用。私密会话不参与。</p>
      <label><input data-feedback-option="enabled" type="checkbox" checked={enabled}
        onChange={e=>edit({enabled:e.target.checked,habits:false,memory:false,resourceMemory:false,detailMemory:false,assistMemory:false,platformMemory:false,platformResearch:false,includePreferences:false})}/>
        接收各引擎的评价与纠正</label>
      {enabled&&(state.enabled||canObserve)&&<>
        {!canObserve?<div className="r36line">
          <small>归纳偏好还需要开启习惯学习与需求发现。</small>
          <button type="button" onClick={()=>go("settings",{learn:true,needs:true})}>核对并开启两项权限</button>
        </div>:<label><input data-feedback-option="habits" type="checkbox" checked={habits}
          onChange={e=>edit({enabled,habits:e.target.checked,memory:false,resourceMemory:false,detailMemory:false,assistMemory:false,platformMemory:false,platformResearch:false,includePreferences:false})}/>
          归纳已采纳的安排、使用习惯和点赞主题</label>}
        {habits&&canObserve&&<>
          <small>根据反复选择和评价调整引导。开启即时记忆后，小岛可参考任务成果、导出选项与复用方式。偏好不含原话、文件名、参数或正文。</small>
          <label><input data-feedback-option="memory" type="checkbox" checked={memory}
            onChange={e=>edit({enabled,habits,memory:e.target.checked,resourceMemory:false,detailMemory:false,assistMemory:false,platformMemory:false,platformResearch:false,includePreferences})}/>
            让各内置引擎即时参考我的稳定偏好</label>
          <small>仅限本机。无需训练即可使用，可逐条忘记。外部模型请求不附加这些记忆。</small>
          {memory&&<>
            <label><input data-feedback-option="detailMemory" type="checkbox" checked={detailMemory}
              onChange={e=>edit({...options,detailMemory:e.target.checked})}/>
              根据实际调整和复用改进服务</label>
            <small>在本机加密档案中记录阅读布局、表格视图、清单步骤和工作流的变化、采纳、撤销与前台使用时长分档。只看停留时间不会认定偏好。不记录输入内容、文件名或网址，可逐条忘记。</small>
            <label><input data-feedback-option="assistMemory" type="checkbox" checked={assistMemory}
              onChange={e=>edit({...options,assistMemory:e.target.checked})}/>
              让咚豆跨任务调整帮助方式</label>
            <small>仅在本机记住各类任务中哪些帮助被采用、撤销或拒绝。默认只在本次使用，不保存材料、提问或网址。可在任务中暂停或忘记。</small>
            <label><input data-feedback-option="platformMemory" type="checkbox" checked={platformMemory}
              onChange={e=>edit({...options,platformMemory:e.target.checked,platformResearch:false})}/>
              让咚豆根据工作模块的使用情况调整下次帮助</label>
            <small>按能力类别、操作和输入输出类型，在本机加密保存近 30 天的完成、失败、忽略及日期。暂停状态保留到恢复。可逐类忘记，不记录任务内容、工具名或结果，不用于训练。</small>
            {platformMemory&&<>
              <label><input data-feedback-option="platformResearch" type="checkbox" checked={platformResearch}
                onChange={e=>edit({...options,platformResearch:e.target.checked})}/>
                允许在本机研究工作模块的建议策略</label>
              <small>只用本次授权后近 30 天的完成、失败和忽略次数及天数，在本机用合成样例比较建议排序和步骤组合。组合需要你采纳才会加入。不外发，不用于模型训练。关闭后重新开启会从零开始。</small>
            </>}
            <small>「保留结构」会另行确认。模块名称、说明、字段、选项、列名和步骤可能包含你填写的文字，保存前请检查。</small>
            <label><input data-feedback-option="resourceMemory" type="checkbox" checked={resourceMemory}
              onChange={e=>edit({...options,resourceMemory:e.target.checked})}/>
              单独记住任务资源偏好</label>
            <small>默认只在本次会话使用手动反馈。开启后，可在本机加密保存资料类别的反馈和实际使用情况。网页地址与查找原文不写入偏好。可单独关闭，或在资料卡上忘记。</small>
          </>}
          <label><input data-feedback-option="includePreferences" type="checkbox" checked={includePreferences}
            onChange={e=>edit({...options,includePreferences:e.target.checked})}/>
            允许经筛选的稳定偏好成为训练样例</label>
        </>}
      </>}
      {dirty&&<div className="r36line">
        {state.platformResearch&&!platformResearch&&<p>保存后会停止本机建议策略研究，已有记录将不再用于研究。</p>}
        {state.platformMemory&&!platformMemory&&<p>关闭后清除工作模块的分类记录和暂停设置。单独保留的模块结构仍可复用。</p>}
        {state.assistMemory&&!assistMemory&&<p>关闭后会清除已保留的帮助记录和暂停设置。</p>}
        {state.detailMemory&&!detailMemory&&<p>保存后会删除调整明细和相关候选。已训练的权重与单独保存的现场不受影响。</p>}
        {((state.enabled&&!enabled)||(state.habits&&!habits)||(state.includePreferences&&!includePreferences))&&
          <p>关闭后停用自动训练计划，已训练的权重和已有记录仍保留。</p>}
        <button type="button" onClick={()=>edit(undefined)}>取消修改</button>
        <button type="button" data-feedback-apply="" className="r36primary" onClick={()=>task(async()=>{
          const saved=await feedback({action:"configure",...options});
          setState(saved);edit(undefined);
          if(saved.platformMemory!==state.platformMemory||saved.platformResearch!==state.platformResearch)window.dispatchEvent(new Event("dongbean:platform-permission"));
          if(saved.assistMemory!==state.assistMemory)window.dispatchEvent(new Event("dongbean:assist-permission"));
          if(saved.detailMemory!==state.detailMemory)window.dispatchEvent(new Event("dongbean:detail-permission"));
          if(saved.resourceMemory!==state.resourceMemory)window.dispatchEvent(new Event("dongbean:resource-permission"));
          notice("本机反馈权限已更新。");
        })}>保存反馈设置</button>
      </div>}
      <div className="db-feedback-counts" aria-live="polite">
        <span><b>{total}</b> 条评价</span><span><b>{state.corrections}</b> 条纠正</span><span><b>{state.ready}</b> 条新偏好样例</span>
      </div>
      {!dirty&&!!state.platformPreferences?.length&&<details data-platform-history="">
        <summary>工作模块 · 近 30 天的分类记录和暂停设置</summary>
        <small>同一操作和输入输出类型每天保留一条记录。忘记会同时移除该类别的暂停设置，不删除已保存的模块。</small>
        <div className="r36items">{state.platformPreferences.map(row=>{
          const label=platformCategory(row.domain);
          return <div key={row.key} className="r36line">
            <strong>{label}{row.paused?" · 已暂停":""}</strong>
            <span>完成 {row.accepted} 次，失败 {row.failed} 次，忽略 {row.dismissed} 次</span>
            <button type="button" data-platform-forget={row.domain} aria-label={"忘记"+label+"的工作模块记录"}
              onClick={()=>task(async()=>{
                setState(await feedback({action:"forget",key:row.key}));
                window.dispatchEvent(new CustomEvent("dongbean:platform-permission",{detail:row.domain}));
                notice("已忘记这类记录和暂停设置。模块结构保持不变。");
              })}>忘记这类</button>
          </div>;
        })}</div>
      </details>}
      {!dirty&&!!state.assistance?.length&&<details data-assist-history="">
        <summary>持续帮助 · 近 30 天和暂停设置</summary>
        <div className="r36items">{state.assistance.map(row=><div key={row.key} className="r36line">
          <strong>{{study:"阅读",compare:"表格",create:"清单",media:"影音"}[row.kind]}{row.paused?" · 已暂停":""}</strong>
          <span>采纳 {row.accepted} 次，收起 {row.dismissed} 次</span>
          <button type="button" onClick={()=>task(async()=>{
            setState(await feedback({action:"forget",key:row.key}));
            window.dispatchEvent(new Event("dongbean:assist-permission"));
            notice("已忘记这类帮助记录和暂停设置。");
          })}>忘记这类</button>
        </div>)}</div>
      </details>}
      {!dirty&&(state.detailMemory||!!state.details?.length)&&
        <DetailHistory rows={state.details??[]} enabled={state.detailMemory===true}
          forget={key=>task(async()=>{
            const next=await feedback({action:"forget",key});
            setState(next);
            window.dispatchEvent(new Event("dongbean:detail-permission"));
            notice("已忘记这项调整。当前打开的内容保持不变。");
          })}/>}
      {state.enabled&&!dirty&&<details>
        <summary>按引擎反馈 · 共 {engines.length} 个</summary>
        <select aria-label="反馈来源" value={engine} onChange={e=>choose(e.target.value as FeedbackEngine)}>
          {engines.map(id=><option value={id} key={id}>{feedbackEngines[id]}</option>)}
        </select>
        <small>{state.habits&&"调用 "+(state.usage?.[engine]??0)+" 次 · "}有帮助 {counts?.up??0} 次 · 没帮上忙 {counts?.down??0} 次</small>
        <FeedbackActions key={engine} engine={engine} enabled changed={()=>task(async()=>{setState(await feedback({action:"status"}))})}/>
      </details>}
      {!!state.preferences.length&&<details>
        <summary>查看与撤回偏好 · {state.preferences.length} 条</summary>
        <small>包含仍在观察的选择。忘记会撤回相关训练样例并停用自动训练计划，已有权重保持不变。</small>
        <div className="r36items">{state.preferences.map(p=><div key={p.key}>
          <strong>{p.question}</strong>
          <p>{p.answer}</p>
          <div className="r36line">
            <span>{feedbackEngines[p.engine]} · {p.count} 次 · 可信度 {Math.round(p.confidence*100)}%</span>
            <button type="button" onClick={()=>task(async()=>{
              setState(await feedback({action:"forget",key:p.key}));
              if(p.key.startsWith("service:"))window.dispatchEvent(new Event("dongbean:detail-permission"));
              notice("已撤回这条偏好，现有权重保持不变。");
            })}>忘记</button>
          </div>
        </div>)}</div>
      </details>}
      {(state.hasStoredFeedback||!!state.details?.length||state.enabled||total>0||state.preferences.length>0||state.corrections>0)&&
        (clearing?<div className="r36line">
          <p>将关闭反馈，清除此处的评价、纠正、调整明细、偏好和保留的工具步骤。单独保存的校对记录与已训练的权重仍会保留。</p>
          <button type="button" onClick={()=>confirmClear(false)}>取消</button>
          <button type="button" onClick={()=>task(async()=>{
            setState(await feedback({action:"clear"}));window.dispatchEvent(new Event("dongbean:platform-permission"));window.dispatchEvent(new Event("dongbean:assist-permission"));window.dispatchEvent(new Event("dongbean:detail-permission"));window.dispatchEvent(new Event("dongbean:resource-permission"));confirmClear(false);edit(undefined);notice("已关闭并清空本机反馈。");
          })}>确认清空</button>
        </div>:<div className="r36line"><button type="button" onClick={()=>confirmClear(true)}>{state.enabled?"关闭并清空反馈":"清空已有反馈"}</button></div>)}
    </>}
  </article>;
}
