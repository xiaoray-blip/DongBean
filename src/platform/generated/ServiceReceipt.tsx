import {useRef} from "react";
import {isEnglishLocale} from "../../lib/appLocale";
import type {CycleReceipt,Effort,Reply} from "../../lib/service/platform/contract";
import {locate,receptive} from "./coachFocus";

type Props={
  cycle:CycleReceipt;
  revert?:()=>void;
  respond:(event:"satisfied"|"unsatisfied",effort?:Effort)=>Promise<Reply|undefined>;
};
const verdict={unknown:"是否解决了你的问题？",met:"你已确认问题已解决。",unmet:"你选择了继续调整。",stopped:"本次服务已停止。"};

export function ServiceReceipt({cycle,respond,revert}:Props){
  const owner=useRef<HTMLElement>(null);
  const comparison=useRef<HTMLSelectElement>(null);
  const evaluation=cycle.evaluation;
  const en=isEnglishLocale();
  const ms=(n:number)=>n+(en?" ms":" 毫秒");
  const depth=en?{reuse:"Reuse",light:"Light check",compare:"Consider alternatives",deep:"Deep check"}:
    {reuse:"复用结果",light:"简要核对",compare:"允许择优",deep:"深入核对"};
  const incomplete=evaluation&&evaluation.execution!=="verified";
  const pending=!incomplete&&cycle.outcome==="unknown"&&!!cycle.runId;
  const repeated=pending&&evaluation?.attention==="quiet";
  async function answer(event:"satisfied"|"unsatisfied"){
    if(!pending)return;
    const choice=comparison.current?.value;
    if(comparison.current)comparison.current.value="";
    const effort=choice==="same"||choice==="easier"||choice==="harder"?choice:undefined;
    if(!await (effort?respond(event,effort):respond(event)))return;
    requestAnimationFrame(()=>{
      if(!receptive(owner.current))return;
      if(event==="unsatisfied")locate(owner.current,{target:"revise"});
      else owner.current?.querySelector<HTMLElement>("[role=status]")?.focus({preventScroll:true});
    });
  }
  return <section ref={owner} className="gm-actions" data-module-outcome={incomplete?undefined:cycle.outcome}
    data-module-attempt={evaluation?.execution}>
    {incomplete?<span role="status">{evaluation.execution==="partial"?
      en?"Partially delivered":"本次仅部分交付":en?"No results delivered":"本次未交付结果"} · {evaluation.deliveredViews} / {evaluation.expectedViews}</span>:<>
    <span role="status" tabIndex={-1}>结果核验通过。{repeated?"已沿用上次确认的方案。":pending||cycle.outcome!=="unknown"?verdict[cycle.outcome]:""}</span>
    {evaluation?.effort&&<small data-module-effort-receipt="">
      {en?"Your comparison · "+({easier:"Easier",same:"About the same",harder:"Harder"})[evaluation.effort]:
        "你的比较 · "+({easier:"更省事",same:"差不多",harder:"更费事"})[evaluation.effort]}
    </small>}
    {cycle.versionAdvice==="review-previous"&&revert&&<>
      <span>你连续两次反馈这版仍需调整，可以恢复采纳建议前的设计。</span>
      <button type="button" data-module-review-previous="" onClick={revert}>恢复之前的设计</button>
    </>}
    {pending&&<>
      {cycle.canCompareEffort&&<label>{en?"Compared with last time":"和上次相比"}
        <select data-module-effort="" ref={comparison} defaultValue="">
          <option value="">{en?"Skip (optional)":"跳过（可选）"}</option>
          <option value="easier">{en?"Easier":"更省事"}</option>
          <option value="same">{en?"About the same":"差不多"}</option>
          <option value="harder">{en?"Harder":"更费事"}</option>
        </select>
      </label>}
      <button type="button" data-module-satisfied="" onClick={()=>void answer("satisfied")}>已解决</button>
      <button type="button" data-module-unsatisfied="" onClick={()=>void answer("unsatisfied")}>还需调整</button>
    </>}
    </>}
    <details data-module-cycle="">
      <summary>{en?"This run":"本次服务"}</summary>
      {evaluation&&<>
        <p data-module-evidence="">{en?
          "Goal version "+evaluation.goalVersion+" · Attempt "+evaluation.attempt+" · Delivered "+evaluation.deliveredViews+" / "+evaluation.expectedViews:
          "目标版本 "+evaluation.goalVersion+" · 本版第 "+evaluation.attempt+" 次运行 · 已交付目标中的 "+evaluation.deliveredViews+" / "+evaluation.expectedViews+" 项结果"}</p>
        <p>{en?"Started at ":"开始于 "}{new Date(evaluation.startedAt).toLocaleTimeString()} · {en?
          evaluation.withinBudget?"Within processing budget":"Over processing budget":
          evaluation.withinBudget?"处理耗时在总预算内":"处理耗时超出总预算"}</p>
        {evaluation.attention==="quiet"&&<p>继续运行会保持安静。你可以随时调整要求。</p>}
        {evaluation.attention==="adjust"&&<p>请补充希望改变的地方，下次运行会重新核对。</p>}
      </>}
      <p>{en?"Module version ":"模块版本 "}{cycle.version} · {en?"Strategy ":"核对策略 "}{depth[cycle.depth]} ·
        {en?" Steps reused ":" 复用 "}{cycle.reused}{en?"":" 步"} · {en?
          cycle.prepared?"Prepared ahead":"Not prepared ahead":cycle.prepared?"已提前准备":"未提前准备"}</p>
      {cycle.matched!==undefined&&<p>{en?"Steps matched before execution ":"执行前匹配 "}{cycle.matched}{en?"":" 步"} · {en?
        cycle.selection==="reuse"?"Check existing results":cycle.selection==="delta"?"Compute changes":"Run as designed":
        cycle.selection==="reuse"?"核验已有结果":cycle.selection==="delta"?"补算差异":"按设计计算"}</p>}
      {cycle.compared!==undefined&&<p data-module-orders={cycle.compared}>{cycle.compared>1?
        (en?"Compared "+cycle.compared+" execution orders":"已比较 "+cycle.compared+" 种执行顺序"):
        (en?"Execution orders considered "+cycle.compared:"本次候选执行顺序 "+cycle.compared+" 种")} · {en?
          cycle.schedule==="branch"?"Independent branch first":"Design order":
          cycle.schedule==="branch"?"先处理独立分支":"沿用设计顺序"}</p>}
      {cycle.firstResultMs!==undefined&&<p data-module-first="">{en?"First result ready in ":"首个结果就绪 "}{ms(cycle.firstResultMs)} · {en?
        cycle.firstResultKind==="stage"?"Stage":cycle.firstResultKind==="partial"?"Partial":"Complete":
        cycle.firstResultKind==="stage"?"阶段结果":cycle.firstResultKind==="partial"?"部分结果":"完整结果"} · {en?
        cycle.firstWithinBudget?"Within first response budget":"Over first response budget":
        cycle.firstWithinBudget?"在首次预算内":"超过首次预算"}</p>}
      <p data-module-elapsed="">{en?"Processing time ":"处理耗时 "}{ms(cycle.elapsedMs)} · {en?"First response budget ":"首次响应预算 "}{ms(cycle.firstMs)} · {en?"Total budget ":"总预算 "}{ms(cycle.finishMs)}</p>
      {cycle.wallFirstMs!==undefined&&<p>{en?"First result including confirmation ":"含确认的首次结果用时 "}{ms(cycle.wallFirstMs)}{cycle.wallFirstWithinBudget===false&&(en?" · Over budget":" · 超过首次预算")}</p>}
      {cycle.wallMs!==undefined&&<p>{en?"Wall time ":"从提交到结束共 "}{ms(cycle.wallMs)}{cycle.confirmationMs!==undefined&&
        (en?" · Waiting for confirmation ":"，其中等待你确认 ")+ms(cycle.confirmationMs)}{cycle.wallFinishWithinBudget===false&&(en?" · Over budget":" · 含确认的总时长超过预算")}</p>}
      {cycle.journalIncomplete&&<p>分类记录未及时确认。本轮只交付已经核验的结果，不创建学习建议。</p>}
      <p>本模块的本地研究累计试验 {cycle.experiments} 次，策略版本 {cycle.researchVersion}。</p>
      {cycle.researchReturn?.workflow&&<p>工作流复验通过。{cycle.researchReturn.workflow==="admitted"?"新组合可以参与本次建议。":"保留已验证的同等组合。"}只有你采纳后才会改变设计。</p>}
      {cycle.researchReturn?.ranking&&<p>{cycle.researchReturn.ranking==="admitted"?"新的建议排序通过独立验证。":"建议排序沿用当前策略。"}</p>}
      {!!cycle.workflowTrials&&<p>另对比了 {cycle.workflowTrials} 个本机步骤组合。{cycle.workflowChecks?
        "当前组合已通过 "+cycle.workflowChecks+" 组独立样例，只有你采纳后才会加入模块。":"本次不采用组合建议。"}</p>}
    </details>
  </section>;
}
