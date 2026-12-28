import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useBus36, type Send36 } from "../space/bus36";
import { createDev22, readDev22 } from "../lib/dev22";
import { localMinute22, parseLife22, type LifeData22 } from "../lib/life22";
import { csvCandidate22, groupRecords22, parseRecords22, recordsCsv22, type RecordsData22 } from "../lib/records22";
import type { Board } from "../lib/living";
import type { benchV2 } from "../lib/labBench";
import type { playV2 } from "../lib/playV2";
import "./labBench.css";
import "./polishStudio.css";
import { Mark, type MarkName } from "./Valley";

const tools = {
  lab: [
    ["bench", "模拟与拟合", "看轨迹，估算趋势"],
    ["calculate", "数值计算", "统计一组样本"],
    ["experiment", "隔离实验", "乘加与均值验证"],
    ["agenda", "日程提醒", "安排、完成事项"],
    ["table", "数据表格", "导入与分组统计"],
    ["compose", "矢量画室", "用几何图形创作"],
    ["play", "四子连珠", "对弈、提示与复盘"]
  ],
  projects: [
    ["editResource", "资料库", "新建、阅读与编辑"],
    ["pickFolder", "项目文件", "从目录选取文本"],
    ["vision", "本机读图", "针对图片提问"],
    ["exchange", "格式转换", "导出文档与表格"]
  ]
} as const;
type Mode = keyof typeof tools;
type Tool = typeof tools[Mode][number][0];
const symbols:Record<Tool,MarkName>={
  bench:"compass",calculate:"tune",experiment:"cpu",agenda:"check",table:"grid",compose:"art",play:"game",
  editResource:"book",pickFolder:"folder",vision:"search",exchange:"workflow"
};
type Item = { id: string; name: string; from: string };
type Props = {
  send: Send36;
  run: (job: (guard: () => void) => Promise<string | void>) => void;
  boards: { id: string; name: string; cells: string[] }[];
  resources: Item[];
};

function Result({ children, title = "上次结果" }: { children: ReactNode; title?: string }) {
  return <section className="lb-result" aria-live="polite"><h3>{title}</h3>{children}</section>;
}
function TextResult({ text }: { text: string }) {
  return text ? <Result><pre>{text}</pre></Result> : null;
}
function applied(result: { applied?: boolean }) {
  if (!result?.applied) throw Error("引擎尚未确认变更，请重新核对。");
}

