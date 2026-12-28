import { useId, useLayoutEffect, useRef, useState } from "react";
import { tr } from "../en/tr";
import {
  confirmQuestion, knowledgeReport, monthlyQuestions, queryKnowledge,
  type KnowledgeChunk, type KnowledgeQuestion, type KnowledgeReport
} from "../lib/knowledgeClient";
import "./LocalKnowledge.css";

type Props = { onClose: () => void; onOpen: (url: string, title: string) => void };
type SourceData = Pick<KnowledgeChunk, "id" | "url" | "title">;
type View = "find" | "review" | "unavailable";

function validSource(item: SourceData) {
  if (!item || typeof item.id !== "string" || !item.id ||
      typeof item.title !== "string" || !item.title.trim() || typeof item.url !== "string") return false;
  try {
    const url = new URL(item.url);
    return url.protocol === "https:" && url.href === item.url && !url.port &&
      !url.username && !url.password && !/[?#]/.test(item.url);
  } catch { return false; }
}

function validReport(report: KnowledgeReport) {
  return Number.isSafeInteger(report.hits) && Number.isSafeInteger(report.total) &&
    report.hits >= 0 && report.hits <= report.total &&
    (report.total === 0 ? report.recall === null :
      Number.isFinite(report.recall) && report.recall !== null && report.recall >= 0 && report.recall <= 1);
}

function Source({ item, onOpen }: { item: SourceData; onOpen: Props["onOpen"] }) {
  return (
    <button type="button" className="lk-source" data-knowledge-action="source"
      title={tr("打开原网页", "Open source page")} onClick={() => onOpen(item.url, item.title)}>
      <strong dir="auto">{item.title}</strong>
      <span dir="ltr">{item.url}</span>
      <span aria-hidden="true">↗</span>
    </button>
  );
}

function Recall({ report }: { report: KnowledgeReport }) {
  const { hits, total, recall } = report;
  return (
    <div className="lk-report" role="status">
      <strong>{tr("本月召回率", "Monthly recall")} · R@5</strong>
      <b>{recall === null ? "—" : Number((recall * 100).toFixed(1)) + "%"}</b>
      <span>{total
        ? tr("已确认的 " + total + " 题中，有 " + hits + " 题的正确来源出现在前五条结果里。",
          "The correct source appeared in the first five results for " + hits + " of " + total + " confirmed questions.")
        : tr("确认首道题后即可查看召回率。", "Confirm a question to see your recall score.")}</span>
    </div>
  );
}

// Drafts and excerpts live only for the current view. The sole write is an
// explicit confirmation. A result can only update the view that requested it.
export function LocalKnowledge({ onOpen, onClose }: Props) {
  const [view, setView] = useState<View>("find");
  const [draft, setDraft] = useState("");
  const [results, setResults] = useState<KnowledgeChunk[]>();
  const [review, setReview] = useState<{ items: KnowledgeQuestion[]; index: number; report: KnowledgeReport }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const ticket = useRef(0);
  const hint = useId();
  useLayoutEffect(() => () => { ticket.current++; }, []);

  function reset(next: View) {
    ticket.current++;
    setView(next);
    setDraft("");
    setResults(undefined);
    setReview(undefined);
    setError(false);
    setBusy(false);
  }

  async function run<T>(read: () => Promise<T | null>, accept: (result: T) => void) {
    const current = ++ticket.current;
    setBusy(true);
    setError(false);
    try {
      const result = await read();
      if (ticket.current !== current) return;
      if (result === null) reset("unavailable");
      else accept(result);
    } catch {
      if (ticket.current === current) setError(true);
    } finally {
      if (ticket.current === current) setBusy(false);
    }
  }

  const canSearch = !!draft.trim() && draft.length <= 300 && !busy;
  function search() {
    if (!canSearch) return;
    setResults(undefined);
    void run(() => queryKnowledge(draft.trim()), items => {
      if (!Array.isArray(items) || !items.every(item => validSource(item) &&
          typeof item.text === "string" && item.text.trim() && Number.isFinite(item.score))) throw Error();
      setResults(items);
    });
  }

  function beginReview() {
    reset("review");
    void run(knowledgeReport, report => {
      if (!validReport(report)) throw Error();
      void run(monthlyQuestions, items => {
        if (!Array.isArray(items) || !items.every(item => validSource(item) &&
            typeof item.question === "string")) throw Error();
        setReview({ items, index: 0, report });
        setDraft(items[0]?.question ?? "");
      });
    });
  }

  const current = review?.items[review.index];
  // Same exclusions as the IPC boundary, so users can fix a draft in place.
  const sensitive = !!current && /[\u0000-\u001f<>@]|https?:|[a-z0-9+/_-]{24,}|(?:\d[\s().+-]*){7}/i
    .test(draft.trim().normalize("NFKC"));
  const canConfirm = !!current && draft.trim().length >= 3 && draft.length <= 180 && !sensitive && !busy;
  function advance(report: KnowledgeReport) {
    if (!review || !validReport(report)) throw Error();
    const index = review.index + 1;
    setReview({ items: review.items, report, index });
    setDraft(review.items[index]?.question ?? "");
    setError(false);
  }
  function confirm() {
    if (current && canConfirm) void run(() => confirmQuestion(current.id, draft.trim()), advance);
  }

  return (
    <section className="local-knowledge" aria-label={tr("本地知识库", "Local knowledge")}>
      <div className="lk-bar">
        <button type="button" data-knowledge-action="back" aria-label={tr("返回资料", "Back to resources")}
          onClick={() => { ticket.current++; onClose(); }}>←</button>
        <h3>{tr("本地知识库", "Local knowledge")}</h3>
      </div>
      {view === "unavailable" ? (
        <p className="lk-note" role="status" data-knowledge-unavailable>
          {tr("知识库暂不可用。请稍后重试，或在设置中检查学习授权。",
            "Local knowledge is unavailable. Try again later or check learning permission in Settings.")}
        </p>
      ) : (
        <>
          <div className="lk-switch">
            <button type="button" aria-pressed={view === "find"} data-knowledge-action="find"
              onClick={() => { if (view !== "find") reset("find"); }}>{tr("查找资料", "Search")}</button>
            <button type="button" aria-pressed={view === "review"} data-knowledge-action="review"
              onClick={() => { if (view !== "review") beginReview(); }}>{tr("月度评测", "Monthly review")}</button>
          </div>
          <div className="lk-content" key={view}>
            {view === "find" ? (
              <>
                <form className="lk-search" autoComplete="off" onSubmit={e => { e.preventDefault(); search(); }}>
                  <input type="search" aria-label={tr("搜索本地资料", "Search local sources")} autoFocus
                    placeholder={tr("输入关键词或问题", "Keyword or question")} maxLength={300}
                    spellCheck={false} autoComplete="off" value={draft}
                    onChange={e => {
                      ticket.current++;
                      setDraft(e.target.value);
                      setBusy(false);
                      setError(false);
                      setResults(undefined);
                    }} />
                  <button type="submit" className="lk-primary" disabled={!canSearch} data-knowledge-action="search">
                    {tr("查找", "Find")}
                  </button>
                </form>
                <p className="lk-muted">{tr("仅在本机查找。搜索内容不会发送给模型，也不会写入对话记录。",
                  "Search stays on this device. Your query is kept out of chat history and never sent to a model.")}</p>
                {results && (results.length === 0 ? (
                  <p className="lk-note" role="status" data-knowledge-empty>
                    {tr("未找到相关资料。试试更短的关键词，或等本机收录更多公开文章。",
                      "No matching sources. Try fewer words or wait for more public articles to be saved.")}
                  </p>
                ) : (
                  <>
                    <h4 role="status">{tr("原文摘录", "Source excerpts")} · {results.length}</h4>
                    {results.map((item,i) => (
                      <article className="lk-entry" key={item.id + "-" + i}>
                        <Source item={item} onOpen={onOpen} />
                        <blockquote dir="auto">{item.text}</blockquote>
                      </article>
                    ))}
                  </>
                ))}
              </>
            ) : review && (
              <>
                <Recall report={review.report} />
                {current ? (
                  <>
                    <h4>{tr("本月待确认", "This month")} · {review.index + 1} / {review.items.length}</h4>
                    <Source item={current} onOpen={onOpen} />
                    <label className="lk-question">
                      {tr("原文能回答这个问题吗？", "Can this source answer the question?")}
                      <textarea rows={3} maxLength={180} spellCheck={false} autoComplete="off" disabled={busy}
                        aria-describedby={hint} aria-invalid={sensitive} value={draft} onChange={e => { setDraft(e.target.value); setError(false); }} />
                    </label>
                    <p className="lk-muted" id={hint}>
                      {tr("可以修改题目。确认后题目和来源将保存在本机评测集。请勿输入个人信息。",
                        "Edit if needed. Confirming saves the question and source on this device for evaluation. Leave out personal information.")}
                      {" "}{tr("限 3～180 字", "3–180 characters")} · {draft.length}/180
                    </p>
                    {sensitive && <p role="alert" data-knowledge-sensitive>
                      {tr("请删除联系方式、网址、长串字符、尖括号或换行后再确认。",
                        "Remove contact details, URLs, long codes, angle brackets or line breaks before confirming.")}
                    </p>}
                    <div className="lk-actions">
                      <button type="button" data-knowledge-action="skip" disabled={busy}
                        onClick={() => advance(review.report)}>{tr("本次跳过", "Skip for now")}</button>
                      <button type="button" className="lk-primary" data-knowledge-action="confirm" disabled={!canConfirm}
                        onClick={confirm}>{tr("确认并保存", "Confirm and save")}</button>
                    </div>
                  </>
                ) : (
                  <p className="lk-note" role="status" data-knowledge-empty>
                    {review.items.length ? tr("本次评测结束。跳过的题目未保存。", "Review complete. Skipped questions were not saved.")
                      : tr("本月暂无待确认的题目。", "No questions to review this month.")}
                  </p>
                )}
              </>
            )}
            {busy && <p className="lk-muted" role="status">{tr("正在处理…", "Working…")}</p>}
            {error && <div role="alert">
              <p>{tr("操作未完成，请检查输入或稍后重试。", "Could not complete this request. Check your input or try again.")}</p>
              {view === "review" && !review && (
                <button type="button" data-knowledge-action="retry" onClick={beginReview}>{tr("重试", "Retry")}</button>
              )}
            </div>}
          </div>
        </>
      )}
    </section>
  );
}
