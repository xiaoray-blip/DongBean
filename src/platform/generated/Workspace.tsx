import {platformCategory} from "../../lib/platformCategory";
import {previewable} from "../../lib/service/cycle/previewable";
import {useEffect,useRef,useState} from "react";
import type {Capability,Reply,Suggestion} from "../../lib/service/platform/contract";
import {permissionPage} from "../Portal";
import type {Destination} from "../navigation";
import {passageText} from "../serviceDesk/files";
import {bindRevision,FailedRun,perform,type Operation,type Revision} from "./data";
import {hasValue,missing,prefill,problem,retained,runnable,transfer,type Material,type Result} from "./model";
import type {Session} from "./Studio";
import type {CoachProps} from "./CoachProps";
import {CoachSlot} from "./CoachSlot";
import {Inputs} from "./Inputs";
import {Results} from "./Results";
import {ResearchPanel,ResearchUse} from "./ResearchPanel";
import {ServiceReceipt} from "./ServiceReceipt";
import {EditDesign} from "./EditDesign";

type Props={session:Session;active:boolean;quiet:boolean;rename:(title:string)=>void;
  navigate:(to:Destination)=>void;continueWith:(value:string)=>void};
type Snapshot=Revision&{after:Material;material:Material;result?:Result;handoff:Reply["handoff"]};
const errorText=(e:unknown)=>e instanceof Error?e.message:"未能核验，当前内容未变。";
const priorOutput=(value?:Result)=>value?{...value,historical:true}:undefined;

