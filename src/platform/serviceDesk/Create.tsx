import {useEffect, useRef, useState} from "react";
import {decodeCard, presentOutput, recipes, type Recipe, type ToolCard} from "../../lib/serviceDesk";
import {presets22} from "../../lib/forge22presets";
import {hasLocalDesktopEngine, runSandboxedTool} from "../engineGateway";
import {agentHome, agentPlan, executeAgent, reportAgent, isRuleSet, cleaningSteps, stepLabels,
  type AgentRun, type CleanStep, type MadeTool} from "../serviceAgent";
import {initialDetails,useDetails} from "./useDetails";
import {request} from "../assistance/bridge";
import {TaskAssistant} from "../assistance/TaskAssistant";
import {plainText} from "./files";
import {Mark} from "../Valley";
import {errorMessage, type Task} from "./contracts";
import {useCheckpoint} from "./Checkpoint";
import {Export, MethodHint, Receipt, feedbackFor} from "./Delivery";

function newCard(recipe:Recipe):ToolCard {
  return {v:1,recipe,name:recipes[recipe].name,params:recipe==="unit"?["kg","g"]:presets22[recipe].fields.slice(1).map(x=>x.value),numbered:false};
}
function listWith(steps:CleanStep[],name=recipes.list.name):ToolCard{
  return {v:2,recipe:"list",name,params:[],numbered:steps.includes("number"),rules:steps};
}
export function Create({files,report,preferred,snapshot,checkpoint,goal,drafts,quiet,suspended}:Task){
  const restored=snapshot?.mode==="create"?snapshot:undefined;
  const firstChoice=preferred&&Object.hasOwn(recipes,preferred)?preferred as Recipe:"list";
  const [customCard,set]=useState<ToolCard|undefined>(restored?.card);
  const [suggested,propose]=useState<{id:string;ticket?:string;rules:CleanStep[]}>();
  const current=customCard??newCard(firstChoice);
  const card=suggested?listWith(suggested.rules,current.name):current;
  const [customInput,change]=useState<string|undefined>(restored?.input);
  const [result,show]=useState(restored?.result??"");
  const [busy,working]=useState(!!files.length||!restored&&hasLocalDesktopEngine());
  const [error,fail]=useState("");
  const [imported,reuse]=useState(false);
  const [made,receipt]=useState<AgentRun<MadeTool>>();
  const detail=useDetails(made,!!(quiet||suspended||restored||suggested));
  const [baseline,startFrom]=useState<CleanStep[]>();
  const [goalSteps,explicitSteps]=useState<CleanStep[]>();
  const [detailEnabled,observe]=useState<AbortSignal>();
  const rollback=useRef<()=>void>();
  const [presetSession,bindPreset]=useState<string>();
  const [saved,remember]=useState(false);
  const [explicit,requested]=useState(false);
  const [advice,explain]=useState("");
  const touched=useRef(false);
  const steps:CleanStep[]=card.rules??(card.numbered?["trim","unique","number"]:["trim","unique"]);
  const allowSteps=card.recipe==="list"&&hasLocalDesktopEngine();
  const controller=useRef<AbortController>();
  const preset=presets22[card.recipe];
  const first=preset.fields[0];
  const input=customInput??(files.length||card.recipe==="list"?"":first.value);
  useCheckpoint(checkpoint,async()=>{
    if(busy)throw Error("等工具处理完成后再保留。");
    return {mode:"create",card:current,input,result};
  });
  useEffect(()=>{
    let live=true;
    if(!files.length&&!restored&&hasLocalDesktopEngine()){
      void Promise.all([quiet?null:agentHome(),goal?agentPlan(goal,"create"):null,initialDetails("create",detail.signal,quiet)])
        .then(([offer,plan,defaults])=>{
        if(!live||touched.current)return;
        if(detail.signal.aborted){offer=null;defaults=undefined}
        observe(defaults?detail.signal:undefined);
        const initial=plan?.rules??(offer?.ruleSource==="kept"?offer.rules:defaults?.rules??offer?.rules);
        startFrom(initial??["trim","unique"]);
        explicitSteps(plan?.rules);
        if(plan?.recipe)requested(true);
        if(plan?.rules){
          set(listWith(plan.rules));remember(offer?.rules?.join()===plan.rules.join());change("");
          explain("按这次的目标准备了步骤，你可以随时改动。");
        }else if(plan?.recipe&&(plan.recipe!=="list"||!initial)){
          set(newCard(plan.recipe));change(undefined);
        }else if(defaults?.rules&&offer?.ruleSource!=="kept"&&(plan?.recipe==="list"||!preferred||preferred==="list")){
          set(listWith(defaults.rules));remember(false);change("");
          explain("已参考之前的调整与复用记录。可以修改，或在反馈与偏好中忘记。");
        }else if(offer?.rules&&(plan?.recipe==="list"||offer.ruleSource==="kept"||!preferred||preferred==="list")){
          set(listWith(offer.rules));remember(true);change("");
          explain(offer.ruleSource==="learned"?"你在不同日期导出过相同的整理方式。这次先用它，可以调整或忘记。":"沿用你在这台设备上保留的整理方式。");
        }
      }).catch(e=>{if(live){fail(errorMessage(e));set(newCard("list"))}})
        .finally(()=>{if(live)working(false)});
    }
    if(files.length)void plainText(files[0],16384).then(decodeCard).then(file=>{
      if(live){set(file);reuse(true);startFrom(file.rules??(file.numbered?["trim","unique","number"]:["trim","unique"]))}
    }).catch(e=>{if(live){fail(errorMessage(e))}}).finally(()=>{if(live)working(false)});
    return ()=>{live=false;controller.current?.abort()};
  },[]);
  function patch(delta?:Partial<ToolCard>){
    if(delta||suggested)drafts.edit("工具设置");
    if(suggested){propose(undefined);remember(false)}
    // Keep the validated session solely for a return to the starting steps.
    // The visible result and its exports must disappear on every edit.
    if(!delta)rollback.current=undefined;
    else if(allowSteps&&baseline){
      if(made&&detail.ready&&steps.join()!==baseline.join())rollback.current=()=>void detail.send("undo");
      if(delta.rules?.join()===baseline.join()){
        if(!suspended&&!quiet)rollback.current?.();
        rollback.current=undefined;
      }
    }
    touched.current=true;set({...current,...delta});show("");fail("");receipt(undefined);
  }
  function choose(recipe:Recipe){
    propose(undefined);
    rollback.current=undefined;
    startFrom(["trim","unique"]);explicitSteps(undefined);
    touched.current=true;set(newCard(recipe));reuse(false);show("");fail("");receipt(undefined);remember(false);explain("");
    if(input===first.value||!input.trim())change(recipe==="list"?"":presets22[recipe].fields[0].value);
  }
  async function run(){
    rollback.current=undefined;
    if(suggested){
      set(card);remember(false);drafts.edit("工具设置");
    }
    const stop=controller.current=new AbortController();
    bindPreset(undefined);
    touched.current=true;working(true);fail("");show("");receipt(undefined);
    try{
      const validated=decodeCard(JSON.stringify(allowSteps?listWith(steps,card.name):card));
      if(allowSteps){
        const enabled=!quiet&&!restored&&(detailEnabled===detail.signal||
          !!(await initialDetails("create",detail.signal)));
        if(stop.signal.aborted)return;
        const job=await executeAgent("create",{text:input,rules:steps,
          ...(suggested&&!quiet&&!detail.signal.aborted?{appliedOfferId:suggested.id}:{}),
          ...(enabled?{baselineRules:baseline,...(imported?{explicit:[...cleaningSteps]}:goalSteps?{explicit:goalSteps}:{})}:{})},
          {restored:!!restored,quiet:quiet||detail.signal.aborted},detail.signal);
        if(stop.signal.aborted)return;
        if(!job?.result.output||!isRuleSet(job.result.rules)||job.result.rules.join()!==steps.join()||job.result.tests<1)
          throw Error("没有通过这份材料的检查，请调整整理步骤。");
        set(validated);receipt(job);show(job.result.output);
        if(job.route==="reuse")void reportAgent(job,"reuse","list");
        return;
      }
      if(validated.v===2)throw Error("这份整理工具需要在桌面版运行。");
      // A previous list tool owns a different agent receipt. Start a fresh
      // preset session and bind its exports to this exact successful run.
      const real=input!==first.value&&(!restored||input!==restored.input);
      const id=real?crypto.randomUUID():undefined;
      if(id)report("open",undefined,id);
      const answer=await runSandboxedTool(preset,[input,...validated.params],stop.signal);
      if(!stop.signal.aborted){
        set(validated);show(presentOutput(answer,card.numbered));
        if(id){
          bindPreset(id);
          report(imported?"reuse":"success",imported?validated.recipe:undefined,id);
        }
      }
    }catch(e){if(!stop.signal.aborted){fail(errorMessage(e))}}
    finally{if(!stop.signal.aborted){working(false);propose(undefined)}}
  }
  const onExport = made ? feedbackFor(made,report) : () => {
    if(presetSession)report("export",card.recipe,presetSession);
  };
  return <div ref={detail.area} data-detail-area="create" className="sd-two">
    <section className="sd-card">
      {!explicit&&!imported&&!restored&&!quiet&&!suspended&&!touched.current&&firstChoice!=="list"&&firstChoice===card.recipe&&!busy&&
        <MethodHint reset={()=>{choose("list");void reportAgent({kind:"create",session:""},"resetMethod")}}>先用常用的「{recipes[card.recipe].name}」</MethodHint>}
      <div className="sd-line"><h2>{imported?"复用我的工具":"选一个起点"}</h2>
        <select aria-label="工具类型" data-service-recipe="" disabled={busy} value={card.recipe}
          onChange={e=>{
            const next=e.currentTarget.value as Recipe;
            drafts.replace(["工具设置"],()=>choose(next));
          }}>
          {Object.entries(recipes).map(([id,r])=><option key={id} value={id}>{r.name}</option>)}
        </select>
      </div>
      {allowSteps?<div className="sd-recipe" data-agent-recipe="">
        <p className="sd-tip">每行一项，空行自动跳过。点选要保留的步骤。</p>
        <div className="sd-actions">{cleaningSteps.map(step=><button type="button" key={step}
          data-agent-rule={step} aria-pressed={steps.includes(step)} disabled={busy||steps.length===1&&steps.includes(step)}
          onClick={()=>{
            const next=cleaningSteps.filter(k=>k===step?!steps.includes(k):steps.includes(k));
            patch(listWith(next,card.name));explain("");remember(false);
          }}>{steps.includes(step)&&<Mark name="check" n={14}/>}{stepLabels[step]}</button>)}</div>
        {baseline&&steps.join()!==baseline.join()&&<details className="sd-revision" data-detail-rules="">
          <summary>查看步骤变化</summary>
          <p>最初 · {baseline.map(s=>stepLabels[s]).join(" → ")}</p>
          <p>现在 · {steps.map(s=>stepLabels[s]).join(" → ")}</p>
          <small>{made&&!suggested?"已按当前步骤核对。":"整理并核对后才能看到新结果。"}</small>
          <div><button type="button" data-detail-restore-rules="" className="sd-link" disabled={busy}
            onClick={()=>{
              patch(listWith(baseline,card.name));explain("已恢复原步骤，请重新整理并核对。");remember(false);
            }}>恢复原步骤</button></div>
        </details>}
        {advice&&<small role="status">{advice}</small>}
      </div>:<p className="sd-tip">{card.recipe==="list"?"移除每行两端的空格、空白行和重复项，保留首次出现的顺序。":preset.description}</p>}
      <label>工具名称<input data-service-name="" maxLength={40} value={card.name} disabled={busy}
        onChange={e=>patch({name:e.target.value})}/></label>
      <label>{first.label}
        <textarea data-service-input="" spellCheck={false} disabled={busy} value={input} rows={first.kind==="number"?1:5}
          maxLength={12000} placeholder="在这里输入待处理的内容" onChange={e=>{
            const value=e.currentTarget.value;
            drafts.edit("工具输入",!!value.trim()&&value!==first.value);
            change(value);patch();
          }}/>
      </label>
      {!!card.params.length&&<div className="sd-actions">{card.params.map((param,i)=>
        <label key={i}>{preset.fields[i+1].label}
          <input data-service-param={i} disabled={busy} value={param} maxLength={24} onChange={e=>
            patch({params:card.params.map((v,j)=>i===j?e.target.value:v)})}/>
        </label>)}</div>}
      <div className="sd-line">
        {!allowSteps&&<label className="sd-check"><input type="checkbox" checked={card.numbered} disabled={busy}
          onChange={e=>patch({numbered:e.target.checked})}/>逐行编号</label>}
        <button data-service-run="" className="sd-primary" disabled={busy||!input.trim()||!card.name.trim()}
          onClick={run}>{busy?"处理中…":allowSteps?"整理并核对":"运行工具"}<Mark name="right" n={15}/></button>
      </div>
      {error&&<p role="alert">{error}</p>}
    </section>
    <section className="sd-card">
      {suggested&&!busy&&<aside data-service-assist="create" data-assist-preview="" tabIndex={-1} aria-label="清单步骤预览">
        <p role="status">已填好建议步骤，原输入不变。点「整理并核对」查看结果。</p>
        <button type="button" className="sd-link" data-assist-undo="" onClick={()=>{
          propose(undefined);
          if(suggested.ticket)void request("create","undo",{assistId:suggested.ticket,offerId:suggested.id});
        }}>撤销这一步</button>
      </aside>}
      <TaskAssistant kind="create" preview={!!suggested} onReset={()=>propose(undefined)} assistId={suggested?.ticket??made?.assistId} suspended={suspended||busy}
        disabled={quiet||!!restored||!allowSteps} apply={(offer,ticket)=>{
          if(!made||busy||!result)return;
          if(offer.action==="save"){
            const button=detail.area.current?.querySelector<HTMLButtonElement>("[data-service-export]");
            if(!button||button.disabled)return;
            button.focus();
            return {message:"已定位到「保存工具」。文件只含设置，下次拖回即可复用。"};
          }
          if(offer.action!=="list"||!isRuleSet(offer.rules)||suggested)return;
          propose({id:offer.id,ticket,rules:offer.rules});
          requestAnimationFrame(()=>detail.area.current?.querySelector<HTMLElement>("[data-assist-preview]")?.focus());
          return {message:"已填入步骤。"};
        }}/>
      {!suggested&&<>
      <div className="sd-line"><h2>{result?card.name+" · 结果":"处理结果"}</h2><Receipt run={made} version={detail.version}/></div>
      {made&&<p className="sd-tip">{made.result.tests} 项核对通过，移除 {made.result.removed} 行。</p>}
      {result?<pre data-service-result="">{result}</pre>:
        <p className="sd-tip">用自己的数据试一遍。结果合适，就能把工具带走，下次拖回这里继续用。</p>}
      {result&&<>
        <div className="sd-actions">
          {made?.session&&<button type="button" className="sd-primary" data-agent-keep="" disabled={busy}
            onClick={async()=>{
              working(true);
              try{
                const ok=await reportAgent(made,saved?"unkeep":"keep");
                if(ok){explain(saved?"下次不再自动使用这套步骤，其他设置已保留。":"已保留整理步骤，下次打开自动准备。");remember(!saved)}
                else explain("没有更改本机记忆。仍可单独保存工具文件。");
              }finally{working(false)}
            }}>{saved?"忘记这套步骤":"下次沿用"}</button>}
          <Export name="咚豆.dbtool.json" type="application/json" method={card.recipe} report={made?feedbackFor(made,report,false,undefined,"tool"):onExport} onSaved={drafts.savedVersion()} data={JSON.stringify(card)}>保存工具</Export>
          <Export name="咚豆-处理结果.txt" report={onExport} onSaved={drafts.savedVersion()} method={card.recipe} data={result} extra>导出结果</Export>
        </div>
        <p className="sd-tip">工具文件只含名称、类型、参数和整理步骤。保存前请检查名称和参数。</p>
      </>}
      </>}
    </section>
  </div>;
}
