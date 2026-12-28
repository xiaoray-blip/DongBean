import { useCallback, useEffect, useRef, useState } from "react";
import { canvasModes22 } from "../lib/canvas22";
import { FeedbackActions } from "../components/FeedbackActions";
import { useBus36 } from "../space/bus36";
import "./needStudio.css";
import "./polishStudio.css";
import { Mark, Sprout } from "./Valley";
import {Companion3D} from "./Companion3D";
import {GuideVoice} from "./GuideVoice";
import {Backdrop} from "./Backdrop";
import {NextStep} from "./NextStep";
import {inferService} from "../lib/serviceIntent";
import {planRequest,scheduleRequest,type Request} from "./WorldRequest";
import type {Identity} from "../lib/identity";
import "./welcome.css";
import {Answers,Opening,Collectibles,SoundToggle,useGameSound} from "./GameGuide";

type Mode = "needs" | "cycle";
type Item = { id: string; name: string };
type Args = Record<string, unknown>;
type Interview = {
  sessionId: string; turn: number; ready: boolean; canUndo: boolean; note?:string;expiresAt?:number;
  question: { text: string; choices: string[] };
  draft: { flows: { title: string; at: string; day: number; mode: string; steps: { label: string }[] }[]; reasons: string[] };
  links: { resources: string[]; capabilities: string[] }[];
};
type Suggestion = { id: string; title: string; kind: string; reason?: string; ids?: string[] };
type Aim = "rest" | "learn" | "compare" | "layout";
type Scope = { board: string; aim: Aim; skill?: string };
type Retained = Scope & {
  baseline: string; next?: string; accepted: string[]; resumeAvailable?: boolean;
  repeat?: { days: number[]; at: string; minutes: number };
};
type Run = {
  trial: string; board: string; method: string; verified: boolean; until: number;
  evidence: {
    prompt?: string; hint?: string; quietUntil?: number; deferBackground?: boolean;
    mode?: string; source?: string; cells?: number; preserved?: boolean;
    rows?: { left: { raw: string }[]; right: { raw: string }[]; status: string;
      normalized?: { delta: string; unit: string } }[];
  };
};
type Context = {
  enabled: boolean; suggestions: Suggestion[]; trials: Suggestion[];
  current?: { board: string }; journey?: { board?: string };
  opportunities: { board: string; aim: Aim }[];
};
type CycleState = {
  active?: Scope & { verified: boolean; until: number; method: string };
  retained: Retained[]; quiet: boolean; quietUntil?: number;
};
const aims = { rest: "安静休息", learn: "独立练习", compare: "核对资料", layout: "调整布局" };
const skills = { ratio: "比例", average: "平均数", percent: "百分数" };
const methods: Record<string, string> = {
  ...canvasModes22, ...skills, quiet: "暂停打扰", bookmark: "留个书签", choose: "自行决定何时继续",
  hint: "提示练习", solo: "独立作答", transfer: "换个情境", read: "逐行对照", align: "按项目对齐", units: "统一单位"
};
const rowLabels: Record<string, string> = {
  read: "对照", matched: "已对齐", missing: "缺项", duplicate: "重名", review: "待核对", equal: "相等", different: "不同"
};
const days = ["日", "一", "二", "三", "四", "五", "六"];
const time = (value: number) => new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
const sessionArgs = (s: Interview) => ({ sessionId: s.sessionId, turn: s.turn });
const scopeArgs = (s: Scope) => ({ board: s.board, aim: s.aim, ...(s.skill ? { skill: s.skill } : {}) });
const labelOf = (items: Item[], id: string) => items.find(i => i.id === id)?.name ?? "未命名";

