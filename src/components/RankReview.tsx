import { useLayoutEffect, useRef, useState } from "react";
import { tr } from "../en/tr";
import type { RankSummary } from "../lib/rankingClient";
import "./RankReview.css";

type Action = "status" | "train" | "discard";
const minimumPairs = 50;

function validSummary(s: RankSummary) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const rate = (n: number | null) => n === null || (Number.isFinite(n) && n >= 0 && n <= 1);
  const interval = s.lower !== null && s.upper !== null && Number.isFinite(s.lower) &&
    Number.isFinite(s.upper) && s.lower >= -1 && s.upper <= 1 && s.lower <= s.upper;
  return count(s.samples) && count(s.train) && count(s.holdout) &&
    typeof s.trained === "boolean" && typeof s.eligible === "boolean" && rate(s.baseline) && rate(s.accuracy) &&
    ((s.lower === null && s.upper === null) ||
      (interval && s.trained && s.holdout > 0 && s.baseline !== null && s.accuracy !== null)) &&
    (!s.eligible || (interval && s.lower !== null && s.lower > 0));
}

function percent(n: number | null) {
  return n === null ? "—" : rounded(n) + "%";
}

function rounded(n: number) {
  const value = n * 100;
  // Preserve the sign of a narrow improvement instead of showing a zero bound.
  return Math.abs(value) < 0.01 ? Number(value.toPrecision(2)) : Number(value.toFixed(2));
}

function intervalText({ lower, upper }: RankSummary) {
  if (lower === null || upper === null) return "—";
  const points = (n: number) => (n > 0 ? "+" : "") + rounded(n);
  return points(lower) + " " + tr("至", "to") + " " + points(upper) + " " + tr("个百分点", "percentage points");
}

function Metrics({ data }: { data: RankSummary }) {
  const rows = [
    ["samples", tr("浏览样本", "Browsing samples"), data.samples],
    ["train", tr("训练对", "Training pairs"), data.train],
    ["holdout", tr("留出评测对", "Held-out pairs"), data.holdout],
    ["baseline", tr("基线准确率", "Baseline accuracy"), percent(data.baseline)],
    ["accuracy", tr("候选准确率", "Candidate accuracy"), percent(data.accuracy)],
    ["interval", tr("准确率差值的 95% 置信区间", "95% confidence interval for the accuracy difference"), intervalText(data)]
  ] as const;
  return (
    <>
      <dl className="rank-review__metrics">
        {rows.map(([key, label, value]) => (
          <div key={key}><dt>{label}</dt><dd data-rank-metric={key}>{value}</dd></div>
        ))}
      </dl>
      {data.trained && (
        <p className="rank-review__result" role="status">
          {data.eligible ? (
            <span data-rank-eligible>
              {tr("离线评测通过。候选相对基线的成对准确率差值区间下界大于零。",
                "Passed offline evaluation. The lower bound of the candidate’s pairwise accuracy gain is positive.")}
            </span>
          ) : data.lower === null
            ? tr("已生成离线候选，暂时缺少足够的留出评测数据。",
              "An offline candidate exists. There is not enough held-out evidence yet.")
            : tr("离线评测未通过，尚无充分证据表明候选优于基线。",
              "The offline evaluation did not establish an improvement over the baseline.")}
        </p>
      )}
    </>
  );
}