type Study = ReturnType<typeof benchV2>;
function Plot({ study }: { study: Study }) {
  const fit = study.kind === "fit";
  const line = fit ? [study.min, study.max].map(x => ({ x, y: study.slope * x + study.offset })) : study.points;
  const points = study.points.concat(line);
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const left = Math.min(...xs), right = Math.max(...xs), low = Math.min(...ys), high = Math.max(...ys);
  const x = (v: number) => 18 + 444 * (v - left) / (right - left || 1);
  const y = (v: number) => high === low ? 85 : 151 - 132 * (v - low) / (high - low);
  return <Result><svg className="lb-plot" role="img" aria-label={fit ? "散点与拟合直线" : "飞行高度随水平距离的变化"} viewBox="0 0 480 170">
    {[19, 52, 85, 118, 151].map(v => <path key={v} d={"M18 " + v + "h444"} stroke="#d9e8de"/>)}
    <polyline points={line.map(p => x(p.x) + "," + y(p.y)).join(" ")} fill="none" stroke="#147967" strokeWidth="2.5"/>
    {fit && study.points.map((p, i) => <circle key={i} cx={x(p.x)} cy={y(p.y)} r="3.4" fill="#c27337"><title>{p.x + ", " + p.y}</title></circle>)}
  </svg><p>{study.summary}</p></Result>;
}
function Simulation({ send, run }: Props) {
  const [fit, change] = useState(false), [study, show] = useState<Study>();
  const [data, edit] = useState("1, 2\n2, 4.2\n3, 5.9\n4, 8"), [predict, at] = useState("2.5");
  const [p, update] = useState({ speed: "20", angle: "45", gravity: "9.81", drag: "0.1" });
  const bounds = [["speed", "初速度 (m/s)", 1, 60], ["angle", "角度 (°)", 5, 85],
    ["gravity", "重力 (m/s²)", 1, 25], ["drag", "阻力系数 (1/s)", 0, 1]] as const;
  const invalid = bounds.some(([k,, min, max]) => !p[k] || !(+p[k] >= min && +p[k] <= max));
  const fields=bounds.map(([k,name,min,max])=>
    <label key={k}><span className="st-bound">{name}<small>{min}–{max}</small></span>
      <input type="number" min={min} max={max} step="any" required value={p[k]} onChange={e=>update({...p,[k]:e.target.value})}/>
    </label>);
  return <>
    <div className="lb-row">{["抛体模拟", "直线拟合"].map((label, i) =>
      <button key={label} aria-pressed={fit === !!i} onClick={() => { change(!!i); show(undefined); }}>{label}</button>)}</div>
    {fit ? <>
      <label>样本数据 · 每行一对 x, y<textarea rows={5} maxLength={12000} value={data} onChange={e => edit(e.target.value)}/></label>
      <label>预测点 x（可留空）<input type="number" step="any" value={predict} onChange={e => at(e.target.value)}/></label>
    </> : <>
      <div className="lb-pair">{fields.slice(0,2)}</div>
      <details className="st-more"><summary>环境参数 <small>重力 {p.gravity||"待填"} m/s² · 阻力 {p.drag||"待填"} /s</small></summary>
        <div className="lb-pair">{fields.slice(2)}</div>
      </details>
      {invalid&&<p role="alert">请按标注的范围填写各项参数。</p>}
    </>}
    <button className="lb-main" disabled={fit ? !data.trim() : invalid} onClick={() => run(async () => {
      show(undefined);
      const input = fit ? { kind: "fit", data, ...(predict ? { x: +predict } : {}) }
        : { kind: "trajectory", speed: +p.speed, angle: +p.angle, gravity: +p.gravity, drag: +p.drag };
      show(await send("bench", { input }));
    })}>{fit ? "拟合直线" : "模拟轨迹"}</button>
    {study && <Plot study={study}/>}
  </>;
}

const formulas = [["mean(data)", "平均值"], ["median(data)", "中位数"], ["sum(data)", "总和"],
  ["max(data)", "最大值"], ["min(data)", "最小值"], ["stdev(data)", "样本标准差"]] as const;
function Compute({ send, run, experiment }: Props & { experiment: boolean }) {
  const [mode, select] = useState<"js" | "rtl">("js");
  const [code, formula] = useState<string>(formulas[0][0]);
  const [data, edit] = useState(() => experiment ? readDev22(createDev22("js")).data : "14 15 16");
  const [output, show] = useState("");
  return <>
    {experiment ? <>
      <div className="lb-row">{(["js", "rtl"] as const).map(k => <button key={k} aria-pressed={mode === k}
        onClick={() => { if (mode !== k) { select(k); edit(readDev22(createDev22(k)).data); show(""); } }}>
        {k === "rtl" ? "RTL · 乘加仿真" : "JS · 均值实验"}</button>)}</div>
      <p>{mode === "rtl" ? "每行一拍，依次填写复位、使能、两个 8 位输入和期望累加值。"
        : "输入一组数，按 1、2、4 倍验证均值。"}</p>
    </> : <label>统计量<select value={code} onChange={e => formula(e.target.value)}>
      {formulas.map(([c, name]) => <option key={c} value={c}>{name}</option>)}</select></label>}
    <label>{experiment && mode === "rtl" ? "输入向量与期望值" : "样本 · 用空格或逗号分隔"}
      <textarea rows={experiment && mode === "rtl" ? 9 : 4} maxLength={24000} value={data} onChange={e => edit(e.target.value)}/></label>
    <p>本机运行完成后可核对结果，确认后加入资料库。</p>
    <button className="lb-main" disabled={!data.trim()} onClick={() => run(async () => {
      show("");
      const old = new Set((await send("status")).resources.map((r: Item) => r.id));
      const result = experiment ? await send("experiment", { mode, text: data })
        : await send("calculate", { code: formulas.find(([c]) => c === code)![0], text: data });
      applied(result);
      const rows: Item[] = (await send("status")).resources;
      const fresh = rows.filter(r => !old.has(r.id) && r.from === (experiment ? "隔离实验" : "Python 限定语法"));
      if (fresh.length === 1) show((await send("read", { resource: fresh[0].id })).text);
      return "结果已加入资料库。";
    })}>{experiment ? "运行实验" : "开始计算"}</button>
    <TextResult text={output}/>
  </>;
}