function PairPicker({ items, run, title }: { items: Item[]; run: (ids: string[]) => void; title: string }) {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const a = items.some(i => i.id === left) ? left : items[0]?.id;
  const b = items.some(i => i.id === right && right !== a) ? right : items.find(i => i.id !== a)?.id;
  return <>
    <div className="ns-fields">
      <label>第一份资料<select value={a || ""} onChange={e => setLeft(e.target.value)}>
        {items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
      </select></label>
      <label>第二份资料<select value={b || ""} onChange={e => setRight(e.target.value)}>
        {items.filter(i => i.id !== a).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
      </select></label>
    </div>
    <button type="button" className="ns-action" disabled={!a || !b} onClick={() => a && b && run([a, b])}>{title}</button>
  </>;
}

type Welcome={initialGoal?:string;suspended?:boolean;onService?:(request:Request)=>void;identity:Identity;alias:string;enter:(board:string)=>void;go:(target:"journey"|"cycle"|"needs"|"flows")=>void};
export function NeedStudio({ mode, onClose,welcome }: { mode: Mode; onClose: () => void;welcome?:Welcome }) {
  const guided=!!welcome;
  const [offer,suggest]=useState<ReturnType<typeof inferService>>(null);
  const [phase,setPhase]=useState<"meet"|"film"|"play">(welcome?.onService?"play":"meet");
  const [schedule,showSchedule]=useState(false);
  const [writing,write]=useState(!!welcome?.initialGoal);
  const [taskGoal,rememberGoal]=useState<string>();
  const [ending,confirmExit]=useState(false);
  const sound=useGameSound(welcome?.suspended);
  const [applied,setApplied]=useState("");
  const [review,setReview]=useState<string>();
  const [resuming,setResuming]=useState(false);
  const response=useRef<HTMLTextAreaElement>(null);
  const flowTop=useRef<HTMLDivElement>(null);
  const [view, setView] = useState(mode);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [ctx, context] = useState<Context>();
  const [cycles, cycleState] = useState<CycleState>();
  const [session, interview] = useState<Interview>();
  const [text, setText] = useState(welcome?.initialGoal||"");
  const [board, selectBoard] = useState("");
  const [aim, selectAim] = useState<Aim>("rest");
  const [skill, setSkill] = useState("ratio");
  const [layout, setLayout] = useState("cards");
  const [minutes, setMinutes] = useState(30);
  const [bookmark, setBookmark] = useState("");
  const [offset, setOffset] = useState(0);
  const [advance, setAdvance] = useState(false);
  const [trial, setTrial] = useState<Run>();
  const [answer, setAnswer] = useState("");
  const [check, setCheck] = useState<{ correct: boolean; explanation: string }>();
  const [repeat, setRepeat] = useState(false);
  const [week, setWeek] = useState<number[]>([]);
  const [startTime, setStartTime] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [doc, setDoc] = useState({ name: "", text: "" });
  const [reason, setReason] = useState("other");
  const lock = useRef(false);
  const interrupted = useCallback((message: string) => {
    setReview(undefined);
    interview(undefined); setTrial(undefined); setNotice(message); setError("");
  }, []);
  const { send, status, busy, stop, approval } = useBus36(interrupted);
  const boards: Item[] = status?.boards || [];
  const resources: Item[] = status?.resources || [];
  const work = boards.some(b => b.id === board) ? board : boards[0]?.id;
  const prior = cycles?.retained.find(r => r.board === work && r.aim === aim &&
    (aim !== "learn" || r.skill === skill));
  const reuse = prior && !advance;
  const withMark = aim === "rest" && prior && (advance || prior.baseline !== "quiet");
  const current = cycles?.active;
  const blocked = busy || loading;

  const refresh = useCallback(async () => {
    const needs: Context = await send("needContext");
    const cycle: CycleState = await send("cycleStatus");
    context(needs); cycleState(cycle);
    selectBoard(old => old || cycle.active?.board || needs.journey?.board || needs.current?.board || "");
    if (!cycle.active) setTrial(undefined);
  }, [send]);
  const perform = useCallback(async (task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setLoading(true); setNotice(""); setError("");
    try { await task(); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "操作未完成，请重试。"); }
    finally { lock.current = false; setLoading(false); }
  }, [refresh]);
  const start = (args: Args = {}) => perform(async () => {
    setReview(undefined);
    suggest(null);
    const data = await send("needStart", args);
    interview(data); setText(""); setView("needs");setApplied("");setResuming(false);setPhase("play");write(false);
  });
  useEffect(() => {
    // StrictMode can mount twice. Never create two live interviews for one entry.
    let live = true;
    queueMicrotask(() => {
      if (live && window.dongBeanEngine) void perform(async () => {
        if (guided&&welcome?.initialGoal===undefined) {
          const s=await send("status");
          if(!live)return;
          const active=s.day?.moments?.find((m:Item)=>m.id===s.slot?.id)??s.day?.moments?.[0];
          if(active&&s.boards?.some((b:Item)=>b.id===active.id)){
            setApplied(active.id);setResuming(true);setPhase("play");return;
          }
        }
        if (mode === "needs") interview(await send("needStart"));
      });
    });
    return () => { live = false; };
  }, [mode, perform, send,guided,welcome?.initialGoal]);
  useEffect(()=>{
    if(!guided||blocked)return;
    if(session&&writing)response.current?.focus({preventScroll:true});
    flowTop.current?.scrollTo({top:0});
  },[guided,session,blocked,writing]);
  useEffect(() => {
    const until = current?.until || cycles?.quietUntil;
    if (!until) return;
    const id = window.setTimeout(() => void perform(async () => {}), Math.max(50, until - Date.now() + 100));
    return () => window.clearTimeout(id);
  }, [current?.until, cycles?.quietUntil, perform]);

  async function close() {
    if (blocked) return;
    setLoading(true);
    try {
      if (session) await send("needEnd", sessionArgs(session));
      if (trial && current) await send("cycleDecide", { trial: trial.trial, decision: "once" });
    } catch { /* Expired interviews and interrupted trials have already ended. */ }
    finally { onClose(); }
  }
  const act = (op: string, args: Args, notice: string) => perform(async () => {
    await send(op, args); setNotice(notice);
  });
  const turn = (op: string, args: Args = {}) => perform(async () => {
    if (!session) return;
    const result = await send(op, { ...sessionArgs(session), ...args });
    if(op==="needAnswer"&&result.turn===session.turn){
      suggest(null);setError(result.note||"这次没有修改草稿，请换一种说法。");return;
    }
    if(guided){
      // A direct task stays optional. Opening a desk never applies the plan.
      showSchedule(false);
      if(op==="needAnswer"&&typeof args.text==="string"){
        const draft:Interview=result;
        rememberGoal(args.text);
        suggest(scheduleRequest(args.text)==="now"?inferService(args.text,draft.draft.flows.flatMap(f=>f.steps.map(s=>s.label))):null);
      }else suggest(null);
      write(false);setText("");confirmExit(false);
      sound.play(op==="needApply"||result.ready?"finish":"pick");
    }
    if (op === "needApply" || op === "needEnd") {
      interview(undefined); setText("");
      if (result.board) selectBoard(result.board);
      if (!guided&&op==="needApply"&&result.applied) setReview(crypto.randomUUID());
      if (guided&&op==="needApply")setApplied(result.board||result.boards?.[0]||"");
      setNotice(op === "needApply" ? "已应用到你的工作区。可以在这里继续试用场景。" : "对话已结束，未应用草稿。");
    } else if (op === "needStudy") {
      setNotice(result.resource ? "已将对照笔记加入资料库。" : "对照完成。");
    } else {
      interview(result);
      if (op === "needAnswer") setText("");
    }
  });
  function chooseBoard(id: string) {
    selectBoard(id); setAdvance(false); setExcerpt(""); setBookmark(""); setOffset(0);
  }
  function openCycle(id?: string, next?: Aim) {
    if (id) chooseBoard(id);
    if (next) selectAim(next);
    setView("cycle"); setError(""); setNotice("");
  }
  const preview = (ids?: string[]) => perform(async () => {
    const options: Args = { board: work, aim, advance: !!prior && advance };
    if (aim === "learn") options.skill = skill;
    if (aim === "layout" && !reuse) options.mode = layout;
    if (aim === "compare") options.ids = ids;
    if (aim === "rest") {
      options.minutes = minutes;
      if (withMark && bookmark) Object.assign(options, { resource: bookmark, offset });
    }
    const result = await send("cyclePreview", options);
    setCheck(undefined); setAnswer(""); setExcerpt(""); setTrial(result);
    setRepeat(false); setWeek([]);
  });
  const decide = (decision: "once" | "reject" | "keep") => perform(async () => {
    if (!trial) return;
    await send("cycleDecide", { trial: trial.trial, decision,
      ...(decision === "keep" ? { helped: true, ...(repeat && current?.aim === "rest" ?
        { repeat: { at: startTime, days: week, minutes } } : {}) } : {}) });
    setNotice(decision === "keep" ? "已保留在这个工作区。" : decision === "once" ? "仅本次使用，未增加习惯。" : "已结束试用，原来的方法仍可用。");
    setTrial(undefined); setAdvance(false);
  });

  const addMaterial = <details className="ns-material">
    <summary>添加文本或表格</summary>
    <label>资料名称<input value={doc.name} maxLength={48} onChange={e => setDoc({ ...doc, name: e.target.value })} /></label>
    <label>正文<textarea rows={4} value={doc.text} maxLength={24000}
      placeholder={"项目,值,单位\n时长,15,分钟"} onChange={e => setDoc({ ...doc, text: e.target.value })} /></label>
    <button disabled={!doc.name.trim() || !doc.text.trim()} onClick={() => void perform(async () => {
      await send("resource", doc); setDoc({ name: "", text: "" }); setNotice("已加入资料库。");
    })}>核对并添加</button>
  </details>;

  const guide = <section className="ns-card">
    <h2>{session?.question.text || "想从哪里开始？"}</h2>
    {session ? <>
      <form onSubmit={e => { e.preventDefault(); if (text.trim()) void turn("needAnswer", { text: text.trim() }); }}>
        <textarea rows={3} aria-label="告诉咚豆你的安排" placeholder="比如，打开一份资料，再新建笔记整理想法"
          value={text} maxLength={650} onChange={e => setText(e.target.value)} />
        <div className="ns-row">
          <button type="submit" className="ns-action" disabled={!text.trim()}>继续</button>
          {session.canUndo && <button type="button" onClick={() => void turn("needBack")}>撤回上一句</button>}
          <button type="button" onClick={() => void turn("needEnd")}>结束对话</button>
        </div>
      </form>
      {!!session.question.choices.length&&<details key={session.turn} className="st-more"><summary>从常用回答中选择</summary>
        <div className="ns-row">{session.question.choices.map((choice, i) =>
          <button key={i} onClick={() => void turn("needAnswer", { text: choice })}>{choice}</button>)}</div>
      </details>}
      {session.draft.flows.length > 0 && <div className="ns-section">
        <h3>安排草稿</h3>
        {session.draft.flows.map((flow, index) => {
          const link = session.links[index];
          const docs = resources.filter(r => link?.resources.includes(r.id));
          return <article className="ns-item" key={index}>
            <small>{["每天", "工作日", "周末"][flow.day] || "自定时段"} · {flow.at || "时间自定"} · {methods[flow.mode]}</small>
            <h3>{flow.title}</h3><p>{flow.steps.map(s => s.label).join(" → ")}</p>
            <button onClick={() => void turn("needHint", { index })}>请所选模型建议一步</button>
            {link?.capabilities.includes("study") && docs.length >= 2 &&
              <PairPicker items={docs} title="用所选模型对照这两份资料" run={ids => void turn("needStudy", { index, ids })} />}
          </article>;
        })}
        {session.draft.reasons.map((r, i) => <p key={i}>{r}</p>)}
        <button className="ns-action" onClick={() => void turn(session.ready ? "needApply" : "needDraft")}>
          {session.ready ? "核对并应用安排" : "预览完整安排"}
        </button>
      </div>}
      <p>草稿仅本轮有效，确认后才应用。</p>
    </> : <button className="ns-action" onClick={() => void start()}>开始新安排</button>}
    {review&&!session&&<FeedbackActions key={review} engine="needs" itemId={review}/>}
    {addMaterial}
  </section>;

  const proposals = <section className="ns-card">
    <h2>我的安排</h2>
    {status?.day?.moments?.length ? status.day.moments.map((slot: {id: string; title: string; at: string}, i: number) =>
      <article key={i} className="ns-item">
        <h3>{slot.at || "时间自定"}　{slot.title}</h3>
        <div className="ns-row">
          <button disabled={!!session?.draft.flows.length} onClick={() => void start({ board: slot.id })}>调整安排</button>
          <button onClick={() => openCycle(slot.id)}>试用场景</button>
        </div>
      </article>) : null}
    {ctx?.suggestions.map(s => <article key={s.id} className="ns-item">
      <h3>{s.title}</h3><p>{s.reason}</p>
      {s.ids && <p>{s.ids.map(id => labelOf(resources, id)).join(" · ")}</p>}
      <div className="ns-row">
        {["plan", "design"].includes(s.kind) && <button disabled={!!session?.draft.flows.length}
          onClick={() => void start({ suggestionId: s.id })}>先调整</button>}
        <button disabled={!!session?.draft.flows.length} onClick={() => void perform(async () => {
          await send("needTry", { id: s.id, ...(s.ids ? { ids: s.ids } : {}) });
          interview(undefined); setNotice("已完成核对，可以体验后再反馈。");
        })}>{s.kind === "study" ? "用所选模型对照" : "核对试用"}</button>
        <button onClick={() => void act("needFeedback", { id: s.id, outcome: "later" }, "已暂缓。")}>稍后</button>
        <button onClick={() => void act("needFeedback", { id: s.id, outcome: "dismiss" }, "已收起这条建议。")}>不需要</button>
      </div>
    </article>)}
    {ctx?.trials.map(s => <article key={s.id} className="ns-item">
      <h3>{s.title}</h3><p>试用后觉得顺手吗？</p>
      <div className="ns-row">
        <button onClick={() => void act("needFeedback", { id: s.id, outcome: "helped" }, "已记录你的反馈。")}>有帮助</button>
        <select aria-label="不方便的原因" value={reason} onChange={e => setReason(e.target.value)}>
          {Object.entries({ other: "其他原因", layout: "布局不合适", readability: "看不清楚", interrupt: "被打扰", missing: "缺一步" })
            .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <button onClick={() => void act("needFeedback", { id: s.id, outcome: "failed", reason }, "已记录不便之处。")}>没改善</button>
      </div>
    </article>)}
    {!!ctx?.opportunities.length&&<details className="st-more"><summary>可试用的场景 · {ctx.opportunities.length}</summary>
      <div className="ns-row">{ctx.opportunities.map((o, i) => <button key={i} onClick={() => openCycle(o.board, o.aim)}>
        {labelOf(boards, o.board)} · {aims[o.aim]}</button>)}</div>
    </details>}
  </section>;

  const e = trial?.evidence;
  const stage = <section className="ns-card">
    {current ? <>
      <small>试用至 {time(current.until)} · {labelOf(boards, current.board)}</small>
      <h2>{aims[current.aim]} · {methods[current.method]}</h2>
      {!trial ? <p>请回到发起试用的页面反馈，或结束后重新开始。</p> : <>
        {e?.prompt && <form onSubmit={event => {
          event.preventDefault();
          if (!check && answer.trim()) void perform(async () => {
            setCheck(await send("cycleAnswer", { trial: trial.trial, answer: answer.trim() }));
          });
        }}>
          <h3>{e.prompt}</h3>
          {e.hint && <p>{e.hint}</p>}
          <div className="ns-row">
            <input aria-label="练习答案" maxLength={14} inputMode="decimal" placeholder="填入你的答案"
              disabled={!!check} value={answer} onChange={event => setAnswer(event.target.value)} />
            <button type="submit" disabled={!!check || !answer.trim()}>核对答案</button>
          </div>
          {check && <p><strong>{check.correct ? "答对了" : "这一步还需要再练习"}</strong> · {check.explanation}</p>}
        </form>}
        {e?.rows && <div className="ns-table"><table>
          <thead><tr><th>第一份</th><th>第二份</th><th>核对结果</th></tr></thead>
          <tbody>{e.rows.map((row, i) => <tr key={i}>
            <td>{row.left.map(r => r.raw).join(" / ") || "—"}</td>
            <td>{row.right.map(r => r.raw).join(" / ") || "—"}</td>
            <td>{rowLabels[row.status]}{row.normalized && ` · 差值 ${row.normalized.delta} ${row.normalized.unit}`}</td>
          </tr>)}</tbody>
        </table></div>}
        {e?.mode && <p>此工作区从{methods[e.source || ""]}切换到{methods[e.mode]}，共 {e.cells} 个组件。{e.preserved && "原有内容已保留。"}</p>}
        {e?.quietUntil && <p>安静到 {time(e.quietUntil)}。{e.deferBackground && "已暂缓后台活动。"}你仍可主动使用咚豆。</p>}
        {current.aim === "rest" && ctx?.enabled && <>
          <label className="ns-check"><input type="checkbox" checked={repeat} onChange={event => setRepeat(event.target.checked)} />
            认可后，在这个工作区按周重复</label>
          {repeat && <div className="ns-section">
            <div className="ns-row">{[1, 2, 3, 4, 5, 6, 0].map(day => <button key={day}
              aria-pressed={week.includes(day)} onClick={() => setWeek(list => list.includes(day)
                ? list.filter(x => x !== day) : [...list, day])}>周{days[day]}</button>)}</div>
            <label>本地开始时间 · 每次 {minutes} 分钟
              <input type="time" value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
          </div>}
          {prior?.repeat && !repeat && <p>若保留新方法且不设重复，之前的重复安排将被取消。</p>}
        </>}
        <h3>{current.verified ? "这次体验更合适吗？" : "完成验证后才可以保留新方法"}</h3>
        <div className="ns-row">
          <button onClick={() => void decide("once")}>仅本次</button>
          <button onClick={() => void decide("reject")}>不合适，退回</button>
          {ctx?.enabled && (!reuse || current.aim === "rest") &&
            <button className="ns-action" disabled={!current.verified || (!!reuse && !repeat) ||
              (repeat && (!week.length || !startTime))} onClick={() => void decide("keep")}>有帮助，核对保留</button>}
        </div>
        <p>离开时未确认的体验仅本次有效。</p>
      </>}
    </> : !boards.length ? <>
      <h2>先创建工作区</h2>
      <p>说一件常做的事，确认安排后就能试用。每次只调整所选工作区。</p>
      <button className="ns-action" onClick={() => session ? setView("needs") : void start()}>先建一个工作区</button>
    </> : <>
      <label>工作区<select value={work || ""} onChange={event => chooseBoard(event.target.value)}>
        {boards.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select></label>
      <div className="ns-row st-aims">{(Object.keys(aims) as Aim[]).map(k =>
        <button key={k} aria-pressed={aim === k} onClick={() => {
          selectAim(k); setAdvance(false); setExcerpt("");
        }}>{aims[k]}</button>)}</div>
      {aim === "learn" && <label>练习内容<select value={skill}
        onChange={event => { setSkill(event.target.value); setAdvance(false); }}>
        {Object.entries(skills).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>}
      {prior && <div className="ns-row">
        <button aria-pressed={!advance} onClick={() => setAdvance(false)}>沿用{methods[prior.baseline]}</button>
        {(prior.next || aim === "layout") && <button aria-pressed={advance} onClick={() => setAdvance(true)}>
          {prior.next ? "试试" + methods[prior.next] : "换一种布局"}</button>}
      </div>}
      {aim === "layout" && !reuse && <label>想尝试的排列
        <select value={layout} onChange={event => setLayout(event.target.value)}>
          {Object.entries(canvasModes22).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>}
      {aim === "rest" && <>
        <h2>想安静多久？</h2>
        <div className="ns-row st-duration">
          <label>分钟<input type="number" aria-label="安静分钟数" min="1" max="240" step="1" value={minutes || ""}
            onChange={event => setMinutes(Number(event.target.value))} /></label>
          {[15,30,60].map(value=><button key={value} aria-pressed={minutes===value} onClick={()=>setMinutes(value)}>{value} 分钟</button>)}
        </div>
        <p>从现在开始，可设 1 至 240 分钟。</p>
        {withMark && <div className="ns-fields">
          <label>阅读资料<select value={bookmark} onChange={event => setBookmark(event.target.value)}>
            <option value="">{prior.resumeAvailable ? "沿用上次书签" : "选择资料"}</option>
            {resources.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></label>
          {bookmark && <label>从第几个字符开始（0 表示开头）
            <input type="number" min="0" value={offset} onChange={event => setOffset(Number(event.target.value))} /></label>}
        </div>}
      </>}
      {aim === "compare" ? <>
        <p>选择两份带表头的文本，每行按项目、值和可选单位排列。用逗号或制表符分隔。</p>
        {resources.length < 2 ? <p>资料库还需要 {2 - resources.length} 份资料。</p> :
          <PairPicker items={resources} title="核对并试用" run={ids => void preview(ids)} />}
      </> : <button className="ns-action" disabled={aim === "rest" &&
        (!Number.isInteger(minutes) || minutes < 1 || minutes > 240 || !!(withMark && !bookmark && !prior.resumeAvailable))}
        onClick={() => void preview()}>核对并试用</button>}
      {(aim === "compare" || withMark) && addMaterial}
    </>}
    {(current || cycles?.quiet) && <div className="ns-section">
      {cycles?.quietUntil && !e?.quietUntil && <p>安静时段持续到 {time(cycles.quietUntil)}</p>}
      <button onClick={() => void act("cycleEnd", {}, "本轮试用和当前安静时段已结束。")}>结束本轮体验</button>
    </div>}
  </section>;

  const history = <section className="ns-card">
    <h2>已保留的方法</h2>
    {cycles?.retained.map(r => <article className="ns-item" key={[r.board, r.aim, r.skill].join("-")}>
      <small>{labelOf(boards, r.board)} · {aims[r.aim]} {r.skill && methods[r.skill]}</small>
      <h3>{r.accepted.map(k => methods[k]).join(" → ")}</h3>
      {r.repeat && <p>每周{r.repeat.days.map(d => days[d]).join("、")} {r.repeat.at} 起，{r.repeat.minutes} 分钟</p>}
      <div className="ns-row">
        {r.resumeAvailable && <button disabled={!!current} onClick={() => void perform(async () => {
          const result = await send("cycleResume", scopeArgs(r));
          setExcerpt(labelOf(resources, result.resource) + " · 字符 " + result.offset + "\n" + result.excerpt);
        })}>回到书签</button>}
        <details className="st-more st-inline"><summary>管理记录</summary>
        <button disabled={!!current} onClick={() => void act("cycleUndo", scopeArgs(r), "已撤回上次保留。")}>撤回一版</button>
        <button disabled={!!current} onClick={() => void perform(async () => {
          await send("cycleForget", scopeArgs(r)); setExcerpt(""); setNotice("已忘记这组方法。");
        })}>忘记这组</button></details>
      </div>
    </article>)}
    {excerpt && <p style={{ whiteSpace: "pre-wrap" }}>{excerpt}</p>}
  </section>;

  if(welcome){
    const {alias,identity,enter}=welcome;
    const moments:{id:string;title:string;at?:string}[]=status?.day?.moments||[];
    const currentBoard=moments.find(m=>m.id===applied);
    const done=!!applied&&!session;
    const question=session?.question;
    const hasDraft=!!session?.draft.flows.length;
    const first=!!session&&!session.turn&&!hasDraft;
    const meet=phase==="meet"&&!done&&(!!session||(!error&&!notice));
    const film=phase==="film";
    const begin=()=>{if(blocked||!session)return;sound.play("pick");setPhase("film")};
    const leave=()=>{if(hasDraft||text.trim()){confirmExit(true);return}void close()};
    const steps=session?.draft.flows.flatMap(f=>f.steps.map(s=>s.label))||[];
    const direct=offer||(session?.ready&&steps.length?inferService("",steps):null);
    const openService=async()=>{
      if(!direct||!welcome.onService||blocked||lock.current)return;
      if(!offer||!taskGoal){welcome.onService({kind:direct.kind,resourceTopic:direct.resourceTopic});return}
      lock.current=true;setLoading(true);setError("");
      try{
        const plan=await planRequest(taskGoal);
        if(!plan||plan.kind!==direct.kind){setError("请先确认这次要做的一件事。");return}
        welcome.onService(plan);
      }catch(err){setError(err instanceof Error?err.message:"暂时无法打开，请检查目标。")}
      finally{lock.current=false;setLoading(false)}
    };
    const immediate=direct&&welcome.onService&&!schedule&&!session?.ready;
    const taskLabel={compare:"现在核对表格",study:"现在开始阅读",media:"选一段影音",create:"开始做工具",focus:"进入专注"};
    const reply=(value:string)=>{
      if(!blocked&&value.trim())void turn("needAnswer",{text:value.trim()});
    };
    return <main className="pf-platform-root db-welcome" data-step={film?"film":meet?"meet":done?"complete":session?.ready?"preview":first?"first":"talk"}>
      <div className="pf-omni-stage db-welcome-stage">
        <Backdrop hideTrigger={!done}/>
        <header className="db-welcome-top">
          <div><Sprout/><b>{alias}</b></div>
          <div><span data-bean-anchor=""/>
            <GuideVoice muted={sound.quiet||!!welcome.suspended} line={film?"嗨，我是咚豆！选一件常做的事，我们一起搭出你的空间。":immediate?direct.reason:question?.text||""}/>
            <SoundToggle {...sound}/>
            {!film&&<button data-leave-guide="" disabled={blocked} onClick={leave}>{done?"自由探索":hasDraft?"离开引导":"稍后再说"}<Mark name="right" n={16}/></button>}
          </div>
        </header>
        {ending&&<div className="db-leave-note" role="alert">离开后，本次未确认的草稿会丢失。<button onClick={()=>confirmExit(false)}>接着搭建</button><button disabled={blocked} onClick={()=>void close()}>放弃草稿</button></div>}
        <div className="db-welcome-scroll" ref={flowTop}>
          {film?<Opening sound={sound} end={()=>setPhase("play")}/>:<div className="db-welcome-inner">
            <div className="db-host" aria-hidden="true" onClick={meet?begin:undefined}>
              <div className="db-island"/>
              <svg viewBox="0 0 260 166"><path d="M38 86q2 15 14 16-12 2-14 15-2-13-14-15 12-1 14-16M204 14q3 21 19 22-16 2-19 20-2-18-18-20 16-1 18-22" fill="#ffc75a"/><path d="M54 31q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10M228 71q1 10 9 11-8 1-9 11-1-10-9-11 8-1 9-11" fill="#46cbb1"/><circle cx="191" cy="117" r="3.6" fill="#f9a265"/><circle cx="76" cy="16" r="3" fill="#68cce0"/></svg>
              <Companion3D identity={identity} mode={blocked?"think":first||done?"greet":writing?"read":"idle"} faceRight={!meet}/>
              {!meet&&!done&&<Collectibles steps={steps}/>}
            </div>
            {meet?<div className="db-hello">
              <button className="db-positive" data-start-adventure="" disabled={blocked||!session} onClick={begin}>
                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24"><path fill="currentColor" d="M6 5q0-3 3-1.5l12 7q2 1.5 0 3L9 20.5Q6 22 6 19Z"/></svg>
                {blocked||!session?"正在准备…":"和"+alias+"打个招呼"}
              </button>
            </div>:session&&question?<div className="db-talk" key={session.turn} data-turn={session.turn}>
              <h1 aria-live="polite">{immediate?"现在就一起做吗？":question.text}</h1>
              <fieldset disabled={blocked}>
                {immediate&&<p className="hv-way">{direct.reason}</p>}
                {direct&&welcome.onService&&<button className="db-positive hv-direct" data-need-service={direct.kind} onClick={()=>void openService()}>
                  <Mark name="spark"/> {taskLabel[direct.kind]} <Mark name="right" n={16}/>
                </button>}
                {immediate?<footer>
                  {session.canUndo&&<button onClick={()=>void turn("needBack")}><Mark name="back" n={15}/>上一步</button>}
                  <button data-need-schedule="" onClick={()=>showSchedule(true)}>安排到以后<Mark name="right" n={15}/></button>
                </footer>:<>
                {session.ready&&hasDraft&&<section className="db-plan-review">
                  {session.draft.flows.map((flow,i)=><article key={i}>
                    <b>{flow.title}</b><span>{["每天","工作日","周末"][flow.day]||"自定时段"} {flow.at||"时间自定"} · {methods[flow.mode]||"自动布局"}</span>
                    <p>{flow.steps.map(s=>s.label).join("  →  ")}</p>
                  </article>)}
                  {session.draft.reasons.length>0&&<details><summary>为什么这样安排？</summary>{session.draft.reasons.map((r,i)=><p key={i}>{r}</p>)}</details>}
                  <button className="db-positive" data-build="" onClick={()=>void turn("needApply")}>核对并搭建<Mark name="right" n={17}/></button>
                </section>}
                {!writing&&<Answers choices={question.choices} reply={reply} first={first}/>}
                {writing&&<form onSubmit={e=>{e.preventDefault();reply(text)}}>
                  <textarea ref={response} rows={2} aria-label="回答咚豆" placeholder={session.ready?"想改哪里？直接告诉我":"用自己的话回答…"}
                    value={text} maxLength={650} onChange={e=>setText(e.target.value)}
                    onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();reply(text)}}}/>
                  <button className="db-positive" type="submit" disabled={!text.trim()}>{session.ready?"调整":"继续"}<Mark name="right" n={17}/></button>
                </form>}
                <footer>
                  {session.canUndo&&<button onClick={()=>void turn("needBack")}><Mark name="back" n={15}/>上一步</button>}
                  <button data-write-reply="" onClick={()=>write(!writing)}><Mark name={writing?"close":"paper"} n={15}/>{writing?"收起":session.ready?"我想调整":"我自己说"}</button>
                  {hasDraft&&!session.ready&&<button data-preview="" onClick={()=>void turn("needDraft")}>预览安排<Mark name="right" n={15}/></button>}
                  {session.ready&&!hasDraft&&<button onClick={()=>void close()}>先自由探索</button>}
                </footer></>}
              </fieldset>
            </div>:done?<div className="db-talk db-ready-guide">
              <h1>{resuming?"接下来，想从哪里开始？":"你的工作区搭好了"}</h1>
              <p>{resuming?"继续之前的安排，或者告诉我新的需求。":"可以直接开始，也可以先选一张喜欢的背景。"}</p>
              <div className="db-chosen-board">
                {moments.length>1?<select aria-label="选择已搭建的工作区" value={applied} onChange={e=>setApplied(e.target.value)}>
                  {moments.map(m=><option key={m.id} value={m.id}>{[m.at,m.title].filter(Boolean).join("　")}</option>)}
                </select>:<b>{currentBoard?.title||boards.find(b=>b.id===applied)?.name||"我的工作区"}</b>}
                <button className="db-positive" data-enter-board="" onClick={()=>enter(applied)} disabled={blocked}>进入工作区<Mark name="right" n={17}/></button>
              </div>
              {resuming&&ctx&&<NextStep key={applied} context={ctx} status={status} board={applied} busy={blocked}
                send={(op,args)=>void act(op,args,"已收到你的反馈。")} start={args=>void start(args)} go={welcome.go}/>}
              <div className="db-answers">
                <button disabled={blocked} onClick={()=>void start({board:applied})}><Mark name="tune" n={16}/>调整安排</button>
                <button disabled={blocked} onClick={()=>void start()}><Mark name="add" n={16}/>新需求</button>
              </div>
            </div>:<div className="db-talk"><h1>{blocked||!error&&!notice?"正在连接需求引擎…":"这次引导已暂停"}</h1>
              {!blocked&&(error||notice)&&<button className="db-positive" onClick={()=>void start()}>重新开始</button>}
            </div>}
            {(error||!session&&!done&&notice)&&<p role="alert" className="db-intro-error">{error||notice}
              {session&&error&&(/这轮对话已结束/.test(error)||!!session.expiresAt&&session.expiresAt<=Date.now())&&<button onClick={()=>void start()}>重新开始</button>}</p>}
          </div>}
        </div>
        <footer className="db-guide-foot">{done?<div className="db-wall-slot"/>:!welcome.onService&&!meet&&!film&&session?
          <button data-replay="" disabled={blocked} onClick={()=>{sound.play("turn");setPhase("film")}}><Mark name="refresh" n={15}/>重播开场</button>:null}</footer>
      </div>
      {approval}
    </main>;
  }

  const hasPlan=!!(status?.day?.moments?.length||ctx?.suggestions.length||ctx?.trials.length||ctx?.opportunities.length);
  return <main className="ns-root" data-studio="needs">
    <div className="ns-shell">
      <header className="ns-row">
        <button onClick={() => void close()} disabled={blocked}>← 返回</button>
        <strong>咚豆</strong><span data-bean-anchor=""/>
        {window.dongBeanEngine && <>
          <button disabled={blocked} aria-pressed={view === "needs"} onClick={() => setView("needs")}>一起安排</button>
          <button disabled={blocked} aria-pressed={view === "cycle"} onClick={() => openCycle()}>场景试用</button>
          <button style={{ marginLeft: "auto" }} disabled={blocked} onClick={() => void perform(async () => {})}><Mark name="refresh" n={16}/>刷新</button>
          <button className="ns-stop" onClick={() => void stop().then(refresh).catch(err => setError(String(err)))}>停止并撤权</button>
        </>}
      </header>
      <h1><span className="st-symbol"><Mark name={view === "needs" ? "workflow" : "compass"} n={25}/></span>{view === "needs" ? "安排日常" : "试用场景"}</h1>
      {!window.dongBeanEngine ? <section className="ns-card"><h2>这里需要咚豆桌面引擎</h2>
        <p>请在桌面版打开。网页不会读取个人工作区。</p></section> : <>
        {(error || notice || blocked) && <div role="status" className={"ns-message" + (error ? " ns-error" : "")}>
          {error || (blocked ? "正在处理，请稍候…" : notice)}
        </div>}
        <fieldset disabled={blocked} className="ns-grid">
          {view === "needs" ? guide : stage}
          <div className="ns-side">
            {view === "needs" ? hasPlan&&proposals : !!cycles?.retained.length&&history}
            <section className="ns-card">
              <h3>{ctx?.enabled ? "已允许习惯学习与需求发现" : "是否记住我的习惯？"}</h3>
              <p>要把稳定偏好用于本机训练，请到「模型管理」的「反馈与学习」单独授权。</p>
              {ctx?.enabled ? <details><summary>管理学习记录</summary>
                <p>清除会关闭需求发现，同时移除已认可的场景和方法，无法撤销。</p>
                <button disabled={!!current} onClick={() => void perform(async () => {
                  await send("needForget"); interview(undefined); setExcerpt(""); setNotice("已清除需求记录。");
                })}>核对清除范围</button>
              </details> : <>
                <p>试用无需授权。保留方法需允许记录应用使用情况并发现需求。下次打开仍要使用，请另开本机加密档案。</p>
                <button onClick={() => void act("settings", { learn: true, needs: true }, "已允许习惯学习和需求发现。")}>查看授权范围</button>
              </>}
            </section>
          </div>
        </fieldset>
      </>}
    </div>
    {approval}
  </main>;
}
