import { useState } from "react";
import type {RoomPanelProps} from "./Room36";
import { FeedbackCenter } from "../components/FeedbackCenter";
import { feedbackEngines, type FeedbackEngine } from "../lib/unifiedFeedback";
export const transforms:Record<string,string>={trim:"整段去空白",clean:"逐行清理",lower:"转小写",upper:"转大写",unique:"逐行去重",sort:"升序",reverse:"倒序",count:"计行数"};

function pairs(text:string) {
  return text.split(/\r?\n/).filter(row=>row.trim()).map(line=>{
    const i=line.indexOf("=>");
    if(i<=0||!line.slice(i+2).trim())throw Error("每行需要一个问题和答案，用 => 分隔。");
    return {question:line.slice(0,i).trim(),answer:line.slice(i+2).trim()};
  });
}
type ChallengeRun={
  prepare:number;finish:number;total:number;calls:number;ms:number;
  outcome:"qualified"|"rejected"|"exam"|"retain";
  sample?:{quality:number;work:number};tool:{quality:number;work:number};
};
type ChallengeResult={id:string;label:string;base:ChallengeRun;personal:ChallengeRun};
function ChallengeScore({name,run}:{name:string;run:ChallengeRun}){
  const labels={qualified:"方案通过公开检查并有实测收益",rejected:"方案未通过检查",
    exam:"能力题未通过",retain:"未取得可核实的方案收益"};
  return <p>{name} · {labels[run.outcome]}
    <small>准备 {run.prepare}/{run.total}，完成 {run.finish}/{run.total}。调用 {run.calls} 次，含加载 {run.ms} 毫秒。</small>
    {run.sample&&<small>方案质量 {run.sample.quality.toFixed(1)}，工具基准 {run.tool.quality.toFixed(1)}。
      方案工作量 {run.sample.work}，工具基准 {run.tool.work}。</small>}
  </p>;
}
export function RoomGrowth({data,go,task,send,notice}:RoomPanelProps) {
  const g=data.growth,versions=data.versions;
  const [items,setItems]=useState("");
  const [mode,setMode]=useState("correction");
  const [exam,setExam]=useState("");
  const [auditExam,setAuditExam]=useState("");
  const [version,setVersion]=useState("");
  const [batchSize,setBatchSize]=useState(12);
  const [splitChoice,setSplitChoice]=useState<boolean>();
  const partition=g?.partition;
  const autoSplit=!!partition&&(splitChoice??(g.policy?.enabled?!!g.policy.autoSplit:!(g.checks>=2)));
  const reserved=!!version&&g?.runs?.some((r:any)=>r.id===version&&r.partition);
  const ready=autoSplit?partition.ready:(g?.batchReady??g?.available)>=6&&g?.checks>=2;
  const [activate,setActivate]=useState(false);
  const [continuous,setContinuous]=useState(false);
  const [autoRollback,setAutoRollback]=useState(false);
  const guard=g?.policy?.guard;
  const guardLabels:Record<string,string>={scheduled:"等待复验",verified:"复验通过",reverted:"已回退至父版本",paused:"复验已暂停"};
  const [result,setResult]=useState("");
  const [challenge,setChallenge]=useState("create");
  const [comparison,setComparison]=useState<ChallengeResult>();
  const pending=(id:string)=>g?.runs?.some((r:any)=>r.id===id&&r.pendingReview&&!r.activated&&!r.issue);
  const approved=versions?.versions?.filter((v:any)=>v.approved||v.qualified&&pending(v.id))??[];
  const canActivate=!!version&&!versions?.invalidSelection&&version!==versions?.selected&&
    approved.some((v:any)=>v.id===version&&v.parent===versions.selected&&v.checks?.anchors)&&
    g?.runs?.some((r:any)=>r.id===version&&(r.approved||r.pendingReview)&&!r.activated&&!r.issue&&r.parent===versions.selected);
  return <>
    {g?.background&&<p role="status">{g.background==="review"?"正在复验当前版本":"正在后台训练"}。这里显示本轮开始前的记录，结束后可刷新。</p>}
    {/* Room36 loads this tab after mount. Do not offer stale controls
        that would be replaced by that first snapshot. */}
    {Object.hasOwn(data,"versions")?<FeedbackCenter {...{data,task,go,notice}}/>:
      <p role="status">正在读取成长与反馈设置…</p>}
    <details><summary>批量校对与验收题</summary>
    <div className="r36group">
      <p>每行一组问答。请先去除隐私信息，并独立核验答案。</p>
      <select aria-label="样例用途" value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="correction">纠正回答 · 可用于记忆与训练</option>
        <option value="anchor">保留验收题 · 不用于训练</option>
      </select>
      <textarea aria-label="问答样例" rows={4} placeholder="问题 => 经过核对的答案" value={items} onChange={e=>setItems(e.target.value)}/>
      <div className="r36line">
        <button className="r36primary" disabled={!items.trim()} onClick={()=>task(async()=>{
          const r=await send("correction",{samples:pairs(items),holdout:mode==="anchor"});
          setItems("");notice("已保存 "+r.accepted+" 条样例。");
        })}>核对并保存</button>
        {!!g?.examples?.length&&<button onClick={()=>go("eraseExamples",{},"已移除样例与训练策略，已有权重不受影响。")}>清空样例与策略</button>}
      </div>
      {!!g?.examples?.length&&<details><summary>查看与撤回记录</summary><div className="r36items">{g.examples.map((r:any)=><div className="r36line" key={r.id}>
        <small>{new Date(r.at).toLocaleString("zh-CN")} · {r.role==="autoBlind"?"自动留出 · 盲测":r.role==="autoAnchor"?"自动留出 · 回归":r.role==="anchor"?"指定验收题":r.used?"已用样例":"新样例"}
          {r.sourceEngine&&" · "+(feedbackEngines[r.sourceEngine as FeedbackEngine]||"本机反馈")}</small>
        <button onClick={()=>go("eraseExamples",{id:r.id})}>移除并停用策略</button>
      </div>)}</div></details>}
    </div>
    </details>
    <h3>个人模型 · LoRA</h3>
    <article>
      {partition&&<label><input type="checkbox" checked={autoSplit} onChange={e=>setSplitChoice(e.target.checked)}/>自动分组，留出回归题和盲测题</label>}
      {autoSplit?<div role="status">
        <strong>可分组记录 {partition.eligible} 条</strong>
        {partition.ready?<p>训练池 {partition.training} 条 · 回归 {partition.anchors} 道 · 盲测 {partition.blind} 道</p>:
          <p>正在等待合格记录。至少 10 条，同一任务的偏好必须整组分配，可能需要更多。</p>}
        <small>只用已核对的纠正和获准用于训练的稳定偏好。训练池内部再按任务留出一部分。回归题和盲测题不更新权重，启用时无需手填题目。</small>
      </div>:<>
        <strong>{g?.available??0} 条新样例 · {g?.checks??0} 道指定验收题</strong>
        <small>手动分组至少需要 6 条新样例和 2 道独立验收题。</small>
      </>}
      <small>训练会占用本机计算资源。更改分组方式只影响新提交的任务和计划。</small>
      {g?.enabled?<><small>当前版本 · {versions?.invalidSelection?"个人模型选择已失效":versions?.selected||"基础模型"}</small>
        {versions?.invalidSelection&&<div role="alert">
          <p>当前选择无法通过检查。恢复基础模型会停用自动训练和回退，保留已有权重。</p>
          <button type="button" onClick={()=>go("recoverBase",{},"已隔离失效的选择文件并恢复基础模型。")}>核对并恢复基础模型</button>
        </div>}
        <div className="r36line"><button disabled={versions?.invalidSelection||!ready} onClick={()=>task(async()=>{
          const r=await send("trainNext",autoSplit?{autoSplit:true}:{});setResult(r.message||"训练任务已结束，请核对候选记录。");
          if((r.approved||r.pendingReview)&&!r.activated&&r.id)setVersion(r.id);
        })}>只训练一份候选</button>
        {!!versions?.selected&&<button onClick={()=>go("rollbackTraining")}>回到父版本</button>}</div>
        {result&&<p>{result}</p>}
        {!!versions?.versions?.length&&<details><summary>训练记录</summary>{versions.versions.map((v:any)=><p key={v.id}>{v.id} · {v.approved?"通过验收":pending(v.id)?"待盲测":"未启用"}<small>{g?.runs?.find((r:any)=>r.id===v.id)?.summary??v.summary}</small></p>)}</details>}
      </>:<p>请先到「协作」授权个人训练。样例与权重分开保存。</p>}
      {!autoSplit&&g?.available>=6&&g.batchReady===0&&<p>现有样例无法按任务分开验收，再积累其他任务或独立纠正即可。</p>}
      {g?.awaitingGroups&&g.batchReady>0&&<p>当前计划无法整组取样。可继续积累，或把每批改为 {g.batchReady} 条。</p>}
      {g?.policy?.enabled&&<p>训练计划已启用{g.dormant?" · 暂无本次授权":""}，{g.policy.autoSplit?"自动分组，每批训练池最多":"指定验收题，每批"} {g.policy.threshold} 条。</p>}
      {g?.planPartition&&<p>本计划按单独上限取样。{g.planPartition.ready?"本轮训练池 "+g.planPartition.training+" 条。":"正在等待能完整分组的记录。"}</p>}
      {g?.policy?.reason&&<p role="status">{g.policy.reason}</p>}
      {guard?.status&&<p role="status">自动回退 · {guardLabels[guard.status]??"等待检查"} · 已检查 {guard.checks} 次
        {guard.active&&(g.dormant?" · 暂无本次授权":guard.due>0&&" · 下次复验预计在 "+new Date(guard.due).toLocaleString("zh-CN"))}</p>}
      {(g?.policy?.enabled||guard?.active)&&<button type="button" onClick={()=>go("learningPolicy",{enabled:false})}>
        {guard?.active?"停用训练与自动回退":"停用训练计划"}</button>}
      {data.continuity?.paused&&<button onClick={()=>go("resumeWork")}>核对并恢复调度</button>}
    </article>
    {g?.enabled&&!g.scheduledTraining&&<p>当前仅授权手动训练。如需自动计划，请在「协作」中勾选「自动训练与启用权重」，再回到这里确认计划和启用条件。</p>}
    {g?.scheduledTraining&&<details><summary>授权训练计划</summary>
      {autoSplit?<p>每批从 6 至 12 条合格记录中训练，另留至少两道回归题、两道盲测题。可先确认计划，样例不足不消耗轮次。</p>:
      <label>每批新样例
        <select aria-label="每批新样例" value={batchSize} onChange={e=>setBatchSize(Number(e.target.value))}>
          {Array.from({length:19},(_,i)=>i+6).map(n=><option key={n} value={n}>{n} 条{n===12?"（建议）":""}</option>)}
        </select>
      </label>}
      <small>后台在空闲时执行，前台请求优先。两批间隔至少 24 小时，每批最多 10 分钟。只生成候选时，启用仍需另行确认。</small>
      <label><input type="checkbox" checked={activate} onChange={e=>setActivate(e.target.checked)}/>允许复验通过后启用候选，须另有本次自动训练授权</label>
      {activate&&<label><input type="checkbox" checked={continuous} onChange={e=>setContinuous(e.target.checked)}/>重复执行直至撤销</label>}
      {activate&&continuous&&autoSplit&&<small>与父版本持平且未丢题时保留原模型，冷却后等待全新一批。退步或验证异常会暂停计划。</small>}
      {activate&&<label><input type="checkbox" checked={autoRollback} onChange={e=>setAutoRollback(e.target.checked)}/>
        启用后持续复验，连续两次退步时自动回到父版本并暂停训练</label>}
      {activate&&!autoSplit&&<details><summary>增加一组独立复核题（可选）</summary>
        <small>候选通过后再考一次。请另备 2 至 32 道题，与其他样例和盲测题分开。</small>
        <textarea rows={3} aria-label="最终复核题" placeholder="复核问题 => 参考答案" value={auditExam} onChange={e=>setAuditExam(e.target.value)}/>
      </details>}
      <div className="r36line">
        <button disabled={activate&&!autoSplit&&!exam.trim()} onClick={()=>task(async()=>{
          const r=await send("learningPolicy",{enabled:true,activate,continuous:activate&&continuous,autoRollback:activate&&autoRollback,
            ...(autoSplit?{autoSplit:true}:{threshold:batchSize,
              ...(activate?{exam:pairs(exam),criterion:"gain",retryGentle:true}:{}),
              ...(activate&&auditExam.trim()?{auditExam:pairs(auditExam)}:{})})});
          if(!r?.canceled&&!autoSplit){setExam("");setAuditExam("")}
        })}>核对{activate&&continuous?"持续":"一轮"}计划</button>
      </div>
    </details>}
    <h3>能力对照</h3>
    <article>
      <p>{reserved?"此候选已留出盲测题，启用时会自动复验。":"自动分组的候选会使用原留题。手动分组或单独对照时，请另备 2 至 32 道独立实答题。"}</p>
      <select aria-label="参与对照的版本" value={version} onChange={e=>setVersion(e.target.value)}>
        <option value="">当前启用的个人权重</option>
        {approved.map((v:any)=><option key={v.id} value={v.id}>{v.id}{pending(v.id)?" · 待盲测":""}</option>)}
      </select>
      <details open={!autoSplit&&!reserved||undefined}>
        <summary>自备实答题进行对照</summary>
        <small>请与训练和验收样例分开。按完整文本核对，不调用工具。仅作额外比较，不能替换自动留出的题目。</small>
      <textarea rows={4} aria-label="独立实答题" placeholder="新问题 => 参考答案" value={exam} onChange={e=>setExam(e.target.value)}/>
      <button disabled={!g?.enabled||versions?.invalidSelection||pending(version)||!exam.trim()||!(version||versions?.selected)} onClick={()=>task(async()=>{
        await send("progressCheck",{exam:pairs(exam),...(version?{id:version}:{})});notice("已完成独立对照。");
      })}>同题对比三个版本</button>
      </details>
      {g?.enabled&&!versions?.invalidSelection&&<small>启用前须比基座和父版都多答对题目、没有退步并通过本机重载检查。</small>}
      {canActivate&&<button type="button" disabled={!reserved&&!exam.trim()} onClick={()=>task(async()=>{
        const r=await send("activateTraining",{id:version,...(reserved?{}:{exam:pairs(exam)})});
        if(r?.canceled)return;
        if(r.activated){setVersion("");setExam("");setResult("");notice("已通过复验并启用候选，仍可回到父版本。")}
        else notice("未通过独立实答比较，当前模型未改变。");
      })}>复验并启用所选候选</button>}
      {g?.enabled&&versions?.selected&&!versions.invalidSelection&&<details>
        <summary>基座与个人模型的公开挑战</summary>
        <p>仅测试当前启用版本，需要本档案的独立复验记录。使用固定公开题和相同工具基准，每次单独确认，不读取个人任务，不更改默认方案。</p>
        <select aria-label="公开挑战场景" value={challenge} onChange={e=>{setComparison(undefined);setChallenge(e.target.value)}}>
          <option value="create">清单整理</option><option value="study">研读练习</option><option value="compare">逐行比对</option>
        </select>
        <button type="button" onClick={()=>task(async()=>{
          setComparison(undefined);
          const report=await send("challengeTraining",{id:versions.selected,kind:challenge});
          if(!report?.canceled&&report?.base&&report.personal)setComparison(report);
        })}>核对并运行一次公开挑战</button>
        {comparison&&comparison.id===versions.selected&&<div role="status">
          <strong>{comparison.label} · 本次测量</strong>
          <ChallengeScore name="基础模型" run={comparison.base}/>
          <ChallengeScore name="个人模型" run={comparison.personal}/>
          <small>工作量按当前任务的操作次数计算。单轮结果受加载顺序等影响，不能证明长期优势。</small>
        </div>}
      </details>}
      {g?.assessments?.map((r:any,i:number)=><details key={i} open={i===0||undefined}>
        <summary>{r.total} 题 · 基座 {r.base?.correct} / 父版 {r.parent?.correct} / 候选 {r.candidate?.correct}</summary>
        <small>{r.limits}</small>
        {r.items?.map((item:any)=><p key={item.index}>第 {item.index} 题　{[item.base,item.parent,item.candidate].map(x=>x?"对":"错").join(" / ")}</p>)}
      </details>)}
    </article>
  </>;
}

