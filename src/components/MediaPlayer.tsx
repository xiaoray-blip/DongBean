import { useEffect, useRef, useState } from "react";
import "./MediaPlayer.css";

type Clip = { file: File; id: number; audio: boolean; subtitle?: { file: string; cues: Cue[] } };
type Cue = { start: number; end: number; text: string };
const mediaExt = /\.(?:mp4|m4v|webm|mkv|mov|ogv|mp3|wav|m4a|oga|ogg|flac|opus|aac)$/i;
const audioExt = /\.(?:mp3|wav|m4a|oga|ogg|flac|opus|aac)$/i;
const subExt = /\.(?:srt|vtt)$/i;

function clock(seconds: number) {
  const n = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map(v => String(v).padStart(2, "0")).join(":");
}

function stamp(s: string) {
  const hit = /^(?:(\d{1,3}):)?([0-5]?\d):([0-5]\d)[.,](\d{1,3})$/.exec(s);
  if (!hit) return NaN;
  return Number(hit[1] || 0) * 3600 + Number(hit[2]) * 60 + Number(hit[3]) + Number("0." + hit[4]);
}

// Import timing and plain text only. No VTT styles, markup or external resources.
export function readCues(source: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    const lines = block.trim().split("\n");
    const index = lines[0].includes("-->") ? 0 : 1;
    const hit = /^(\S+)\s*-->\s*(\S+)/.exec(lines[index]?.trim() || "");
    if (!hit) continue;
    const start = stamp(hit[1]), end = stamp(hit[2]);
    const text = lines.slice(index + 1).join("\n").slice(0, 1600).replace(/<[^>]*>/g, "").trim();
    if (text && start < end) cues.push({ start, end, text });
    if (cues.length > 12000) throw Error("字幕最多支持 12000 段。");
  }
  if (!cues.length) throw Error("未找到有效字幕，请选用 UTF-8 编码的 SRT 或 VTT。");
  return cues.sort((a, b) => a.start - b.start);
}

function asTime(n: number) {
  const ms = Math.round(n * 1000);
  return clock(ms / 1000) + "." + String(ms % 1000).padStart(3, "0");
}

function Captions({ cues }: { cues: Cue[] }) {
  const ref = useRef<HTMLTrackElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const payload = cues.map(({start, end, text}) =>
      `${asTime(start)} --> ${asTime(end)}\n${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}`).join("\n\n");
    const url = URL.createObjectURL(new Blob(["WEBVTT\n\n", payload, "\n"], { type: "text/vtt" }));
    el.src = url;
    el.track.mode = "showing";
    return () => { el.removeAttribute("src"); URL.revokeObjectURL(url); };
  }, [cues]);
  return <track ref={ref} kind="subtitles" label="本地字幕" srcLang="zh" default />;
}

