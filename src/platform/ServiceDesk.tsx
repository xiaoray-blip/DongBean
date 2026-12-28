import {useRef, useState} from "react";
import {fileAccept, preferredMethod} from "../lib/serviceDesk";
import {Mark} from "./Valley";
import {pref} from "./Awakening";
import {modes, type Capture, type DeskProps} from "./serviceDesk/contracts";
import {accepts} from "./serviceDesk/files";
import {Checkpoint} from "./serviceDesk/Checkpoint";
import {useDeskSource} from "./serviceDesk/useDeskSource";
import {useDraftGuard} from "./serviceDesk/useDraftGuard";
import {Compare} from "./serviceDesk/Compare";
import {Study} from "./serviceDesk/Study";
import {Create} from "./serviceDesk/Create";
import {Media} from "./serviceDesk/Media";
import "./serviceDesk.css";

const tasks = {compare: Compare, study: Study, media: Media, create: Create};

export function ServiceDesk(props: DeskProps) {
  const {mode, preferred, suspended, guided, onClose, onNavigate, onOutcome, goal, lesson, embedded} = props;
  const guard = useDraftGuard(props);
  const {recording, drafts, leave, setRecording} = guard;
  const {area, source, open, fillTable, snapshot, needFile, loading, issue, invalid, abandonRestore} =
    useDeskSource(props, guard.replaceSource);
  const capture = useRef<Capture["current"]>();
  const [library, suspendResources] = useState(false);
  const [dragging, hover] = useState(false);

  const Work = tasks[mode];
  const {title, icon, button, target, more, hint} = modes[mode];
  const warning = guard.warning || invalid;

  function content() {
    if (loading) return <p role="status">正在恢复上次的现场…</p>;
    if (needFile || issue) return <section className="sd-card">
      <h2>{issue || "请选择上次播放的原片"}</h2>
      {needFile && <p>出于隐私考虑，原片和路径没有保存。选好原片后会恢复上次进度、选段与批注。</p>}
      <button className="sd-link" onClick={abandonRestore}>放弃恢复，重新开始</button>
    </section>;
    if (!accepts(mode, source.items)) return <p role="alert">文件格式或数量不匹配，请重新选择。</p>;
    return <Work key={mode + source.id} files={source.items} snapshot={snapshot} checkpoint={capture}
      drafts={drafts} fillTable={fillTable} goal={goal} lesson={lesson} setRecording={setRecording}
      quiet={props.quiet || guided || embedded} suspended={suspended || library} report={onOutcome}
      preferred={snapshot||props.quiet||guided||embedded?undefined:preferredMethod(mode, preferred, !!source.items.length)}/>;
  }

  return <>
    <div data-service-desk={mode} data-service-recording={recording}
      data-embedded={!!embedded} data-sd-large={pref("large") === "1"}
      data-service-source={source.id} data-over={dragging} ref={area} spellCheck={false}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        hover(true);
      }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hover(false); }}
      onDrop={e => {
        e.preventDefault();
        e.stopPropagation();
        hover(false);
        void open(Array.from(e.dataTransfer.files));
      }}>
      <div className="sd-wrap">
        <div className="sd-line sd-nav">
          <button className="sd-link" data-service-close="" disabled={recording} onClick={() => leave(onClose)}>
            <Mark name="back" n={17}/>{guided ? "返回引导" : "返回"}
          </button>
          {!embedded && <div className="sd-actions">
            {!loading && <Checkpoint mode={mode} capture={capture} drafts={drafts}/>}
            <button disabled={recording} className="sd-link" data-haven-rest=""
              onClick={() => window.dispatchEvent(new Event("dongbean:rest"))}>歇一会</button>
            {!guided && mode !== "media" && <button className="sd-link" data-service-more={target}
              onClick={() => onNavigate(target)}>{more}<Mark name="right" n={15}/></button>}
          </div>}
        </div>
        <div className="sd-line sd-head">
          <div className="sd-heading">
            <span><Mark name={icon} n={27}/></span>
            <div><h1>{lesson && mode === "media" ? "一起剪第一段视频" : title}</h1><p className="sd-tip">{hint}</p></div>
          </div>
          <label className="sd-picker sd-open"><Mark name="folder" n={18}/>{button}
            <input type="file" data-service-file="" disabled={recording || loading} accept={fileAccept[mode]}
              multiple={mode === "compare"} onChange={e => {
                void open(Array.from(e.target.files || []));
                e.target.value = "";
              }}/>
          </label>
        </div>
        {!embedded && props.resources?.(leave,suspendResources,recording)}
        {warning && <p role="alert">{warning}</p>}
        {content()}
        {guard.prompt}
        <p className="sd-foot"><Mark name="leaf" n={15}/>资料仅在本机处理。离开前请保留现场或导出成果。</p>
      </div>
    </div>
  </>;
}

export default ServiceDesk;