const commands:Record<string,string>={
  read:"读取文本",readSelection:"读选区",readState:"读状态",readVisible:"读可见文本",readSelected:"读选中项",readValue:"读数值",readOptions:"读选项",
  readPage:"读分页",readMatches:"查找",readGrid:"读表格",write:"写入",invoke:"按下",toggle:"切换",select:"选择",
  scrollUp:"上滚",scrollDown:"下滚",scrollLeft:"左滚",scrollRight:"右滚",expand:"展开",collapse:"收起",
  setRange:"设置数值",scrollHorizontal:"水平滚动 %",scrollVertical:"垂直滚动 %",chooseOption:"选择选项",selectText:"选中文字",
  checkOn:"勾选",checkOff:"取消勾选",addSelection:"增加选择",removeSelection:"移除选择",maximize:"最大化",restore:"还原",layoutLeft:"靠左",layoutRight:"靠右",layoutCenter:"居中",
};
const grants={documents:"读取指定文件",write:"新建报告",desktop:"桌面窗口",nativeBuild:"程序交付",training:"个人训练",autoTrain:"自动训练与启用权重",useLearned:"允许个人模型参与规划"};
const formats:Record<string,string>={keep:"收入书架",window:"指定窗口",pdf:"PDF",xlsx:"Excel",docx:"Word",csv:"CSV",json:"JSON"};
type AppWindow={id:string;app:string;title:string;pid:number;actions:string[];expires:number};
type ElementRow={id:string;type:string;name:string;actions:string[]};
type Endpoint={window:string;control:string;label:string};
const names=(ids:string[],id:string,on:boolean)=>on?[...ids,id]:ids.filter(x=>x!==id);
const params=(action:string,text:string)=>{
  if(action==="write")return {text};
  if(["setRange","scrollHorizontal","scrollVertical"].includes(action))return {value:Number(text)};
  if(["chooseOption","selectText","readMatches"].includes(action))return {query:text};
  if(action==="readPage")return {page:Number(text)};
  if(action==="readGrid"){const [row,column,rows,columns]=text.split(",").map(Number);return {grid:{row,column,rows,columns}}}
  return {};
};
export function RoomDesk({data,status,go,task,send,notice}:RoomPanelProps){
  const c=data.continuity;
  const [flags,setFlags]=useState<string[]>([]);
  const [personal,setPersonal]=useState(false);
  const [windows,setWindows]=useState<AppWindow[]>([]);
  const [allowed,setAllowed]=useState<AppWindow[]>([]);
  const [actions,setActions]=useState<string[]>([]);
  const [view,setView]=useState<any>();
  const [control,setControl]=useState<ElementRow>();
  const [act,setAct]=useState("");
  const [argument,setArgument]=useState("");
  const [filter,setFilter]=useState("");
  const [from,setFrom]=useState<Endpoint>();
  const [dest,setDest]=useState<Endpoint>();
  const [origin,setOrigin]=useState("text");
  const [writeTo,setWriteTo]=useState("keep");
  const [input,setInput]=useState("");
  const [id,setId]=useState("");
  const [steps,setSteps]=useState<string[]>([]);
  const [app,setApp]=useState("");
  const [answer,setAnswer]=useState("");
  const [ticket,setTicket]=useState("");
  const [name,setName]=useState("");
  const [selected,setSelected]=useState("");
  const [goal,setGoal]=useState("");
  const clear=()=>{
    setWindows([]);setAllowed([]);setActions([]);setView(undefined);setControl(undefined);setAct("");setGoal("");
    setFrom(undefined);setDest(undefined);setArgument("");setFilter("");setTicket("");setAnswer("");
  };
  function grant(){
    return task(async()=>{
      const r=await send("grantSession",{...Object.fromEntries(flags.map(k=>[k,true])),
        ...((flags.includes("training")||flags.includes("nativeBuild"))&&personal?{personalStorage:true}:{})});
      if(r?.connected){clear();setFlags([]);notice("已更新本次权限。旧窗口授权已失效。")}
    });
  }
  const inspect=async(id:string,page=0)=>{
    const v=await send("windowInspect",{id,page,...(filter.trim()?{query:filter.trim()}:{})});
    setView(v);setControl(undefined);setAct("");setArgument("");
  };
  const assign=(w:AppWindow)=>task(async()=>{
    const a=await send("windowGrant",{id:w.id,actions});
    setAllowed(list=>[a,...list.filter(x=>x.id!==w.id)]);
    setWindows([]);setActions([]);await inspect(w.id);
  },false);
  const endpoint=()=>({window:view.id,control:control!.id,label:view.app+" · "+control!.name});
  const reading=control?.actions.filter(a=>["read","readVisible","readSelection","readSelected","readValue"].includes(a));
  const [readMode,setReadMode]=useState("read");
  const base=()=>{
    if(origin==="window"&&!from)throw Error("请重新指定来源控件。");
    if(writeTo==="window"&&!dest)throw Error("请重新指定目标控件。");
    return {source:origin==="window"?{window:from!.window,control:from!.control,action:readMode}:origin==="text"?{text:input}:{[origin]:id},
      ...(writeTo==="window"?{to:{window:dest!.window,control:dest!.control}}:{})};
  };
  function transfer(recipe?:any){
    return task(async()=>{
      setTicket("");setAnswer("");
      const r=recipe?await send("runDeskRecipe",{id:recipe.id,...base()}):await send("desktopTransfer",{
        ...base(),steps,software:app?[app]:[],keep:writeTo==="keep",
        ...(!["window","keep"].includes(writeTo)?{formats:[writeTo],write:true}:{})
      });
      setAnswer(r.text);setTicket(r.ticket);
    });
  }
  return <>
    <div className="r36line"><h3>本次授权</h3>
      <button onClick={()=>task(async()=>{await send("revokeSession");clear();notice("已撤销本次会话权限。")})}>撤销授权</button>
    </div>
    {!c?.persistence?<article>
      <p>本机协作需要加密档案。确认后再分别选择本次权限。</p>
      <button onClick={()=>go("enableContinuity")}>启用加密档案</button>
    </article>:<article>
      <div className="r36line">
        {Object.entries(grants).filter(([k])=>flags.includes("training")||!["autoTrain","useLearned"].includes(k)).map(([k,label])=><label key={k}>
          <input type="checkbox" checked={flags.includes(k)} onChange={e=>{
            const next=names(flags,k,e.target.checked);setFlags(next.includes("training")?next:next.filter(f=>!["autoTrain","useLearned"].includes(f)));
          }}/>{label}
        </label>)}
      </div>
      {(flags.includes("training")||flags.includes("nativeBuild"))&&<label>
        <input type="checkbox" checked={personal} onChange={e=>setPersonal(e.target.checked)}/>使用个人目录保存程序或权重（独立于加密档案）
      </label>}
      <small>新授权替换全部旧权限。文件内容、窗口控件和写入动作仍分开核对。关闭或刷新后本次授权结束。</small>
      <button className="r36primary" disabled={!flags.length} onClick={grant}>向系统申请</button>
      {c?.handoff?.inputs?.map((n:string)=><div key={n} className="r36line"><strong>{n}</strong><button onClick={()=>go("relay",{name:n})}>收入书架</button></div>)}
    </article>}
    <details>
      <summary>选择窗口和控件</summary>
      <p>勾选所需动作，指定窗口。授权最长 15 分钟。外部写入可能无法撤销。</p>
      <button onClick={()=>task(async()=>{const list=await send("windowList");setWindows(list);if(!list.length)notice("没有符合条件的窗口。")},false)}>列出可用窗口</button>
      {!!windows.length&&<>
        <div className="r36items r36line">{Object.entries(commands).map(([k,v])=><label key={k}><input type="checkbox" checked={actions.includes(k)} onChange={e=>setActions(names(actions,k,e.target.checked))}/>{v}</label>)}</div>
        <div className="r36items">{windows.map(w=><div key={w.id} className="r36line"><span>{w.app} · {w.title} · {w.pid}</span>
          <button disabled={!actions.length} onClick={()=>assign(w)}>核对授权</button></div>)}</div>
      </>}
      <input aria-label="筛选控件名称" maxLength={128} placeholder="按名称筛选，再点已授权的窗口" value={filter} onChange={e=>setFilter(e.target.value)}/>
      {allowed.map(w=><div key={w.id} className="r36line">
        <button onClick={()=>task(()=>inspect(w.id),false)}>{w.app} · {w.title}</button>
        <button onClick={()=>task(async()=>{
          await send("windowRevoke",{id:w.id});setAllowed(allowed.filter(a=>a.id!==w.id));
          if(view?.id===w.id){setView(undefined);setControl(undefined)}
          if(dest?.window===w.id)setDest(undefined);
          if(from?.window===w.id)setFrom(undefined);
        },false)}>撤销此窗口</button>
      </div>)}
      {view&&<>
        <div className="r36line"><strong>{view.app} · 第 {view.page+1} 页</strong>
          {!!view.page&&<button onClick={()=>task(()=>inspect(view.id,view.page-1),false)}>上页</button>}
          {view.more&&<button onClick={()=>task(()=>inspect(view.id,view.page+1),false)}>下页</button>}
        </div>
        <select aria-label="目标控件" value={control?.id||""} onChange={e=>{
          const row=view.controls.find((r:ElementRow)=>r.id===e.target.value);
          setControl(row);setAct(row?.actions[0]||"");setArgument("");
        }}><option value="">{view.controls.length?"选择控件":"没有符合授权的控件"}</option>
          {view.controls.map((v:ElementRow)=><option key={v.id} value={v.id}>{v.type} · {v.name}</option>)}</select>
        {control&&<>
          <select aria-label="控件动作" value={act} onChange={e=>{setAct(e.target.value);setArgument("")}}>
            {control.actions.map(a=><option key={a} value={a}>{commands[a]}</option>)}</select>
          {!!Object.keys(params(act,argument)).length&&<input aria-label="控件参数" maxLength={4000} placeholder={act==="readGrid"?"起始行,列,行数,列数（从 0 起）":"待写入内容、查询或数值"} value={argument} onChange={e=>setArgument(e.target.value)}/>}
          <div className="r36line">
            <button className="r36primary" onClick={()=>task(async()=>{
              const r=await send("windowAction",{window:view.id,control:control.id,action:act,...params(act,argument)});
              setAnswer(r.text??"动作已完成。");
            },false)}>核对一次操作</button>
            {reading?.includes(act)&&<button onClick={()=>{setFrom(endpoint());setOrigin("window");setReadMode(act)}}>设为来源</button>}
            {control.actions.includes("write")&&<button onClick={()=>{setDest(endpoint());setWriteTo("window")}}>设为写入目标</button>}
          </div>
        </>}
        <input aria-label="窗口协助目标" placeholder="写明目标，让本机模型选择一项已授权的操作" value={goal} onChange={e=>setGoal(e.target.value)}/>
        <button disabled={!goal.trim()} onClick={()=>task(async()=>{
          const r=await send("assistWindow",{window:view.id,goal});setAnswer(r.text??"动作已完成。");setControl(undefined);
        },false)}>请咚豆协助</button>
      </>}
    </details>
    <h3>跨软件传递</h3>
    <div className="r36group">
      <label>从<select value={origin} onChange={e=>{setOrigin(e.target.value);setId("")}}>
        <option value="text">手动输入</option>
        <option value="resource">书架</option>
        <option value="file">本次授权文件</option>
        <option value="window">窗口 · {from?.label||"请先指定来源"}</option>
      </select></label>
      {origin==="text"?<textarea rows={3} maxLength={4000} aria-label="传递内容" value={input} placeholder="粘贴要处理的文字" onChange={e=>setInput(e.target.value)}/>:origin!=="window"&&
        <select aria-label="来源材料" value={id} onChange={e=>setId(e.target.value)}><option value="">选择一份材料</option>
          {origin==="resource"?status?.resources?.map((r:any)=><option key={r.id} value={r.id}>{r.name}</option>):c?.handoff?.inputs?.map((f:string)=><option key={f}>{f}</option>)}
        </select>}
      <div className="r36line">{Object.entries(transforms).map(([k,n])=><button key={k} disabled={steps.length>=8} onClick={()=>setSteps([...steps,k])}>{n}</button>)}</div>
      {!!steps.length&&<div className="r36line"><strong>{steps.map(k=>transforms[k]).join(" → ")}</strong><button onClick={()=>setSteps(steps.slice(0,-1))}>退一步</button></div>}
      <select aria-label="处理工具" value={app} onChange={e=>setApp(e.target.value)}><option value="">不追加工具处理</option>
        {data.software?.apps?.filter((r:any)=>r.enabled&&!r.stateful).map((r:any)=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      <label>到<select value={writeTo} onChange={e=>setWriteTo(e.target.value)}>
        {Object.entries(formats).map(([k,label])=><option value={k} key={k} disabled={!["window","keep"].includes(k)&&!c?.handoff?.write}>{label}{k==="window"?" · "+(dest?.label||"请先指定目标"):""}</option>)}
      </select></label>
      <button className="r36primary" onClick={()=>transfer()}>预览传递</button>
      {answer&&<pre>{answer}</pre>}
    </div>
    {ticket&&<div className="r36line"><input aria-label="协作流程名称" maxLength={60} placeholder="为这次流程命名" value={name} onChange={e=>setName(e.target.value)}/><button disabled={!name.trim()} onClick={()=>go("saveDeskRecipe",{ticket,name},"已保存步骤，未保存窗口与权限。")}>保存步骤</button></div>}
    {!!data.deskRecipes?.length&&<details><summary>复用已存流程</summary>
      <small>按流程中保存的步骤与输出方式执行，请重新指定对应来源和目标。</small>
      <select aria-label="选择流程" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">选择流程</option>
        {data.deskRecipes.map((r:any)=><option key={r.id} value={r.id}>{r.name}</option>)}</select>
      <div className="r36line"><button disabled={!selected} onClick={()=>transfer({id:selected})}>复核运行</button>
        <button disabled={!selected} onClick={()=>go("removeDeskRecipe",{id:selected})}>移除</button></div>
    </details>}
  </>;
}