export function Workspace({session,active,quiet,rename,navigate,continueWith}:Props){
  const [goal,describe]=useState(session.goal);
  const [revision,amend]=useState("");
  const [source,fill]=useState(session.source??"");
  const [catalog,offer]=useState<Capability[]>([]);
  const [handoff,refer]=useState<Reply["handoff"]>();
  const [revisionPair,define]=useState<Revision>();
  const design=revisionPair?.design;
  const [material,set]=useState<Material>({inputs:{},rows:[]});
  const [result,display]=useState<Result&{historical?:boolean}>();
  const [early,showEarly]=useState<Result>();
  // A restored output is still readable, but its run can no longer be confirmed.
  const [cycle,receive]=useState<Reply["cycle"]>();
  // Editing inputs invalidates a delivery, not the verified method. Keep
  // only its stop handle mounted until this version's next explicit run.
  const [editingStudy,retainStudy]=useState<{runId:string;version:number;applied:boolean}>();
  const currentStudy=cycle?.canStudy&&cycle.outcome==="unknown"&&cycle.runId?
    {runId:cycle.runId,version:cycle.version,applied:!!cycle.researchUse||!!cycle.researchReturn}:undefined;
  const study=currentStudy??editingStudy;
  const [history,remember]=useState<Snapshot[]>([]);
  const [editing,edit]=useState(false);
  const [busy,wait]=useState(false);
  const [running,executing]=useState(false);
  const [issue,warn]=useState("");
  const [notice,note]=useState("");
  const [clarify,ask]=useState("");
  const [primaryPaused,pause]=useState(false);
  const [blockedDomains,block]=useState<string[]>([]);
  const paused=primaryPaused||blockedDomains.length>0;
  function applyPolicy(reply:Reply){
    if(reply.paused===undefined)return;
    pause(reply.paused);block(reply.blockedDomains??[]);
    if(reply.paused||reply.blockedDomains?.length){receive(undefined);retainStudy(undefined);hint(undefined)}
  }
  const [suggestion,hint]=useState<Suggestion>();
  const [stage,phase]=useState<CoachProps["stage"]>("ready");
  const [attempts,tried]=useState(0),[completed,done]=useState(0);
  const owner=useRef<AbortController>();
  const serial=useRef(false);
  const epoch=useRef(0);
  const [mode,participate]=useState<Reply["mode"]>();
  const [reason,explain]=useState<string>();
  const [problemField,locate]=useState<string>();
  const [confirmUndo,confirm]=useState(false);
  const [replacement,replace]=useState<string>();
  const [model,allow]=useState(false);
  const [previewVersion,preview]=useState<number>();
  const optedIn=!!design&&previewVersion===design.version;
  const previewAllowed=!!design&&active&&!quiet&&!paused&&!editing&&!design.repeat&&
    design.steps.length<=6&&design.steps.every(s=>previewable(s.op))&&
    cycle?.evaluation?.attention!=="quiet";
  useEffect(()=>{
    function withdraw(){preview(undefined)}
    window.addEventListener("dongbean:platform-permission",withdraw);
    if(!previewAllowed)withdraw();
    return ()=>window.removeEventListener("dongbean:platform-permission",withdraw);
  },[previewAllowed]);
  useEffect(()=>{
    if(!optedIn||!design||!previewAllowed)return;
    const version=design.version;
    return ()=>{
      if(!owner.current?.signal.aborted)
        void perform(session.id,{event:"discard",version},false).catch(()=>{});
    };
  },[optedIn,previewAllowed,design,session.id]);
  useEffect(()=>{
    if(!optedIn||!previewAllowed||!design||material.rows.length||missing(design.fields,material.inputs))return;
    const current=epoch.current;
    const pending=new AbortController();
    const timer=window.setTimeout(()=>{
      if(current!==epoch.current)return;
      const signal=owner.current?.signal;
      if(!signal||signal.aborted||serial.current||!document.hasFocus())return;
      void perform(session.id,{event:"precompute",version:design.version,inputs:material.inputs},false,
        AbortSignal.any([signal,pending.signal,AbortSignal.timeout(2500)]))
        .catch(()=>{}); // Optional. Only an explicit run can deliver or report errors.
    },450);
    return ()=>{pending.abort();window.clearTimeout(timer)};
  },[design,material,optedIn,previewAllowed,session.id]);
  const invalidate=()=>{showEarly(undefined);epoch.current++;receive(undefined);hint(undefined);locate(undefined);confirm(false)};
  useEffect(()=>{
    const withdraw=()=>{retainStudy(undefined);invalidate()};
    window.addEventListener("dongbean:platform-permission",withdraw);
    return ()=>window.removeEventListener("dongbean:platform-permission",withdraw);
  },[]);
  useEffect(()=>{
    showEarly(undefined);epoch.current++;
    if(!active||quiet)retainStudy(undefined);
    if(quiet)receive(undefined);
  },[active,quiet]);
  const fail=(message:string)=>{tried(n=>n+1);warn(message);phase("blocked");note("")};
  const change=(value:Material,fields:string[])=>{
    if(optedIn&&design)void perform(session.id,{event:"discard",version:design.version},false,owner.current?.signal).catch(()=>{});
    if(design&&fields.length)display(priorOutput(retained(design,design,result,fields)));
    if(currentStudy&&currentStudy.version===design?.version&&active&&!quiet&&!paused)retainStudy(currentStudy);
    invalidate();set(value);phase("editing");hint(undefined);warn("");note("");
  };
  function accept(reply:Reply,op:Operation){
    const next=reply.design;
    if(next){
      const invalid=problem(next);
      if(invalid)throw Error(invalid);
      const pair=bindRevision(op.event,next,reply.goalVersion,revisionPair,history.at(-1));
      if(!revisionPair){
        set({inputs:prefill(next.fields,source),rows:[]});
        phase("ready");
      }else{
        const {design}=revisionPair;
        retainStudy(undefined);
        receive(undefined);
        const prior=op.event==="undo"?history.at(-1):undefined;
        if(prior){
          set(prior.material);display(priorOutput(prior.result));refer(prior.handoff);remember(history.slice(0,-1));
          note("已恢复上次的结构、录入和结果。");
        }else{
          const updated=transfer(design,next,material,!!op.design);
          remember([...history.slice(-11),{...revisionPair,material,result,handoff,after:updated}]);
          set(updated);display(priorOutput(retained(design,next,result)));
          note("已调整，原来的输入与结果可通过撤销找回。");
        }
        amend("");edit(false);phase("revised");
      }
      participate(reply.mode);explain(reply.reason);define(pair);rename(next.title);ask("");
    }
    if(reply.catalog)offer(reply.catalog);
    if(reply.handoff||op.event==="design")refer(reply.handoff);
    if(reply.clarify)ask(reply.clarify);
    if(reply.outputs){
      const verified=reply.ok&&reply.verified===true&&!reply.partial;
      display({outputs:reply.outputs,verified,partial:reply.partial,checks:reply.checks??[]});
      if(verified){
        const receipt=reply.cycle?.version===design?.version?reply.cycle:undefined;
        receive(receipt);tried(0);done(n=>n+1);phase("verified");
        if(!receipt)note("已核对本次计算。");
      }else{
        const receipt=reply.cycle;
        if(reply.partial&&receipt&&receipt.version===design?.version&&receipt.evaluation?.goalVersion===revisionPair?.goalVersion&&
           receipt.evaluation?.execution==="partial"&&receipt.evaluation.feedback==="unavailable")receive(receipt);
        if(reply.reason)explain(reply.reason);
        fail(reply.error||"有结果尚未通过核验，请检查输入和步骤。");
      }
    }
    applyPolicy(reply);
    if(reply.feedbackUnconfirmed)note(op.event==="undo"?
      "已恢复上次的结构、录入和结果。反馈记录尚未确认。":"已隐藏本次建议。反馈记录尚未确认。");
    if(op.event==="save")note(reply.scope==="local"?"已在本机保留结构，未保存材料和结果。":"本次使用期间可在「我的模块」复用结构。");
    if(op.event!=="status"&&op.event!=="save"&&op.event!=="catalog")hint(reply.suggestion);
  }
  async function act(op:Operation,confirmed=false):Promise<Reply|undefined>{
    const controller=owner.current;
    if(!active||!controller||controller.signal.aborted||serial.current)return;
    const passive=op.event==="inspect"||op.event==="status";
    const answering=op.event==="satisfied"||op.event==="unsatisfied";
    if(answering&&(!op.runId||op.runId!==cycle?.runId||cycle.outcome!=="unknown"||cycle.version!==design?.version))return;
    if(op.event==="undo"&&!confirmed&&history.at(-1)?.after!==material){confirm(true);return}
    if(!passive){
      serial.current=true;epoch.current++;confirm(false);wait(true);warn("");note("");
      // Keep the keyed study mounted while this request is in flight. Its
      // cleanup is a real stop command and may overtake the inventory read.
      // Hide the previous receipt for a rerun, but keep the response
      // controls mounted when they need to restore keyboard focus.
      if(op.event==="run"){executing(true);display(priorOutput)}
      if(op.event!=="save")hint(undefined);
    }
    const version=epoch.current;
    const stream=op.event==="run"&&op.allowPartial===true&&!paused&&!quiet&&design;
    let unlink:(()=>void)|undefined;
    if(stream){
      const progressId=crypto.randomUUID();
      op={...op,progressId};
      unlink=window.dongBeanEngine?.onServiceProgress?.(message=>{
        if(controller.signal.aborted||epoch.current!==version||message?.taskId!==session.id||
           message.version!==stream.version||message.progressId!==progressId||!message.checks?.length)return;
        showEarly({verified:false,partial:true,outputs:message.outputs,checks:message.checks});
      });
    }
    try{
      const reply=await perform(session.id,{...op,version:design?.version},quiet,controller.signal,
        revisionPair?.goalVersion,op.event==="run"?design:undefined);
      if(controller.signal.aborted)return;
      if(passive){
        if(version!==epoch.current||serial.current)return;
        applyPolicy(reply);
        if(op.event==="inspect")hint(reply.suggestion);
        return reply;
      }
      if(answering){
        const receipt=reply.cycle;
        if(!receipt||receipt.runId!==op.runId||receipt.version!==design?.version||
           receipt.outcome!==(op.event==="satisfied"?"met":"unmet"))throw Error("未能确认这次选择，请重新运行后再试。");
        receive(current=>current?.runId===receipt.runId?receipt:current);
        return reply;
      }
      if(version!==epoch.current){delete reply.suggestion;delete reply.cycle}
      accept(reply,op);
      return reply;
    }catch(e){
      if(!controller.signal.aborted&&!passive){
        if(answering){warn(errorText(e));return}
        // Declining the native dialog does not change the verified work or
        // the number of unsuccessful attempts at the current step.
        if(/^(?:本次|本机|桌面)?操作已取消[。.]?$/.test(errorText(e))){
          note("本次操作已取消。");return;
        }
        if(e instanceof Error&&"reason" in e&&typeof e.reason==="string")explain(e.reason);
        if(e instanceof FailedRun&&version===epoch.current)receive(e.receipt);
        fail(errorText(e));
      }
    }finally{
      unlink?.();if(stream)showEarly(undefined);
      if(!passive&&!controller.signal.aborted){
        if(op.event==="run"){
          executing(false);
          retainStudy(undefined);
          // Failed and partial attempts have no feedback ID. Compare their
          // actual receipts instead of treating all missing IDs as equal.
          receive(current=>current===cycle||current?.runId&&current.runId===cycle?.runId?undefined:current);
        }
        serial.current=false;wait(false);
      }
    }
  }
  function designGoal(){
    if(!goal.trim())return fail("请说说想处理什么，最后希望看到什么。");
    if(goal.length>1000||source.length>65536)return fail("请将目标控制在 1000 字内，选取不超过 65536 字的材料。");
    const context=session.active&&/^[a-z][a-z0-9_-]{0,47}$/i.test(session.active)?session.active:undefined;
    allow(false);void act({event:"design",goal:goal.trim(),source:source||undefined,active:context,allowLocalModel:model||undefined});
  }
  function run(allowPartial:boolean){
    if(!design)return;
    if(material.rows.length&&hasValue(design.fields,material.inputs)){
      locate("pending-row");return fail("请先把当前录入的一条加入记录。");
    }
    for(const row of material.rows.length?material.rows:[material.inputs]){
      const field=missing(design.fields,row);
      if(field){locate(field.id);return fail("请填写「"+field.label+"」再运行。")}
    }
    void act({event:"run",inputs:material.inputs,rows:material.rows.length?material.rows:undefined,allowPartial:allowPartial||undefined});
  }
  async function read(file:File){
    if(!/\.(pdf|docx|pptx|txt|md|csv|tsv|json|log)$/i.test(file.name))return fail("这个附件需在原工具中打开。也可在这里粘贴要处理的文本。");
    const controller=owner.current;
    if(!controller||serial.current)return;
    serial.current=true;wait(true);warn("");
    try{
      const doc=await passageText(file);
      if(controller.signal.aborted)return;
      if(doc.truncated||doc.text.length>65536)throw Error("资料较长，请选取要处理的一段粘贴到这里。");
      if(source&&source!==doc.text)replace(doc.text);else fill(doc.text);
    }catch(e){if(!controller.signal.aborted)fail(errorText(e))}
    finally{if(!controller.signal.aborted){serial.current=false;wait(false)}}
  }
  useEffect(()=>{
    const controller=new AbortController();
    owner.current=controller;
    // Defer through the StrictMode rehearsal to create one host ticket only.
    queueMicrotask(()=>{
      if(controller.signal.aborted)return;
      if(session.moduleId)void act({event:"load",moduleId:session.moduleId});
      else if(goal.trim()&&!session.files?.length)designGoal();
      else void act({event:"catalog"});
    });
    return ()=>{
      controller.abort();
      queueMicrotask(()=>{
        if(owner.current===controller)void perform(session.id,{event:"leave"},false).catch(()=>{});
      });
    };
  },[]);
  useEffect(()=>{
    if(!active)return;
    function follow(e:Event){
      const value=(e as CustomEvent<string>).detail;
      if(typeof value!=="string"||!value.trim()||value.length>1000||busy||editing)return;
      e.preventDefault();
      if(design){amend(value);void act({event:"revise",goal:value})}
      else describe(value);
    }
    window.addEventListener("dongbean:module-revise",follow);
    return ()=>window.removeEventListener("dongbean:module-revise",follow);
  });
  const modelConsent=<label className="gm-model"><input type="checkbox" data-module-use-model="" checked={model} onChange={e=>allow(e.target.checked)}/>本次请内置模型拟定结构（仅本机，需确认）</label>;
  const domain=catalog.find(c=>c.id===design?.steps[0]?.op)?.domain;
  return <article className="gm-body" data-module-session={session.id} hidden={!active}>
    <fieldset disabled={busy} aria-busy={busy}>
      {!design?<section className="gm-start">
        <h2>这次想做什么？</h2>
        <label>说说你的目标<textarea data-module-goal="" value={goal} rows={3} maxLength={1000} onChange={e=>describe(e.target.value)}/></label>
        {!!session.files?.length&&<div className="gm-actions">{session.files.map((file,i)=>
          <button key={i} data-module-attachment="" onClick={()=>void read(file)}>读取附件 {i+1} 到下方预览</button>)}</div>}
        {replacement!==undefined&&<div className="gm-confirm" role="alert">已读取附件。要替换下方现有材料吗？
          <button onClick={()=>replace(undefined)}>保留原材料</button>
          <button data-module-replace="" onClick={()=>{fill(replacement);replace(undefined)}}>替换材料</button>
        </div>}
        <details open={!!source||!!session.files?.length}><summary>本次材料（可选）</summary>
          <textarea aria-label="材料预览" data-module-source="" maxLength={65536} rows={6} value={source} onChange={e=>{fill(e.target.value);replace(undefined)}}/>
          <p>仅使用这里确认的文字。生成后可继续调整输入。</p>
        </details>
        {clarify&&<div className="gm-card" data-module-clarify="" role="status">{clarify}</div>}
        {!!catalog.length&&<label>或从可用能力开始<select value="" data-module-choose="" onChange={e=>describe((goal+" "+e.target.value).trim())}>
          <option value="">选择后可继续补充目标</option>
          {catalog.filter(runnable).map(c=><option key={c.id} value={c.label}>{c.label}</option>)}
        </select></label>}
        {modelConsent}
        <button disabled={replacement!==undefined} data-module-plan="" className="gm-primary" onClick={designGoal}>生成工作模块</button>
      </section>:<div data-generated-module="" data-module-version={design.version}>
        <div className="gm-heading"><h2>{design.title}</h2><div className="gm-actions">
          <button data-module-edit="" aria-expanded={editing} onClick={()=>edit(!editing)}>{editing?"取消修改":"调整组成"}</button>
          {!!history.length&&<button disabled={editing} data-module-undo="" onClick={()=>void act({event:"undo"})}>撤销调整</button>}
          <button disabled={editing} data-module-keep="" onClick={()=>void act({event:"save"})} title="只保留栏目、步骤与展示方式">保留结构</button>
        </div></div>
        <div className="gm-summary"><span>{design.summary}</span><small>保留前请核对名称、列名和选项，避免包含私人信息。保留结构不会保存输入和结果。</small></div>
        {confirmUndo&&<div className="gm-confirm" role="alert">调整后录入的内容已变化。撤销会用调整前的输入、记录和结果替换当前内容。
          <button onClick={()=>confirm(false)}>保留当前内容</button>
          <button data-module-confirm-undo="" onClick={()=>void act({event:"undo"},true)}>恢复调整前的内容</button>
        </div>}
        {editing?<EditDesign key={design.version} design={design} catalog={catalog} cancel={()=>edit(false)}
          apply={value=>void act({event:"revise",design:value})}/>:<>
          {previewAllowed&&<label className="gm-model"><input type="checkbox" data-module-precompute=""
            checked={optedIn} onChange={e=>preview(e.target.checked?design.version:undefined)}/>
            本版输入停顿后，允许在本机提前试算支持的步骤。结果只在内存保留，最长 5 分钟，点击运行后才展示。</label>}
          {active&&!busy&&!quiet&&!paused&&result?.verified&&cycle?.version===design.version&&
            cycle.outcome==="unknown"&&cycle.canStudy&&cycle.researchUse&&
            <ResearchUse key={cycle.runId} use={cycle.researchUse}/>}
          <div className="gm-run">
            <Inputs key={design.version} {...{design,material,run}} active={active&&!quiet&&!paused} update={change}/>
            {early&&busy&&!quiet&&!paused?<div data-module-in-progress=""><p role="status">其余步骤仍在运行。</p>
              <Results design={design} result={early} continueWith={continueWith}/></div>:
              result?<Results {...{design,result,continueWith}} historical={result.historical}/>:<section className="gm-preview">
              <h3>将得到</h3>{design.views.map(v=><span key={v.id}>{v.label}</span>)}
            </section>}
          </div>
          {!running&&cycle?.version===design.version&&!quiet&&!paused&&
            (result?.verified&&!result.historical||cycle.evaluation?.execution==="partial"||cycle.evaluation?.execution==="failed")&&
            <ServiceReceipt key={active?cycle.runId:"hidden"} cycle={cycle} revert={history.length?()=>void act({event:"undo"}):undefined}
              respond={(event,effort)=>act({event,runId:cycle.runId,...(effort?{effort}:{})})}/>}
          {active&&!quiet&&!paused&&study?.version===design.version&&
            <ResearchPanel hidden={busy} key={"study-"+study.runId} taskId={session.id} runId={study.runId} version={design.version}
              applied={study.applied} stopOnly={!currentStudy}
              onStop={remaining=>{
                retainStudy(undefined);
                receive(current=>current&&current.runId===study.runId?{...current,researchUse:undefined,researchReturn:undefined}:current);
                if(!remaining)hint(undefined);
              }}/>}
          <div className="gm-revise">
            <input data-module-revision="" placeholder="继续说，比如再按一列汇总" aria-label="告诉咚豆要怎么改"
              maxLength={1000} value={revision} onChange={e=>amend(e.target.value)}/>
            <button data-module-revise="" disabled={!revision.trim()} onClick={()=>{allow(false);void act({event:"revise",goal:revision.trim(),allowLocalModel:model||undefined})}}>按要求调整</button>
          </div>
          {revision.trim()&&modelConsent}
          {clarify&&<p data-module-clarify="">{clarify}</p>}
          {active&&!quiet&&blockedDomains.length>0&&<p role="status">
            {blockedDomains.map(platformCategory).join("、")}类帮助已暂停。可在对应类别的模块恢复帮助，本模块仍可手动运行。
          </p>}
          <CoachSlot blocked={blockedDomains.length>0} taskId={session.id} {...{design,active,quiet,busy,paused:primaryPaused,stage,attempts,completed:cycle?.evaluation?.attention==="quiet"?0:completed,suggestion,act,mode,reason,problemField,domain}}/>
        </>}
      </div>}
      {!!handoff?.length&&<section className="gm-card" data-module-authorization="">
        <h3>还有步骤需要你确认</h3>
        {handoff.map(({domain,op,label,reason})=>{
          const page=permissionPage(op,domain);
          return <div className="gm-actions" key={op}><span>{label} · {reason}</span>
            {page&&<button data-module-handoff={op} onClick={()=>navigate(page[0])}>到{page[2]}确认</button>}</div>;
        })}
        <small>这里不会自动授权或传送材料。完成后从原页面返回，本次输入仍在。</small>
      </section>}
      <div className="gm-notice" role="status">{busy?"正在本机核对…":notice}</div>
      {issue&&<div className="gm-issue" role="alert">{issue}</div>}
    </fieldset>
  </article>;
}