function Schedule({ send, run, boards, table }: Props & { table: boolean }) {
  const kind = table ? "records" : "life";
  const eligible = boards.filter(b => b.cells.includes(kind));
  const [selected, choose] = useState(""), [life, appointments] = useState<LifeData22>(), [records, list] = useState<RecordsData22>();
  const id = eligible.find(b => b.id === selected)?.id || eligible[0]?.id || "";
  const [opened, open] = useState("");
  const [title, name] = useState(""), [when, date] = useState(() => localMinute22(new Date(Date.now() + 3600000)));
  const [note, write] = useState(""), [notify, remind] = useState(false);
  const [csv, edit] = useState(""), [replace, overwrite] = useState(false), [by, group] = useState("");
  async function load(board: string) {
    open("");
    const data: Board = await send("board", { board });
    const cell = data.design.cells.find(c => c.kind === kind);
    if (!cell || data.id !== board) throw Error("此空间缺少所需组件，请重新选择空间。");
    if (table) {
      const next = parseRecords22(data.values[cell.id]);
      list(next);
      edit(recordsCsv22(next, []).trimEnd() + "\n");
      overwrite(false);
    } else appointments(parseLife22(data.values[cell.id]));
    choose(board); open(board);
  }
  const groups = records ? groupRecords22(records, records.rows, records.fields.findIndex(f => f.name === by)) : [];
  return <>
    <div className="lb-row">
      {eligible.length > 0 && <><label className="lb-grow">工作空间<select value={id} onChange={e => { choose(e.target.value); open(""); group(""); }}>
        {eligible.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <button onClick={() => run(() => load(id))}>{opened === id ? "重新读取" : "打开空间"}</button></>}
      <button className={id ? "" : "lb-main"} onClick={() => run(async () => {
        const result = await send("design", { text: table ? "新建数据库，整理项目表格" : "新建日程提醒和日历" });
        if (!result?.board) throw Error("未取得新空间，请重新选择。");
        group(""); await load(result.board);
      })}>{table ? "新建表格空间" : "新建日程空间"}</button>
    </div>
    {(!id || opened !== id) && <p>先打开一个空间，或从布局预览中选择带{table ? "数据库" : "日程"}的方案。</p>}
    {id && opened === id && !table && life && <>
      <div className="lb-pair"><label>事项<input value={title} maxLength={100} onChange={e => name(e.target.value)}/></label>
        <label>本地时间<input type="datetime-local" value={when} onChange={e => date(e.target.value)}/></label></div>
      <details className="st-more"><summary>{note?"修改备注":"添加备注"}</summary>
        <label>备注（选填）<input maxLength={800} value={note} onChange={e => write(e.target.value)}/></label>
      </details>
      <div className="lb-row"><label className="lb-check"><input type="checkbox" checked={notify} onChange={e => remind(e.target.checked)}/>到时提醒</label>
        <button className="lb-main" disabled={!title.trim() || !when} onClick={() => run(async () => {
          applied(await send("agenda", { board: id, title, when, note, notify }));
          name(""); write(""); await load(id); return "事项已添加。";
        })}>添加事项</button></div>
      <p>{life.enabled ? "提醒还取决于陪伴等级与当前静默设置。" : "当前空间已关闭提醒。"}</p>
      {!!life.events.length&&<Result title={"全部事项 · " + life.events.length}><div className="lb-scroll">{life.events.map(e =>
        <div className="lb-entry" key={e.id}><span><b>{e.title}</b><small>{e.when.replace("T", " ")}{e.notify && " · 提醒"}</small>{e.note}</span>
          {e.done ? <small>已完成</small> : <button onClick={() => run(async () => {
            applied(await send("agenda", { board: id, id: e.id, done: true })); await load(id);
          })}>标记完成</button>}</div>)}</div></Result>}
    </>}
    {id && opened === id && table && records && <>
      <label>CSV 内容 · 首行为表头<textarea rows={5} maxLength={120000} value={csv} onChange={e => edit(e.target.value)}/></label>
      <label className="lb-check"><input type="checkbox" checked={replace} onChange={e => { overwrite(e.target.checked); group(""); }}/>
        按 CSV 重建表格，替换原有的 {records.rows.length} 条记录</label>
      <div className="lb-row"><label className="lb-grow">分组字段（可选）{replace
        ? <input value={by} maxLength={42} placeholder="输入新表头中的字段名" onChange={e => group(e.target.value)}/>
        : <select value={by} onChange={e => group(e.target.value)}><option value="">全部合计</option>
          {records.fields.map(f => <option key={f.name}>{f.name}</option>)}</select>}</label>
        <button className="lb-main" disabled={!csv.trim()} onClick={() => run(async () => {
          csvCandidate22(records, csv, replace);
          applied(await send("table", { board: id, text: csv, replace, ...(by ? { by } : {}) }));
          await load(id); return "表格已更新。";
        })}>{replace ? "预览重建" : "预览追加"}</button></div>
      <Result title={records.name + " · " + records.rows.length + " 条记录"}><div className="lb-scroll">
        {groups.map((row, i) => <p key={i}><b>{row.name}</b> · {row.count} 条 {row.totals.map(t => t.name + " " + t.value).join("　")}</p>)}
        <table><thead><tr>{records.fields.map(f => <th key={f.name}>{f.name}</th>)}</tr></thead>
          <tbody>{records.rows.slice(0, 100).map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table>
        {records.rows.length > 100 && <small>仅预览前 100 条记录。</small>}</div></Result>
    </>}
  </>;
}

function Drawing({ send, run }: Props) {
  const [color, paint] = useState("#178876"), [size, resize] = useState(90), [cube, select] = useState(false), [svg, show] = useState("");
  return <>
    <div className="lb-pair"><label>主题色<input type="color" value={color} onChange={e => paint(e.target.value)}/></label>
      <label>图形<select value={cube ? "cube" : "circle"} onChange={e => select(e.target.value === "cube")}><option value="circle">圆形</option><option value="cube">立方体</option></select></label></div>
    <label>大小 · {size}<input type="range" min="25" max="135" value={size} onChange={e => resize(+e.target.value)}/></label>
    <button className="lb-main" onClick={() => run(async () => {
      if (!/^#[0-9a-f]{6}$/i.test(color) || !Number.isInteger(size)) throw Error("请选择图形尺寸与颜色。");
      const text = ["底色 #fbf7ec", "圆 220 236 105 #bfe6ce", "圆 410 172 86 #edbb80",
        (cube ? "立方体" : "圆") + " 320 200 " + size + " " + color].join("\n");
      const result = await send("compose", { text });
      if (!result.svg || result.noteCount !== 0) throw Error("未取得静态图形。");
      show(result.svg);
    })}>绘制图形</button>
    {svg && <Result><img className="lb-art" alt="几何图形预览" src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)}/>
      <Download data={new Blob([svg], { type: "image/svg+xml" })} name="几何画.svg"/></Result>}
  </>;
}

function Game({ send, run }: Props) {
  const [game, update] = useState<ReturnType<typeof playV2>>();
  const grid = game?.board || Array<string>(6).fill("......."), moves = game?.moves || [];
  const done = !!game && game.status !== "playing";
  function play(action: "hint" | "review" | "partner", sequence = moves) {
    run(async () => update(await send("play", { action, moves: sequence })));
  }
  return <>
    <p>点选一列放入棋子。横、竖或斜向连成四子即胜。可轮流落子，也可请伙伴走下一手。</p>
    <div className="lb-game">{Array.from({ length: 7 }, (_, i) => <button key={i} aria-label={"第 " + (i + 1) + " 列"}
      disabled={done || grid[0][i] !== "."} onClick={() => play("review", [...moves, i + 1])}>
      {i + 1}{grid.map((r, j) => <span key={j} data-piece={r[i]}>{r[i] === "." ? "" : r[i]}</span>)}</button>)}</div>
    <div className="lb-row"><button className="lb-main" disabled={done} onClick={() => play("partner")}>伙伴走一步</button>
      <button disabled={done} onClick={() => play("hint")}>提示</button>
      <button disabled={!moves.length} onClick={() => play("review", moves.slice(0, -1))}>悔一步</button>
      <button onClick={() => play("review", [])}>重新开局</button></div>
    {game && <Result title={game.summary.split("\n")[0]}><p>{game.summary.split("\n").slice(8).join(" ")}</p>
      {moves.length > 0 && <details><summary>复盘 · 点击手数回到该局面</summary><div className="lb-row">{moves.map((c, i) =>
        <button key={i} onClick={() => play("review", moves.slice(0, i + 1))}>{i + 1} 手 · 第 {c} 列</button>)}</div></details>}</Result>}
  </>;
}

function Download({ data, name }: { data: Blob; name: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const object = URL.createObjectURL(data); setUrl(object);
    return () => URL.revokeObjectURL(object);
  }, [data]);
  return url ? <a href={url} download={name}>下载 {name} · {Math.ceil(data.size / 1024)} KB</a> : null;
}
const formats = ["pdf", "docx", "xlsx", "csv", "json"] as const;
function Library({ resources, send, run, convert }: Props & { convert: boolean }) {
  const [id, select] = useState(""), [name, rename] = useState(""), [text, edit] = useState("");
  const [original, keep] = useState(""), [loaded, open] = useState("");
  const [format, target] = useState<string>("pdf"), [file, result] = useState<{ data: Blob; name: string }>();
  const resource = convert ? id || resources[0]?.id : id;
  const item = resources.find(r => r.id === resource);
  const dirty = !convert && (original !== text || (!id && !!name));
  if (convert && !resources.length) return <p>资料库还是空的。先到「资料库」新建一份文本，再回来选择导出格式。</p>;
  return <>
    <div className="lb-row"><label className="lb-grow">本机资料 · {resources.length} 份
      <select value={resource || ""} disabled={dirty} onChange={e => {
        select(e.target.value); open(""); edit(""); keep(""); rename(""); result(undefined);
      }}>{!convert && <option value="">新建文本资料</option>}
        {resources.map(r => <option key={r.id} value={r.id}>{r.name} · {r.from}</option>)}</select></label>
      {!convert && item && <button disabled={dirty} onClick={() => run(async () => {
        const row = await send("read", { resource: item.id });
        if (row.id !== item.id || typeof row.text !== "string") throw Error("无法核对资料，请重新选择。");
        open(row.id); edit(row.text); keep(row.text);
      })}>读取正文</button>}
    </div>
    {convert ? <>
      <label>输出格式<select value={format} onChange={e => { target(e.target.value); result(undefined); }}>
        {formats.map(f => <option key={f} value={f}>{f.toUpperCase()}</option>)}</select></label>
      <p>标题和正文合计最多 6 万字。表格按文本行导出。</p>
      <button className="lb-main" disabled={!item} onClick={() => run(async () => {
        result(undefined);
        const type = formats.find(f => f === format);
        if (!item || !type) throw Error("请重新选择资料和格式。");
        const converted = await send("exchange", { resource: item.id, format: type });
        if (!converted?.base64) throw Error("没有收到转换结果。");
        const bytes = Uint8Array.from(atob(converted.base64), ch => ch.charCodeAt(0));
        const stem = item.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 80) || "资料";
        result({ data: new Blob([bytes], { type: "application/octet-stream" }), name: stem + "." + type });
      })}>生成 {format.toUpperCase()} 文件</button>
      {file && <Result title="文件已生成"><Download {...file}/></Result>}
    </> : (!id || id === loaded) && <>
      {!id && <label>标题<input maxLength={120} value={name} onChange={e => rename(e.target.value)}/></label>}
      <label>正文 · {text.length.toLocaleString()} / 120,000<textarea maxLength={120000} rows={7} value={text} onChange={e => edit(e.target.value)}/></label>
      <div className="lb-row"><button className="lb-main" disabled={!text.trim() || (id ? !dirty : !name.trim())}
        onClick={() => run(async () => {
          if (id) {
            const current = await send("read", { resource: id });
            if (current.text !== original) throw Error("原文已经改变。请先复制编辑内容，再重新读取资料。");
            applied(await send("editResource", { id, text })); keep(text);
          } else {
            applied(await send("resource", { name: name.trim(), text })); edit(""); rename("");
          }
          return "资料已保存。";
        })}>{id ? "核对修改" : "添加到资料库"}</button>
        {dirty && <button onClick={() => { edit(original); rename(""); }}>放弃修改</button>}</div>
    </>}
  </>;
}