function ReviewControls() {
  const [summary, setSummary] = useState<RankSummary>();
  const [busy, setBusy] = useState<Action>();
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState<"error" | "unavailable" | "removed" | "insufficient">();
  const pending = useRef<object>();

  async function run(action: Action) {
    if (pending.current || (action === "train" && (!summary || summary.trained || summary.train < minimumPairs)) ||
        (action === "discard" && (!summary?.trained || !confirm))) return;
    const ticket = {};
    pending.current = ticket;
    setBusy(action);
    setNotice(undefined);
    setConfirm(false);
    try {
      const value = await window.playmateDesktop?.ranking?.(action);
      if (pending.current !== ticket) return;
      if (value == null) {
        setSummary(undefined);
        setNotice("unavailable");
        return;
      }
      if (!validSummary(value)) throw Error();
      setSummary(value);
      if (action === "discard" && !value.trained) setNotice("removed");
      if (action === "train" && !value.trained) setNotice("insufficient");
    } catch {
      if (pending.current !== ticket) return;
      setSummary(undefined);
      setNotice("error");
    } finally {
      if (pending.current === ticket) {
        pending.current = undefined;
        setBusy(undefined);
      }
    }
  }

  useLayoutEffect(() => {
    void run("status");
    return () => { pending.current = undefined; };
  }, []);

  return (
    <div className="rank-review__body">
      <p>{tr("手动开始后，仅在本机空闲时使用 CPU 训练。线上重排保持关闭，当前推荐不受影响。",
        "Training starts only on request and uses this device’s CPU while idle. Online reranking stays off. Recommendations are unchanged.")}</p>
      {summary && (
        <>
          <Metrics data={summary} />
          {summary.train < minimumPairs ? (
            <p>{tr("至少需要 50 对训练样本，还差", "At least 50 training pairs are required.")}
              {" "}{minimumPairs - summary.train} {tr("对。", "more needed.")}</p>
          ) : (
            <p>{tr("留出对只用于比较候选与基线的成对准确率，不参与训练。",
              "Held-out pairs are reserved for comparing the candidate with the baseline. They are excluded from training.")}</p>
          )}
        </>
      )}
      {busy && (
        <p role="status">{busy === "train" ? tr("正在离线训练和评测…", "Training and evaluating offline…")
          : busy === "discard" ? tr("正在移除候选…", "Removing candidate…")
            : tr("正在读取本机评测结果…", "Reading local evaluation…")}</p>
      )}
      {notice === "unavailable" && (
        <p role="status" data-rank-unavailable>
          {tr("当前无法完成操作。请检查学习授权，待设备空闲后刷新。",
            "Unavailable right now. Check learning permission and refresh when your device is idle.")}
        </p>
      )}
      {notice === "insufficient" && (
        <p role="status" data-rank-insufficient>
          {tr("本次未生成候选。请刷新训练对数量，稍后重试。",
            "No candidate was produced. Refresh the training pair count and try again later.")}
        </p>
      )}
      {notice === "error" && (
        <p className="learning-settings__notice" role="alert">
          {tr("无法读取有效的评测结果，请刷新重试。", "Could not read a valid evaluation. Refresh to retry.")}
        </p>
      )}
      {notice === "removed" && <p role="status">{tr("已移除离线候选，保留源样本。", "Offline candidate removed. Source samples were kept.")}</p>}
      {confirm ? (
        <div className="learning-settings__confirm">
          <p>{tr("移除本机的离线候选？将保留原始浏览样本，之后可重新训练。",
            "Remove the offline candidate? The original samples will be kept for future training.")}</p>
          <div className="learning-settings__actions">
            <button className="settings-btn" type="button" data-rank-action="cancel" onClick={() => setConfirm(false)}>
              {tr("取消", "Cancel")}
            </button>
            <button className="settings-btn settings-btn--danger" type="button" data-rank-action="confirm"
              onClick={() => void run("discard")}>{tr("确认移除", "Confirm removal")}</button>
          </div>
        </div>
      ) : (
        <div className="learning-settings__actions">
          {summary && (
            <button className="settings-btn settings-btn--primary" type="button" data-rank-action="train"
              disabled={!!busy || summary.trained || summary.train < minimumPairs} onClick={() => void run("train")}>
              {summary.trained ? tr("已训练", "Already trained") : tr("开始离线训练", "Train offline")}
            </button>
          )}
          <button className="settings-btn" type="button" data-rank-action="status"
            disabled={!!busy} onClick={() => void run("status")}>{tr("刷新", "Refresh")}</button>
          {summary?.trained && (
            <button className="settings-btn" type="button" data-rank-action="discard" disabled={!!busy}
              onClick={() => setConfirm(true)}>{tr("移除离线候选", "Remove candidate")}</button>
          )}
        </div>
      )}
    </div>
  );
}

export function RankReview() {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="rank-review" onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary data-rank-review>{tr("离线排序评测", "Offline ranking review")}</summary>
      {expanded && <ReviewControls />}
    </details>
  );
}
