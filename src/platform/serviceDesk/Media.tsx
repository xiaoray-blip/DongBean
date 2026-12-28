import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {clipNotes, toClock, validSelection} from "../../lib/serviceDesk";
import {mediaSignature} from "../../lib/deskContinuity";
import {playRange, type Player} from "./playRange";
import type {Task} from "./contracts";
import {useCheckpoint} from "./Checkpoint";
import {TaskAssistant} from "../assistance/TaskAssistant";
import {Export} from "./Delivery";

const intro = new URL("../intro.webm", import.meta.url).href;

export function Media({drafts,files,report:mediaReport,suspended,snapshot,checkpoint,lesson,setRecording,quiet}:Task){
  const restored=snapshot?.mode==="media"?snapshot:undefined;
  const report=files.length&&!restored?mediaReport:()=>{};
  const player=useRef<Player>(null);
  const [duration,measure]=useState(0);
  const [start,from]=useState(restored?.start??"0");
  const [end,to]=useState("");
  const [note,write]=useState(restored?.note??"");
  const [error,fail]=useState("");
  const [busy,work]=useState<"preview"|"record"|"">("");
  const [clip,keep]=useState<Blob>();
  const [editMode,edit]=useState(!!lesson||!!restored);
  const [progress,advance]=useState(0);
  const [completed,finish]=useState(0);
  const [blocked,stuck]=useState<{topic:"clip"}>();
  const changed=useRef(false);
  const [tour,teach]=useState(!!lesson);
  const [caption,locate]=useState(false);
  const editor=useRef<HTMLDivElement>(null);
  const [previewed,review]=useState(false);
  const [time,seek]=useState(0);
  useLayoutEffect(()=>{setRecording(busy==="record");return ()=>setRecording(false)},[busy,setRecording]);
  const playback = useRef<AbortController>();
  const checkingDuration=useRef(false);
  useCheckpoint(checkpoint,async()=>{
    if(busy||!duration)throw Error("请先等待加载完成并停止录制或预览。");
    const position=player.current?.currentTime||0;
    return {mode:"media",position,start,end,note,sample:!files.length,signature:files.length?await mediaSignature(files[0]):""};
  });
  const a=Number(start),b=Number(end);
  const valid=!!start&&!!end&&b<=duration&&validSelection(a,b);
  const canRecord=typeof MediaRecorder!=="undefined"&&!!player.current?.captureStream;
  const audio=files[0]&&/\.(mp3|wav|m4a|oga|ogg|flac|opus|aac)$/i.test(files[0].name);
  useEffect(()=>{
    const video=player.current!;
    const own=files.length>0;
    const url=own?URL.createObjectURL(files[0]):intro;
    checkingDuration.current=false;
    video.src=url;
    return ()=>{
      playback.current?.abort();
      video.pause();video.removeAttribute("src");video.load();
      if(own)URL.revokeObjectURL(url);
    };
  },[]);
  useEffect(()=>{
    if(suspended){playback.current?.abort();player.current?.pause();work("")}
  },[suspended]);
  function metadata(){
    const video=player.current!;
    if(duration)return;
    // MediaRecorder WebM files may have no duration in the header. A seek
    // beyond the last frame lets Chromium index a local blob without playing it.
    if(video.duration===Infinity&&files.length&&!checkingDuration.current&&video.readyState>=1){
      checkingDuration.current=true;
      video.currentTime=Number.MAX_SAFE_INTEGER;
      return;
    }
    if(!Number.isFinite(video.duration))return;
    if(checkingDuration.current){
      checkingDuration.current=false;
      video.currentTime=0;
    }
    const n=Math.floor(video.duration*1000)/1000;
    measure(n);to(restored?.end??String(Math.min(lesson?3:10,n)));
    if(restored)video.currentTime=Math.min(n,restored.position);
  }
  function adjust(index:number,value:string){
    if(value===(index?end:start))return;
    drafts.replaceClip(() => {
      changed.current=true;advance(n=>n+1);
      (index ? to : from)(value);
      keep(undefined);
      review(false);
      fail("");
    });
  }
  function play(record: boolean) {
    if (!valid || busy || !player.current) return;
    playback.current?.abort();
    const controller = playback.current = new AbortController();
    fail("");
    work(record ? "record" : "preview");
    if (record) keep(undefined);
    void playRange({
      video: player.current, start: a, end: b, record, signal: controller.signal,
      complete(blob) {
        if (blob) {
          drafts.recordClip(blob);
          keep(blob);
        }
        work("");advance(n=>n+1);finish(n=>n+1);
        review(true);
        if (files.length) report("success");
      },
      failed() {
        work("");
        fail(record ? "当前格式无法录出片段，可以预览或保存时间标记。" : "播放失败，请换用兼容的本机格式。");
        if (files.length) report("failed");
      }
    });
  }
  return <div ref={editor} className={editMode?"sd-two sd-wide sd-cut":"sd-cinema"} data-agent-lesson={tour}>
    <section className="sd-card">
      <div className="sd-line"><h2>{files[0]?.name||"示例 · 咚豆的世界"}</h2>
        <small>{duration?toClock(duration):"本机播放"}</small></div>
      <div className="sd-assist-preview">
      <video ref={player} className={audio?"sd-audio":""} controls={!busy} controlsList="nodownload noremoteplayback"
        disablePictureInPicture playsInline onTimeUpdate={e=>seek(e.currentTarget.currentTime)} preload={files.length?"metadata":"auto"} aria-label="本机播放器"
        onLoadedMetadata={metadata} onDurationChange={metadata} onError={()=>{
          if(!player.current?.hasAttribute("src"))return;
          fail("无法解码这份影音，请改用 WebM、MP4 或常见音频格式。");
          if(files.length)report("failed");
        }}/>
      {caption&&editMode&&valid&&time>=a&&time<b&&note.trim()&&
        <output data-assist-subtitle="" aria-live="off">{note}</output>}
      </div>
      {editMode&&duration>0&&<div className="sd-track" data-service-timeline="">
        <div className="sd-line"><strong>{toClock(time)}</strong><small>原片不会被更改</small></div>
        <div className="sd-ruler">
          {valid&&<i style={{left:a/duration*100+"%",width:(b-a)/duration*100+"%"}}/>}
          <input type="range" aria-label="预览位置" min={0} max={duration} step={.01} disabled={!!busy}
            value={Math.min(duration,time)} onChange={e=>{player.current!.pause();player.current!.currentTime=Number(e.currentTarget.value)}}/>
        </div>
        <div className="sd-line"><small>从 {toClock(a)}</small><small>到 {toClock(b)}</small></div>
      </div>}
      <div className="sd-line">
        <p className="sd-tip">{editMode?"拖到想要的画面，点「取当前」标出起点和终点。":"可以直接播放，也可以选一段留下来。"}</p>
        <button data-media-edit="" type="button" disabled={!!busy} className="sd-link" onClick={()=>{advance(n=>n+1);edit(!editMode)}}>{editMode?"只看画面":"剪一个片段"}</button>
      </div>
      {error&&<p role="alert">{error}</p>}
    </section>
    {editMode&&<section className="sd-card" data-service-result="">
      {tour?<div className="sd-learning" data-lesson-stage={clip?"done":previewed?"export":"select"}>
        <small>第一次剪片　{clip?3:previewed?2:1} / 3</small>
        <h2>{clip?"把第一段作品带走":previewed?canRecord?"把选段录成新文件":"保留一条时间标记":lesson?"先试着选三秒":"先选一小段预览"}</h2>
        <p>{clip?"点「下载片段」保存 WebM。想重新剪，改变任一标记即可。":previewed?
          canRecord?"点「录出片段」，等它播放到终点。":"当前设备可导出字幕标记，暂时无法录出片段。":
          valid?"先预览一遍，再试着改变终点，听听节奏的变化。":"设置一对有效起止时间。终点至少比起点晚 0.1 秒。"}</p>
      </div>:<h2>截取一个片段</h2>}
      {[start,end].map((value,i)=><div className="sd-line" key={i}>
        <label htmlFor={"sd-time"+i}>{i?"终点":"起点"}（秒）</label>
        <input id={"sd-time"+i} data-service-time={i} type="number" step="0.1" min={0} max={duration} value={value}
          disabled={!!busy||!duration} onChange={e=>adjust(i,e.target.value)} onBlur={()=>{
            if(changed.current&&!valid&&duration&&!busy&&!suspended)stuck({topic:"clip"});
            changed.current=false;
          }}/>
        <button className="sd-link" disabled={!!busy||!duration}
          onClick={()=>adjust(i,String(Math.min(duration,Number(player.current!.currentTime.toFixed(3)))))}>取当前</button>
      </div>)}
      <p className="sd-tip" role="status">{valid?"已选 "+Number((b-a).toFixed(3))+" 秒":duration?"请在原片时长内选取至少 0.1 秒。":"正在读取时长…"}</p>
      <div className="sd-actions">
        {busy?<button className="sd-primary" onClick={()=>{playback.current?.abort();work("")}}>{busy==="record"?"取消录制":"停止预览"}</button>:
          <button className="sd-primary" data-service-run="" disabled={!valid} onClick={()=>play(false)}>预览片段</button>}
        {clip?<Export report={report} onSaved={()=>{drafts.savedClip(clip)}} name="咚豆-片段.webm" data={clip}>下载片段</Export>:
          canRecord&&<button data-service-record="" disabled={!!busy||!valid||b-a>60} onClick={()=>play(true)}>录出片段</button>}
      </div>
      {canRecord&&!clip&&<p className="sd-tip">可按正常速度录制最多 60 秒，另存为 WebM。</p>}
      <label data-assist-target={caption||undefined}>{caption?"选段字幕 · 可导出 VTT":"片段批注"}
        <textarea rows={3} data-service-notes="" value={note} onChange={e=>{drafts.editNote(e.target.value);write(e.target.value)}} maxLength={1200}
          placeholder="在选定的时间范围显示这段文字"/>
      </label>
      <Export report={report} onSaved={()=>{drafts.savedNote(note)}} disabled={!valid} name="咚豆-片段批注.vtt" type="text/vtt;charset=utf-8"
        data={valid?clipNotes(a,b,note):""}>导出字幕标记</Export>
    </section>}
    <TaskAssistant kind="media" completed={completed} blocked={blocked} progress={progress} disabled={quiet||!!restored} suspended={suspended||!!busy}
      apply={offer=>{
        if(busy||!["first","subtitle","clip"].includes(offer.action))return;
        const previous={editMode,tour,caption};
        const subtitle=offer.action==="subtitle";
        edit(true);
        if(offer.action==="first")teach(true);
        if(subtitle)locate(true);
        requestAnimationFrame(()=>{
          const field=editor.current?.querySelector<HTMLElement>(subtitle?"[data-service-notes]":"[data-service-time]");
          field?.focus({preventScroll:true});field?.scrollIntoView({block:"nearest"});
        });
        return {
          message:subtitle?"填写字幕并预览选段。可导出 VTT 标记，字幕不会烧录进视频。":
            offer.action==="first"?"已打开分步引导。保留当前选段，先点「预览片段」。":"已定位起点与终点。调整时间后可以预览。",
          undo:()=>{edit(previous.editMode);teach(previous.tour);locate(previous.caption)}
        };
      }}/>
  </div>;
}