type Folder = { sessionId: string; label: string; files: { name: string; size: number }[] };
function Files({ send, run }: Props) {
  const [folder, open] = useState<Folder>(), [names, check] = useState<string[]>([]);
  const [preview, show] = useState<{ name: string; text: string }>();
  const access = useRef("");
  useEffect(() => () => {
    const sessionId = access.current;
    if (sessionId) void send("closeFolder", { sessionId }).catch(() => {});
  }, [send]);
  return <>
    <p>选择目录后仅列出文件，勾选后才读取。限 1 至 8 个 UTF-8 文本，长文件只读开头。离开本页即撤销目录授权。</p>
    {!folder ? <button className="lb-main" onClick={() => run(async guard => {
      const value: Folder | null = await send("pickFolder");
      if (!value) return "已取消选择。";
      try { guard(); } catch (e) { await send("closeFolder", { sessionId: value.sessionId }); throw e; }
      access.current = value.sessionId; open(value);
    })}>选择本机目录</button> : <>
      <div className="lb-row"><b className="lb-grow">{folder.label} · {folder.files.length} 个可选文件</b>
        <button onClick={() => run(async () => {
          const closed = await send("closeFolder", { sessionId: folder.sessionId });
          access.current = ""; open(undefined); show(undefined); check([]);
          return closed ? "已释放目录授权。" : "该目录授权已失效。";
        })}>释放授权</button></div>
      <div className="lb-scroll">{folder.files.map(f => <label className="lb-check lb-file" key={f.name}>
        <input type="checkbox" checked={names.includes(f.name)} disabled={names.length >= 8 && !names.includes(f.name)}
          onChange={e => { show(undefined); check(e.target.checked ? [...names, f.name] : names.filter(n => n !== f.name)); }}/>
        <span className="lb-grow">{f.name}</span><small>{Math.ceil(f.size / 1024)} KB</small></label>)}</div>
      <button className="lb-main" disabled={!names.length} onClick={() => run(async () => {
        show(undefined);
        show(await send("readFiles", { sessionId: folder.sessionId, names }));
      })}>读取所选文件 · {names.length}/8</button>
      {preview && <Result title={preview.name}><pre>{preview.text}</pre>
        <button onClick={() => run(async () => {
          applied(await send("resource", { name: preview.name.slice(0, 120), text: preview.text }));
          show(undefined); check([]); return "预览内容已保存到资料库。";
        })}>把预览内容加入资料库</button></Result>}
    </>}
  </>;
}

