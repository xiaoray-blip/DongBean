import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import type {BoardSpec} from "../../lib/service/adaptive/geometry";
import {type Allocation} from "../adaptive/evidence";
import {DecisionEvidence,modeLabel} from "../adaptive/DecisionEvidence";
import {downloadLocal} from "../localDownload";
import {compose} from "./compose";
import {presets,type Preset} from "./intent";
import {change,compile,maxFile,parseScene,type Composition,type Operation} from "./recipe";
import {Assembly,PartsEditor} from "./PartsEditor";
import {Preview} from "./Preview";
import "./studio.css";

type Props={
  preset?:Preset;
  applied?:Composition;
  quiet:boolean;
  simple:boolean;
  apply:(value:Composition)=>void;
  undo:()=>void;
  close:()=>void;
};
type Draft={scene:Composition;allocation?:Allocation};

export default function StudioPanel({preset,applied,quiet,simple,apply,undo,close}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const pending=useRef<AbortController>();
  const [busy,wait]=useState(false);
  const [draft,setDraft]=useState<Draft>();
  const [notice,say]=useState("");
  const scene=draft?.scene??applied;
  const spec=scene?.recipe.spec;
  const title=spec?.preset==="custom"?"自由组合":spec?presets[spec.preset]:"选择一种布景";

  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    return ()=>{pending.current?.abort();node.close()};
  },[]);
  useEffect(()=>{if(preset)void generate({preset})},[preset]);

  async function run(operation:(signal:AbortSignal)=>Promise<Draft>){
    pending.current?.abort();
    const task=new AbortController();
    pending.current=task;
    say("");
    wait(true);
    try{
      const next=await operation(task.signal);
      if(!task.signal.aborted){
        setDraft(next);
        say("已核验尺寸和支撑关系。确认后才会应用。");
      }
    }catch{
      if(!task.signal.aborted)say("这次没有通过核验，原布景未更改。请重试或检查导入文件。");
    }finally{if(!task.signal.aborted)wait(false)}
  }

  function generate(spec:BoardSpec){
    return run(async signal=>{
      const {parts,allocation}=await compose(spec,quiet,signal);
      return {scene:compile({version:1,spec,seed:parts,steps:[]}),allocation};
    });
  }
  function modify(operation?:Operation){
    if(!scene)return;
    try{
      const next=operation?change(scene,operation):compile({...scene.recipe,steps:scene.recipe.steps.slice(0,-1)});
      setDraft({scene:next,allocation:draft?.allocation});
      say("已核验新的组合，原布景仍在。");
    }catch(error){say(error instanceof Error?error.message:"本次变换未通过核验。")}
  }
  function read(selected?:File){
    if(!selected)return;
    if(selected.size>maxFile||!selected.size)return say("请选择不超过 32 KB 的布景文件。");
    void run(async()=>({scene:parseScene(await selected.text())}));
  }
  function save(){
    if(!scene)return;
    const json=JSON.stringify(compile(scene.recipe).recipe);
    downloadLocal(new Blob([json],{type:"application/json"}),"咚豆布景.json",state=>{
      say(state==="saved"?"布景文件已保存。":state==="failed"?"导出失败，布景仍在。":
        state==="cancelled"?"已取消导出。":"未收到保存回执，请检查下载。");
    });
  }
  function commit(){
    if(!draft||busy)return;
    apply(compile(draft.scene.recipe));
    setDraft(undefined);
    say(simple?"已应用。当前是轻量视图，请在小岛设置中选择「回到 3D 小岛」查看。":"已应用到本次会话的三维小岛，关闭预览即可返回。");
  }
  return createPortal(<dialog className="wd-studio" data-world-studio="" aria-label="三维布景" ref={dialog}
    onCancel={e=>{e.preventDefault();close()}}>
    <header>
      <div><h2>三维布景</h2><small>先预览，再放到小岛。导出后可在下次导入。</small></div>
      <button type="button" data-world-close="" onClick={close}>返回</button>
    </header>
    <main>
      <section className="wd-result">
        {scene?<Preview scene={scene}/>:<div className="wd-empty">
          <svg width="90" height="90" viewBox="0 0 90 90" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
            <path fill="#dcede5" d="M45 8 80 27v36L45 82 10 63V27z"/><path fill="#f9d18f" d="M10 27 45 8 80 27 45 45Z"/><path d="M45 45v37"/>
          </svg>
          <b>{busy?"正在组合与校验…":"从预设开始，也可以自由搭建"}</b>
        </div>}
        <div className="wd-meta"><b>{title}</b>{scene&&<small data-world-validation="">
          {scene.parts.length} 个部件 · {scene.recipe.steps.length} 次编辑 · {draft?"预览中":"已应用"}
        </small>}</div>
        {draft?.allocation&&<details className="wd-evidence">
          <summary>初始构建 · {modeLabel(draft.allocation.mode)}</summary>
          <DecisionEvidence value={draft.allocation} kind={!busy&&!quiet&&!draft.scene.recipe.steps.length?"board":undefined}/>
        </details>}
      </section>
      <fieldset disabled={busy}>
        <legend>预设</legend>
        <div className="wd-choices">
          {(Object.keys(presets) as Preset[]).map(id=><button key={id} data-world-preset={id}
            aria-pressed={spec?.preset===id} onClick={()=>void generate({preset:id})}>{presets[id]}</button>)}
        </div>
        <Assembly generate={generate}/>
        {scene&&<PartsEditor scene={scene} apply={modify}/>}
        <div className="wd-file">
          <input hidden ref={file} type="file" data-world-file="" accept=".json,application/json"
            onChange={e=>{read(e.target.files?.[0]);e.target.value=""}}/>
          <button onClick={()=>file.current?.click()}>导入布景</button>
          <button disabled={!scene} data-world-export="" onClick={save}>导出布景</button>
        </div>
      </fieldset>
    </main>
    <footer>
      <span role="status">{busy?"正在构建并核验…":notice}</span>
      {busy?<button data-world-stop="" onClick={()=>{pending.current?.abort();wait(false);say("已取消本次预览。")}}>取消预览</button>:<>
        {draft&&<button data-world-cancel="" onClick={()=>{pending.current?.abort();setDraft(undefined);say("已放弃预览。")}}>放弃预览</button>}
        {draft&&!!scene?.recipe.steps.length&&<button data-world-backstep="" onClick={()=>modify()}>撤销编辑</button>}
        {applied&&!draft&&<button data-world-undo="" onClick={()=>{undo();say("已撤销上次布景。")}}>撤销布景</button>}
        <button data-world-apply="" disabled={!draft} onClick={commit}>{applied?"替换布景":"放到小岛"}</button>
      </>}
    </footer>
  </dialog>,document.body);
}
