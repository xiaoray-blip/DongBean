import { useMemo, useState } from "react";
import { writeDragPayload } from "../DynamicLayout";
import { compareTwoPapers } from "../engineGateway";
import { SEED_PAPERS, type ComponentInstance, type PaperDocument } from "../protocol";
import type { PlatformActionCallbacks } from "./contracts";

type Actions = Pick<PlatformActionCallbacks,
  "liveBus" | "onRecordDemoStep" | "onSelectFormulaOrText" | "onUpdateComponentConfig">;

export default function PaperReaderView({
  instance,
  cb
}: {
  instance: ComponentInstance;
  cb: Actions;
}) {
  const customText = typeof instance.config.customText === "string" ? instance.config.customText : "";
  const activePaperId = String(instance.config.paperId || SEED_PAPERS[0].id);
  const paper: PaperDocument =
    SEED_PAPERS.find((p) => p.id === activePaperId) || SEED_PAPERS[0];
  const otherPaper = SEED_PAPERS.find((p) => p.id !== paper.id) || SEED_PAPERS[1];

  const [comparisonMode, setComparisonMode] = useState<
    "methods" | "metrics" | "citations" | "project" | null
  >((instance.config.compareMode as any) || null);
  const [dropPromptOpen, setDropPromptOpen] = useState(false);

  const highlight =
    cb.liveBus.highlightedAnchor?.componentId === instance.id
      ? cb.liveBus.highlightedAnchor
      : null;

  const comparison = useMemo(
    () => (!customText && comparisonMode ? compareTwoPapers(SEED_PAPERS[0], SEED_PAPERS[1], comparisonMode) : null),
    [comparisonMode, customText]
  );

  return (
    <article
      className="pf-paper-reader"
      onMouseUp={(e) => {
        const sel = window.getSelection()?.toString().trim() || "";
        if (sel.length >= 2) {
          cb.onSelectFormulaOrText({
            rect: { x: e.clientX, y: e.clientY },
            selectedText: sel.slice(0, 360),
            sourceComponentId: instance.id
          });
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        try {
          const raw = e.dataTransfer.getData("application/x-dongbean-payload");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (!customText && parsed?.kind === "paper" && parsed.data?.paperId === otherPaper.id) {
              e.preventDefault();
              e.stopPropagation();
              setDropPromptOpen(true);
            }
          }
        } catch {
          /* Handled by outer slot */
        }
      }}
    >
      <header className="pf-pane-header">
        <div className="pf-paper-pills">
          {customText && <strong className="pf-pane-title">本机文档</strong>}
          {!customText && SEED_PAPERS.map((p) => (
            <button
              key={p.id}
              type="button"
              draggable
              onDragStart={(e) =>
                writeDragPayload(e, {
                  kind: "paper",
                  sourceId: instance.id,
                  title: p.title,
                  data: { paperId: p.id }
                })
              }
              onClick={() => {
                setComparisonMode(null);
                cb.onUpdateComponentConfig(instance.id, { paperId: p.id, customText: "" });
              }}
              className={"pf-paper-pill" + (!customText && p.id === paper.id ? " active" : "")}
              title="点击切换阅读，或拖到另一份资料上对比方法、数据或引用"
            >
              {p.id === "paper-demo-a" ? "资料 A · 分组整理" : "资料 B · 逐张整理"}
            </button>
          ))}
        </div>
      </header>

      {dropPromptOpen && (
        <div className="pf-collision-menu" role="dialog" aria-label="资料拖动操作">
          <div className="pf-collision-head">
              <strong>{paper.title.slice(0, 14)} ⇄ {otherPaper.title.slice(0, 14)}</strong>
            <button type="button" onClick={() => setDropPromptOpen(false)}>
              ×
            </button>
          </div>
          <div className="pf-collision-actions">
            <button
              type="button"
              onClick={() => {
                setComparisonMode("methods");
                setDropPromptOpen(false);
                cb.onRecordDemoStep("对比资料方法", instance.id, instance.title, "对比两份资料中的步骤");
              }}
            >
              对比整理方法
            </button>
            <button
              type="button"
              onClick={() => {
                setComparisonMode("metrics");
                setDropPromptOpen(false);
                cb.onRecordDemoStep("对比实验数据", instance.id, instance.title, "核对用时和整理速度");
              }}
            >
              对比实验数据
            </button>
            <button
              type="button"
              onClick={() => {
                setComparisonMode("citations");
                setDropPromptOpen(false);
              }}
            >
              整理共同引用
            </button>
            <button
              type="button"
              onClick={() => {
                setComparisonMode("project");
                setDropPromptOpen(false);
              }}
            >
              预览对比表
            </button>
          </div>
        </div>
      )}

      <div className="pf-paper-scroll">
        {comparison && (
          <section className="pf-paper-compare-box">
            <div className="pf-row-between">
              <strong>{comparison.heading}</strong>
              <button type="button" className="pf-text-btn" onClick={() => setComparisonMode(null)}>
                收起对比
              </button>
            </div>
            <table className="pf-clean-table">
              <thead>
                <tr>
                  {comparison.rows[0].map((h, i) => (
                    <th key={i}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comparison.rows.slice(1).map((r, ri) => (
                  <tr key={ri}>
                    {r.map((cell, ci) => (
                      <td key={ci}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="pf-compare-conclusion">{comparison.conclusion}</p>
          </section>
        )}

        {customText ? (
          <div className="pf-custom-doc">
            <h2>{instance.title}</h2>
            <pre className="pf-doc-pre">{customText}</pre>
          </div>
        ) : (
          <>
            <h2 className="pf-paper-title">{paper.title}</h2>
            <p className="pf-paper-meta">
              内置教学示例 · 作者、文献和性能数据均为演示内容
            </p>
            <p className="pf-paper-abstract">{paper.abstract}</p>

            {paper.sections.map((sec) => {
              const isPointed = highlight?.sectionId === sec.id;
              return (
                <section
                  key={sec.id}
                  className={"pf-paper-sec" + (isPointed ? " is-pointed" : "")}
                >
                  <h3>{sec.heading}</h3>
                  {isPointed && highlight && (
                    <div className="pf-bean-pointer-note">
                      <span>咚豆指向此处：</span>
                      {highlight.note}
                    </div>
                  )}
                  {sec.paragraphs.map((p, idx) => (
                    <p key={idx}>{p}</p>
                  ))}
                  {sec.formula && (
                    <div
                      className="pf-formula-block"
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.currentTarget.click();
                        }
                      }}
                      title="点击或选中公式：可解释、推导、生成计算程序、代入实验数据或绘制函数曲线"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        cb.onSelectFormulaOrText({
                          rect: { x: rect.left + 24, y: rect.bottom + 6 },
                          formula: sec.formula,
                          selectedText: sec.formula!.latexText,
                          sourceComponentId: instance.id
                        });
                      }}
                    >
                      <code className="pf-formula-math">{sec.formula.latexText}</code>
                      <span className="pf-formula-hint">验算 ↗</span>
                    </div>
                  )}
                </section>
              );
            })}
          </>
        )}
      </div>
    </article>
  );
}