// The engine expects raw BGRA, never a path, URL, or the original file metadata.
async function pixels(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 12 * 1024 * 1024)
    throw Error("请选择 12 MB 以内的 PNG、JPEG 或 WebP 图片。");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const side = (v: number) => Math.max(32, Math.round(v * scale / 32) * 32);
    const width = side(bitmap.width), height = side(bitmap.height);
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("无法读取图像像素。");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height); ctx.drawImage(bitmap, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]; data[i] = data[i + 2]; data[i + 2] = r;
    }
    const parts: string[] = [];
    for (let i = 0; i < data.length; i += 16384) parts.push(String.fromCharCode(...data.subarray(i, i + 16384)));
    return { width, height, bgra: btoa(parts.join("")) };
  } finally { bitmap.close(); }
}
function Vision({ send, run }: Props) {
  const [file, pick] = useState<File>(), [question, ask] = useState("请描述图片的主要内容。"), [answer, say] = useState("");
  return <>
    <label>选择一张图片<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { pick(e.target.files?.[0]); say(""); }}/></label>
    <p>支持 12 MB 以内的 PNG、JPEG、WebP。点击分析后，像素会缩放到最长 1024 像素，交给本机视觉模型。</p>
    <label>想了解什么<textarea rows={3} value={question} maxLength={600} onChange={e => ask(e.target.value)}/></label>
    <button className="lb-main" disabled={!file || !question.trim()} onClick={() => run(async guard => {
      say("");
      const input = await pixels(file!); guard();
      const reply = await send("vision", { ...input, question });
      if (!reply?.text) throw Error("未收到读图结果。");
      say(reply.text);
    })}>在本机分析</button>
    <TextResult text={answer}/>
  </>;
}

