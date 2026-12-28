import { useLayoutEffect, useState } from "react";
import { tr } from "../en/tr";
import { getAppLocale } from "../lib/appLocale";
import { readExposures } from "../lib/exposureLog";
import { buildEvalReport, missedGoals, type EvalReport } from "../lib/evalReport";
import { readSwipeSamples } from "../lib/swipePerformance";
import "./ExposurePanel.css";

type Period = EvalReport["current"];
const dash = "—";
const ms = (value: number | null) => value == null ? dash : Math.round(value) + " ms";
const pct = (value: number | null) => value == null ? dash : Number((100 * value).toFixed(1)) + "%";
const count = (value: number | null) => value == null ? dash : String(value);
const decimal = (value: number | null) => value == null ? dash : value.toFixed(2);
function range(p: Period) {
  const dates = new Intl.DateTimeFormat(getAppLocale(), { month: "numeric", day: "numeric" });
  return dates.format(p.start) + " – " + dates.format(p.end - 1);
}

function DailyReads({ days }: { days: Period[] }) {
  const dayName = new Intl.DateTimeFormat(getAppLocale(), { weekday: "short" });
  if (!days.some(d => d.deepRate.n)) return null;
  return (
    <figure className="exposure-panel__trend">
      <figcaption>{tr("每天的深读率", "Daily deep reads")}</figcaption>
      <ol>
        {days.map(day => {
          const { value, n } = day.deepRate;
          return (
            <li key={day.start} title={tr(`${n} 次有效反馈`, `${n} usable outcomes`)}>
              <span>{dayName.format(day.start)}</span>
              <span className="exposure-panel__track" aria-hidden="true">
                {value != null && <i style={{ height: `${100 * value}%` }} />}
              </span>
              {value == null ? dash : Math.round(100 * value) + "%"}
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

function Details({ current, previous, days }: { current: Period; previous: Period; days?: Period[] }) {
  const experiment = current.interleave;
  const metrics = [
    ["waitP50", tr("切站等待 P50", "Wait P50"), ms],
    ["waitP95", tr("切站等待 P95", "Wait P95"), ms],
    ["waitP99", tr("切站等待 P99", "Wait P99"), ms],
    ["hitRate", tr("就绪命中率", "Ready hits"), pct],
    ["swapP50", tr("命中后切换 P50", "Ready swap P50"), ms],
    ["blankRate", tr("2 秒后白屏率", "Blank at 2 s"), pct],
    ["fallbackRate", tr("复核回退率", "Fallbacks"), pct],
    ["deepRate", tr("深读率", "Deep reads"), pct],
    ["strongRate", tr("强正反馈率", "Strong positive"), pct],
    ["negativeRate", tr("负反馈率", "Negative"), pct],
    ["outcomeRate", tr("结果回填率", "Outcomes logged"), pct],
    ["newTopics", tr("首次深读主题", "New topics read"), count],
    ["entropy", tr("主题覆盖熵", "Topic entropy"), decimal]
  ] as const;

  return (
    <details className="exposure-panel__details" open={!days}>
      <summary>{tr("切站与推荐明细", "Swipe and recommendation details")}</summary>
      {days && <DailyReads days={days} />}
      <table>
        <thead>
          <tr>
            <th scope="col">{tr("指标", "Metric")}</th>
            <th scope="col">{tr("本期", "Period")}</th>
            <th scope="col">{tr("上期", "Prior")}</th>
            <th scope="col">{tr("样本", "N")}</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map(([key, label, format]) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              <td>{format(current[key].value)}</td>
              <td>{format(previous[key].value)}</td>
              <td>{current[key].n}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{tr("样本为本期有效观测数。切站最多保留最近 240 条记录。深读率按有效结果计算，排除噪声和未回填项。新主题以本机保留记录中的首次深读为准。",
        "N counts measurements in this period. Swipe history keeps 240 entries. Reading rates exclude noise and missing outcomes. A topic is new at its first deep read in retained history.")}</p>
      <p>{tr("本期交错胜率", "Interleaving win rate")} <b>{pct(experiment.rate)}</b>
        {experiment.lower != null && experiment.upper != null &&
          <> · {tr("95% 区间", "95% CI")} {pct(experiment.lower)} – {pct(experiment.upper)}</>}
        <br />{tr(`按会话统计，${experiment.wins} 胜、${experiment.losses} 负、${experiment.ties} 平。胜率不含平局。`,
          `Sessions won ${experiment.wins}, lost ${experiment.losses}, tied ${experiment.ties}. Win rate excludes ties.`)}</p>
    </details>
  );
}

function ReportView({ report }: { report: EvalReport }) {
  const [weekly, setWeekly] = useState(false);
  const [week, setWeek] = useState(0);
  const current = weekly ? report.weeks[week]! : report.current;
  const previous = weekly ? report.weeks[week + 1]! : report.previous;
  const alerts = weekly ? missedGoals(current).map(key => ({
    waitP50: tr("P50 超过 300 毫秒", "P50 exceeded 300 ms"),
    waitP95: tr("P95 超过 1.5 秒", "P95 exceeded 1.5 s"),
    hitRate: tr("就绪命中率低于 85%", "Ready hits fell below 85%")
  })[key]) : [];
  const metrics = [
    ["waitP95", tr("切站等待 P95", "Wait P95"), ms],
    ["hitRate", tr("就绪命中率", "Ready hits"), pct],
    ["deepRate", tr("深读率", "Deep reads"), pct]
  ] as const;
  return (
    <div data-exposure-period={weekly ? "weekly" : "rolling"}>
      <div className="exposure-panel__header">
        <strong>{tr("本机运行状况", "On-device performance")}</strong>
        <div className="settings-seg" role="group" aria-label={tr("统计周期", "Time period")}>
          <button type="button" aria-pressed={!weekly} className={!weekly ? "is-active" : undefined}
            onClick={() => setWeekly(false)}>{tr("近 7 天", "7 days")}</button>
          <button data-exposure-weekly="" type="button" aria-pressed={weekly} className={weekly ? "is-active" : undefined}
            onClick={() => setWeekly(true)}>{tr("周报", "Weekly")}</button>
        </div>
      </div>
      <div className="exposure-panel__period">
        {weekly ? (
          <select aria-label={tr("选择周报", "Select a week")} value={week} onChange={e => setWeek(Number(e.target.value))}>
            {report.weeks.slice(0,-1).map((p,i) => <option key={p.start} value={i}>{range(p)}</option>)}
          </select>
        ) : range(current)}
        <span>{tr("对比", "vs.")} {range(previous)}</span>
      </div>
      <div className="exposure-panel__stats">
        {metrics.map(([key, label, format]) =>
          <div key={key} data-eval-metric={key}>
            <span>{label}</span>
            <b>{format(current[key].value)}</b>
            <span>{tr("上期", "Prior")} {format(previous[key].value)}</span>
          </div>
        )}
      </div>
      <p>{tr(`上屏 ${current.shown} 次，${current.deepRate.n} 次反馈有效。— 表示缺少观测。`,
        `${current.shown} views with ${current.deepRate.n} usable outcomes. — means no measurement.`)}
        {current.latestPolicy && <> {tr("最近记录的策略", "Last logged policy")} {current.latestPolicy}</>}</p>
      {alerts.length > 0 && <p><strong>{tr("本周需留意", "Watch this week")}</strong> · {alerts.join(" · ")}</p>}
      <Details key={String(weekly)} current={current} previous={previous} days={weekly ? undefined : report.days} />
    </div>
  );
}

function LocalReport() {
  const [report, setReport] = useState<EvalReport>();
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    readExposures(signal, 0).then(rows => {
      if (!signal.aborted) setReport(buildEvalReport(rows, readSwipeSamples(signal)));
    }).catch(() => {
      if (!signal.aborted) setFailed(true);
    });
    const midnight = new Date();
    midnight.setHours(24,0,0,0);
    const timer = window.setTimeout(() => setRefresh(v => v + 1), +midnight - Date.now() + 100);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [refresh]);
  if (failed) return (
    <div role="status">{tr("本机统计暂时不可用。", "Local stats are unavailable. ")}
      <button type="button" onClick={() => setRefresh(n => n + 1)}>{tr("重试", "Retry")}</button>
    </div>
  );
  if (!report) return <span role="status">{tr("正在汇总本机记录…", "Reading local history…")}</span>;
  return <ReportView report={report} />;
}

export function ExposurePanel({ privateMode }: { privateMode: boolean }) {
  return (
    <section className="settings-card exposure-panel" data-exposure-panel="" aria-label={tr("本机运行状况", "On-device performance")}>
      {privateMode
        ? <span data-exposure-private="">{tr("隐私模式下已暂停本机统计。", "On-device stats are paused in private mode.")}</span>
        : <LocalReport />}
    </section>
  );
}
