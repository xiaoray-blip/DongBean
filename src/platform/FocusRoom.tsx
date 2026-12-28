import type {ResourcesSlot} from "./serviceDesk/contracts";
import { useEffect, useRef, useState } from "react";
import { subscribeEngineInterrupt } from "./engineGateway";
import { Mark } from "./Valley";
import "./focusRoom.css";

type Props = {
  initialMinutes?: number;
  resources?: ResourcesSlot;
  onClose: () => void;
  onOutcome: (event: "open" | "success" | "undo", round: string) => void;
};
type Phase = "ready" | "running" | "paused" | "finished";
const presets = [5, 15, 25, 45];
const ticks = Array.from({length: 60}, (_, i) =>
  <path key={i} d={i % 5 ? "M0 -125v4" : "M0 -125v9"} transform={"rotate(" + i * 6 + ")"}
    stroke={i % 5 ? "#acc8b8" : "#5c8779"} strokeWidth={i % 5 ? 1.5 : 2.5} strokeLinecap="round" />);

function Dial({ms, total, label}: {ms: number; total: number; label: string}) {
  const seconds = Math.ceil(ms / 1000);
  const display = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
  const progress = total ? 1 - ms / total : 0;
  return <div className="fr-dial">
    <svg viewBox="-150 -150 300 300" aria-hidden="true" className="fr-ring">
      <circle r="136" stroke="#dcece3" fill="none" strokeWidth="5" />
      <circle r="136" stroke="#21896a" fill="none" strokeWidth="5" pathLength="1"
        strokeDasharray="1" strokeDashoffset={1 - progress} transform="rotate(-90)" />
      {ticks}
      <circle cy="-136" r="6.5" fill="#de8447" stroke="#fffdf3" strokeWidth="2"
        transform={"rotate(" + 360 * progress + ")"} />
      <g transform={"translate(0 -39) scale(" + (.82 + .24 * progress) + ")"}>
        <path d="M0 0Q-1-15 8-21" fill="none" stroke="#226d54" strokeWidth="3" strokeLinecap="round" />
        <path d="M0-9Q-20-5-22-25Q-2-27 0-9" fill="#87b755" />
        <path d="M2-13Q1-33 25-34Q23-12 2-13" fill="#208563" />
      </g>
    </svg>
    <span data-focus-timer="" role="timer" aria-label={Math.floor(seconds / 60) + " 分 " + seconds % 60 + " 秒"}>
      {display}
    </span>
    <span className="fr-label" role="status">{label}</span>
  </div>;
}