function ToolBody({ tool, ...props }: Props & { tool: Tool }) {
  switch (tool) {
    case "bench": return <Simulation {...props}/>;
    case "calculate": case "experiment": return <Compute {...props} experiment={tool === "experiment"}/>;
    case "agenda": case "table": return <Schedule {...props} table={tool === "table"}/>;
    case "compose": return <Drawing {...props}/>;
    case "play": return <Game {...props}/>;
    case "editResource": case "exchange": return <Library {...props} convert={tool === "exchange"}/>;
    case "pickFolder": return <Files {...props}/>;
    case "vision": return <Vision {...props}/>;
  }
}

export function LabBench({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  const [selected, select] = useState<Tool>(tools[mode][0][0]);
  const cards = tools[mode], [tool, label] = cards.find(([key]) => key === selected) || cards[0];
  const [notice, say] = useState(""), [working, mark] = useState(false);
  const epoch = useRef(0), lock = useRef(false);
  const interrupted = useCallback((message: string) => { epoch.current++; say(message); }, []);
  const { send, busy, stop, approval, status } = useBus36(interrupted);
  const connected = !!window.dongBeanEngine;
  const run: Props["run"] = useCallback(job => {
    if (lock.current) return;
    lock.current = true; mark(true); say("");
    const ticket = epoch.current;
    const guard = () => { if (epoch.current !== ticket) throw Error("任务已停止。"); };
    void job(guard).then(message => { if (ticket === epoch.current && message) say(message); })
      .catch(e => { if (ticket === epoch.current) say(e instanceof Error ? e.message : "操作未完成，请稍后重试。"); })
      .finally(() => { lock.current = false; mark(false); });
  }, []);
  useEffect(() => {
    let live = true;
    queueMicrotask(() => { if (live && connected) run(async () => { await send("status"); }); });
    return () => { live = false; epoch.current++; };
  }, [connected, run, send]);
  const waiting = busy || working;
  return <main className="lb-root" data-studio="lab" data-mode={mode}>
    <div className="lb-shell">
      <header className="lb-head">
        <div className="st-lab-title"><span className="st-symbol"><Mark name={mode === "lab" ? "compass" : "folder"} n={26}/></span><div><small>咚豆 · 工作间</small><h1>{mode === "lab" ? "实验与工具" : "项目与资料"}</h1></div></div>
        <div className="lb-row">
          <span data-bean-anchor=""/>{waiting && <button onClick={() => { epoch.current++; void stop().catch(e => say(e.message)); }}>停止并撤权</button>}
          <button disabled={waiting} onClick={onClose}><Mark name="back" n={17}/>返回首页</button>
        </div>
      </header>
      <div className="lb-layout">
        <nav aria-label="工具列表">{cards.map(([key, name, detail], i) =>
          <button key={key} aria-pressed={key === tool} disabled={waiting} data-tool={key} onClick={() => {
            if (key !== tool) { select(key); say(""); }
          }}><span className="lb-number"><Mark name={symbols[key]}/><span className="st-index">0{i + 1}</span></span><span><b>{name}</b><small>{detail}</small></span></button>)}</nav>
        <section className="lb-panel" data-active-tool={tool}>
          <h2>{label}</h2>
          <div role="status">{!connected ? "请在桌面应用中打开，当前没有连接到本机引擎。" : waiting ? "正在处理，请稍候…" : notice}</div>
          <fieldset disabled={waiting || !connected}>
            <ToolBody key={tool} tool={tool} send={send} run={run} resources={status?.resources || []} boards={status?.boards || []}/>
          </fieldset>
        </section>
      </div>
    </div>
    {approval}
  </main>;
}