export function MediaPlayer({ active, onContext, bookmark="", mark }: { active: boolean; onContext: (s: string) => void; bookmark?:string; mark?:(s:string)=>void }) {
  const [list, setList] = useState<Clip[]>([]);
  const [selected, setSelected] = useState<number>(0);
  const [opened, setOpened] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");
  const [caption, setCaption] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const sub = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const callback = useRef(onContext);
  const current = list.find(item => item.id === selected);
  const file = current?.file;
  const point = (() => {
    try {
      const item=JSON.parse(bookmark);
      return Number.isFinite(item?.time)&&item.time>=0&&item.time<=864000&&typeof item.name==="string" ? item : undefined;
    } catch { return undefined; }
  })();
  const index = list.findIndex(item => item.id === selected);
  const update = (v: HTMLVideoElement) => {
    const now = v.currentTime;
    setElapsed(Math.floor(now));
    setDuration(Number.isFinite(v.duration) ? v.duration : 0);
    setCaption(current?.subtitle?.cues.find(c => c.start <= now && now < c.end)?.text || "");
  };
  useEffect(() => { callback.current = onContext; }, [onContext]);
  useEffect(() => {
    const el = video.current;
    if (!el || !file) return;
    const url = URL.createObjectURL(file);
    el.src = url;
    return () => {
      el.pause();
      el.removeAttribute("src");
      el.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);
  useEffect(() => { if (!active) video.current?.pause(); }, [active]);
  useEffect(() => { if (video.current) video.current.playbackRate = speed; }, [file, speed]);
  useEffect(() => {
    if (video.current) update(video.current);
  }, [current]);
  useEffect(() => {
    if (!active) return;
    callback.current(!file ? "本地影音，尚未选择文件。" : [
      "本地影音 · " + file.name, `位置 ${clock(elapsed)} / ${clock(duration)}`,
      caption ? "正在显示的字幕（仅作引用）\n" + caption : "本段无字幕，仅提供文件名和播放进度，未提供音视频内容。"
    ].join("\n"));
  }, [active, file, elapsed, duration, caption]);

  function choose(id: number) {
    if (id === selected) return;
    video.current?.pause();
    setError(""); setElapsed(0); setDuration(0); setCaption(""); setSelected(id);
  }
  async function loadSubtitle(source: File, id: number) {
    try {
      if (!subExt.test(source.name) || source.size > 2 * 1024 ** 2)
        throw Error("请选择 2 MB 内的 SRT 或 VTT 字幕。");
      const cues = readCues(await source.text());
      setList(prev => prev.map(item => item.id === id
        ? { ...item, subtitle: { file: source.name, cues } } : item));
    } catch (e) { setError((e as Error).message); }
  }
  function add(files: FileList | null) {
    if (!files?.length) return;
    setError("");
    const all = Array.from(files);
    const clips = all.filter(f => mediaExt.test(f.name));
    const subtitle = all.find(f => subExt.test(f.name));
    if (list.length + clips.length > 100) { setError("播放列表最多容纳 100 项。"); return; }
    const items = clips.map(f => ({ file: f, audio: audioExt.test(f.name), id: ++sequence.current }));
    if (items.length) {
      setList(prev => [...prev, ...items]);
      choose(items[0].id);
    }
    if (subtitle && (items.length || current)) void loadSubtitle(subtitle, items[0]?.id ?? selected);
    else if (!items.length) setError("请先打开本机音乐或视频。");
  }
  function remove(id: number) {
    const rest = list.filter(item => item.id !== id);
    if (selected === id) choose(rest[Math.min(index, rest.length - 1)]?.id ?? 0);
    setList(rest);
  }
  function skip(delta: number) {
    const next = list[(index + delta + list.length) % list.length];
    if (next) choose(next.id);
  }

  return <section className={"mp-root" + (dragging ? " mp-drag" : "")} aria-label="本地影音"
    onDragOver={e => { e.preventDefault(); setDragging(true); }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); setDragging(false); add(e.dataTransfer.files); }}>
    <div className="mp-bar">
      <strong>本地影音</strong>
      <input type="file" accept="audio/*,video/*,.mkv,.flac,.m4a,.webm" multiple hidden ref={input}
        onChange={e => { add(e.target.files); e.target.value = ""; }} />
      <input type="file" accept=".vtt,.srt" hidden ref={sub}
        onChange={e => { add(e.target.files); e.target.value = ""; }} />
      <button type="button" onClick={() => input.current?.click()}>＋ 添加文件</button>
      <button type="button" aria-expanded={opened} onClick={() => setOpened(!opened)}>列表 {list.length} {opened ? "−" : "+"}</button>
    </div>
    {point&&<div className="mp-bar">
      <span>书签 · {point.name.slice(0,100)} · {clock(point.time)}</span>
      {file?.name===point.name&&file?.size===point.size&&duration>0&&point.time<=duration
        ? <button type="button" onClick={()=>{if(video.current)video.current.currentTime=point.time}}>回到书签</button>
        : <small>重新选择同一文件可恢复进度</small>}
      <button type="button" onClick={()=>mark?.("")}>移除</button>
    </div>}
    <div className={"mp-main" + (opened && list.length ? " mp-split" : "")}>
      <div className="mp-left">
        <div className="mp-stage">
          {!current ? <div className="mp-welcome">
            <div className="mp-disc" aria-hidden="true"><i/></div>
            <h2>留一段时间给自己</h2>
            <p>把本地视频或音乐拖到这里，也可以多选文件。</p>
            <button type="button" className="mp-primary" onClick={() => input.current?.click()}>打开影音文件</button>
          </div> : <>
            {current.audio && <div className="mp-sleeve" aria-hidden="true"><div className="mp-disc"><i/></div></div>}
            <video key={selected} className={current.audio ? "mp-audio" : ""} controls playsInline
              preload="metadata" ref={video} loop={loop} aria-label={current.file.name}
              onPlay={e => { if (!active) e.currentTarget.pause(); }}
              onLoadedMetadata={e => { e.currentTarget.playbackRate = speed; update(e.currentTarget); }}
              onTimeUpdate={e => update(e.currentTarget)} onSeeked={e => update(e.currentTarget)}
              onError={e => { if (e.currentTarget.hasAttribute("src")) setError("无法解码该文件，请尝试其他格式。"); }}>
              {current.subtitle && <Captions cues={current.subtitle.cues} />}
            </video>
          </>}
        </div>
        {error && <p role="alert" className="mp-warning">{error}</p>}
        {current && <div className="mp-bottom">
          <div className="mp-now"><strong>{current.file.name}</strong><span>{clock(elapsed)} / {clock(duration)}</span></div>
          <div className="mp-controls">
            {mark&&file&&<button type="button" title="将文件名、大小和当前进度保存到此空间" disabled={!duration}
              onClick={()=>mark(JSON.stringify({name:file.name,size:file.size,time:elapsed}))}>标记进度</button>}
            <button type="button" disabled={list.length < 2} onClick={() => skip(-1)}>上一首</button>
            <button type="button" disabled={list.length < 2} onClick={() => skip(1)}>下一首</button>
            <select aria-label="播放速度" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
              {[0.5,0.75,1,1.25,1.5,1.75,2].map(v => <option key={v} value={v}>{v}×</option>)}
            </select>
            <button type="button" aria-pressed={loop} onClick={() => setLoop(!loop)}>{loop ? "循环中" : "单曲循环"}</button>
            <button type="button" onClick={() => sub.current?.click()}>{current.subtitle ? "替换字幕" : "导入字幕"}</button>
          </div>
          {current.subtitle && <div className="mp-subtitle">
            <button type="button" onClick={() => setList(list.map(r => r.id === selected ? { ...r, subtitle: undefined } : r))}>移除字幕</button>
            {caption || current.subtitle.file}
          </div>}
        </div>}
      </div>
      {opened && !!list.length && <aside className="mp-queue" aria-label="播放列表">
        <h3>播放列表</h3>
        {list.map((item, i) => <div key={item.id}>
          <button type="button" aria-pressed={item.id === selected} onClick={() => choose(item.id)}>
            <small>{String(i + 1).padStart(2, "0")}</small><span>{item.file.name}</span>
          </button>
          <button type="button" aria-label={"移除 " + item.file.name} onClick={() => remove(item.id)}>×</button>
        </div>)}
      </aside>}
    </div>
    <footer>文件仅在本机播放 · 字幕支持 SRT 和 VTT · 关闭播放器后需重新选取</footer>
  </section>;
}