export function FocusRoom({onClose, onOutcome, resources, initialMinutes = 25}: Props) {
  const [minutes, setMinutes] = useState(() => String(
    Number.isInteger(initialMinutes) && initialMinutes >= 1 && initialMinutes <= 120 ? initialMinutes : 25
  ));
  const valid = /^\d{1,3}$/.test(minutes) && +minutes >= 1 && +minutes <= 120;
  const total = valid ? Number(minutes) * 60000 : 0;
  const [phase, setPhase] = useState<Phase>("ready");
  const [remaining, setRemaining] = useState(0);
  const [notice, setNotice] = useState("");
  const deadline = useRef<number | null>(null);
  const completed = useRef(false);
  const round = useRef("");
  const report = useRef(onOutcome);
  useEffect(() => { report.current = onOutcome; }, [onOutcome]);

  function stop(message: string) {
    deadline.current = null;
    setPhase("ready");
    setNotice(message);
  }
  useEffect(() => subscribeEngineInterrupt(() => {
    if (!completed.current) stop("计时已停止");
  }), []);

  // Read a monotonic deadline instead of counting ticks. A sleeping tab can
  // miss ticks, and changing the system clock must not grant a completion.
  useEffect(() => {
    if (phase !== "running") return;
    let timer: number;
    function tick() {
      if (deadline.current === null) return;
      const left = Math.max(0, deadline.current - performance.now());
      setRemaining(left);
      if (left > 0) {
        timer = window.setTimeout(tick, Math.ceil(left % 1000 || 1000));
      } else {
        deadline.current = null;
        completed.current = true;
        setPhase("finished");
        report.current("success", round.current);
      }
    }
    tick();
    return () => window.clearTimeout(timer);
  }, [phase]);

  function pause() {
    if (deadline.current === null) return;
    const left = deadline.current - performance.now();
    if (left <= 0) return; // let the final tick settle once
    deadline.current = null;
    setRemaining(left);
    setPhase("paused");
  }
  function toggle() {
    if (phase === "running") pause();
    else if (valid) {
      const left = phase === "paused" ? remaining : total;
      if (phase !== "paused") {
        round.current = crypto.randomUUID();
        report.current("open", round.current);
      }
      completed.current = false;
      deadline.current = performance.now() + left;
      setRemaining(left);
      setPhase("running");
    }
  }
  function undo() {
    if (!completed.current) return;
    completed.current = false;
    stop("已撤回本轮完成记录");
    report.current("undo", round.current);
  }
  function select(value: string) {
    setNotice("");
    setMinutes(value);
  }
  const running = phase === "running";
  const active = running || phase === "paused";
  // Both the leaf and a spoken request reach the same pause boundary.
  useEffect(() => {
    if (!running) return;
    window.addEventListener("dongbean:rest", pause);
    return () => window.removeEventListener("dongbean:rest", pause);
  }, [running]);
  const label = phase === "ready" ? notice || "准备专注" : running ? "专注中" :
    phase === "paused" ? "已暂停" : minutes + " 分钟已完成";
  return <section className="db-focus-room" aria-label="专注室" data-focus-room="" data-phase={phase}>
    <header>
      <button type="button" data-focus-back="" onClick={() => { deadline.current = null; onClose(); }}>
        <Mark name="back" n={18}/>返回
      </button>
      <h1>专注室</h1>
      <button type="button" data-haven-rest="" title="休息一下" aria-label="休息一下"
        onClick={()=>window.dispatchEvent(new Event("dongbean:rest"))}><Mark name="leaf"/></button>
    </header>
    {resources?.(change=>{deadline.current=null;change()})}
    <form className="fr-center" onSubmit={e => { e.preventDefault(); toggle(); }}>
      <Dial ms={phase === "ready" ? total : remaining} total={total} label={label}/>
      <div className="fr-options">
        {phase === "ready" ? <>
          <div className="fr-minutes" role="group" aria-label="选择专注时长">
            {presets.map(n => <button key={n} type="button" data-focus-preset={n} aria-label={n+" 分钟"}
              aria-pressed={n === +minutes} onClick={() => select(String(n))}>{n}</button>)}
            <label>
              <input data-focus-minutes="" type="number" inputMode="numeric" min={1} max={120} step={1} autoFocus
                required aria-label="自定义分钟数" aria-invalid={!valid} value={minutes}
                onChange={e => select(e.currentTarget.value)}/>分钟
            </label>
          </div>
          {!valid && <span className="fr-error" role="alert">请输入 1 到 120 之间的整数。</span>}
        </> : <span>{active ? "返回会结束本轮计时" : "起身走走，让眼睛休息一下。"}</span>}
      </div>
      <div className="fr-actions">
        {active && <button type="button" data-focus-reset="" onClick={() => stop("已重置本轮")}>
          <Mark name="refresh" n={16}/>重置
        </button>}
        <button className="fr-main" type="submit" disabled={!valid}
          data-focus-start={active ? undefined : ""} data-focus-pause={running ? "" : undefined}
          data-focus-resume={phase === "paused" ? "" : undefined}>
          <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d={running ? "M4 3h4v14H4zm8 0h4v14h-4z" : "M5 2 18 10 5 18Z"} />
          </svg>
          {running ? "暂停" : phase === "paused" ? "继续" : phase === "finished" ? "再来一轮" : "开始专注"}
        </button>
        {active && <button type="button" data-focus-cancel="" onClick={() => stop("本轮已取消")}>取消</button>}
      </div>
      {phase === "finished" && <div className="fr-finish">
        <button type="button" onClick={() => { completed.current = false; stop(""); }}>调整时长</button>
        <button type="button" data-focus-undo="" onClick={undo}>撤回本轮</button>
      </div>}
    </form>
  </section>;
}
