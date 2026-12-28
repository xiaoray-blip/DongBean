import { useMemo, useState } from "react";
import { replayIssue, stepIssue } from "./workflow";
import type {
  DemonstratedStep,
  EnvironmentSpec,
  PaperFormula,
  PersonalWorkflow
} from "./protocol";

/* ==================== 1. 选择即交互浮层 (SelectionPopover) ==================== */
export function SelectionInteractionPopover({
  selection,
  onClose,
  onSpawnCodeFromFormula,
  onAskCompanion
}: {
  selection: {
    rect: { x: number; y: number };
    formula?: PaperFormula;
    selectedText: string;
    sourceComponentId: string;
  };
  onClose: () => void;
  onSpawnCodeFromFormula: (title: string, pythonOrJsCode: string) => void;
  onAskCompanion: (question: string, contextText: string) => void;
}) {
  const f = selection.formula;
  const [activeTab, setActiveTab] = useState<
    "menu" | "explain" | "derive" | "substitute" | "plot" | "compare"
  >("menu");

  const [vars, setVars] = useState<Record<string, number>>(() => {
    if (!f) return {};
    return Object.fromEntries(f.variables.map((v) => [v.symbol, v.defaultValue]));
  });

  const liveResult = useMemo(() => (f ? f.evaluate(vars) : 0), [f, vars]);

  const plotPoints = useMemo(() => {
    if (!f || f.variables.length === 0) return [];
    const primary = f.variables[0];
    const pts: Array<{ xVal: number; yVal: number }> = [];
    const steps = 18;
    for (let i = 0; i <= steps; i++) {
      const xVal = primary.min + ((primary.max - primary.min) * i) / steps;
      const yVal = f.evaluate({ ...vars, [primary.symbol]: xVal });
      pts.push({ xVal: Number(xVal.toFixed(2)), yVal });
    }
    return pts;
  }, [f, vars]);

  const left = Math.max(16, Math.min(window.innerWidth - 420, selection.rect.x));
  const top = Math.max(16, Math.min(window.innerHeight - 310, selection.rect.y + 8));

  return (
    <div
      className="pf-selection-popover"
      style={{ left, top }}
      role="dialog"
      aria-label="选择即交互能力浮层"
    >
      <div className="pf-sel-head">
        <code>{f ? f.latexText : selection.selectedText.slice(0, 38)}</code>
        <button type="button" onClick={onClose} aria-label="关闭选区操作">
          ×
        </button>
      </div>

      {f ? (
        <>
          <div className="pf-sel-pills">
            <button
              type="button"
              className={activeTab === "explain" ? "active" : ""}
              onClick={() => setActiveTab("explain")}
            >
              解释公式
            </button>
            <button
              type="button"
              className={activeTab === "derive" ? "active" : ""}
              onClick={() => setActiveTab("derive")}
            >
              推导公式
            </button>
            <button
              type="button"
              onClick={() => {
                const jsRunner = [
                  `// 由示例公式 ${f.latexText} 自动生成的可运行计算脚本`,
                  ...f.variables.map((v) => `const ${v.symbol} = ${vars[v.symbol] ?? v.defaultValue}; // ${v.label} (${v.unit})`),
                  `const result = ${f.plainExpr};`,
                  `module.exports = { formula: "${f.latexText}", value: Number(result.toFixed(4)), unit: "${f.unit}" };`
                ].join("\n");
                onSpawnCodeFromFormula(`公式验算 · ${f.id}`, jsRunner);
                onClose();
              }}
            >
              编写计算程序
            </button>
            <button
              type="button"
              className={activeTab === "substitute" ? "active" : ""}
              onClick={() => setActiveTab("substitute")}
            >
              代入实验数据
            </button>
            <button
              type="button"
              className={activeTab === "plot" ? "active" : ""}
              onClick={() => setActiveTab("plot")}
            >
              绘制函数图像
            </button>
            <button
              type="button"
              className={activeTab === "compare" ? "active" : ""}
              onClick={() => setActiveTab("compare")}
            >
              对比示例方案
            </button>
          </div>

          {activeTab === "explain" && <p className="pf-sel-detail">{f.meaning}</p>}
          {activeTab === "derive" && <p className="pf-sel-detail">{f.derivation}</p>}
          {activeTab === "compare" && (
            <p className="pf-sel-detail">
              {f.id === "duration" ? "按示例初始值，分组整理需 25 分钟，逐张整理需 30 分钟。可调整数量和准备时间，观察哪种方式更快。" : "两种方案的照片数量和平均大小相同，初始估算均为 480 MB。"}
            </p>
          )}

          {activeTab === "substitute" && (
            <div className="pf-sel-sliders">
              {f.variables.map((v) => (
                <label key={v.symbol}>
                  <span>
                    {v.label} ({v.symbol}): <b>{vars[v.symbol]}</b> {v.unit}
                  </span>
                  <input
                    type="range"
                    min={v.min}
                    max={v.max}
                    step={v.step}
                    value={vars[v.symbol]}
                    onChange={(e) =>
                      setVars((prev) => ({ ...prev, [v.symbol]: Number(e.target.value) }))
                    }
                  />
                </label>
              ))}
              <div className="pf-sel-eval-res">
                试算结果 <strong>{liveResult} {f.unit}</strong>
              </div>
            </div>
          )}

          {activeTab === "plot" && plotPoints.length > 1 && (
            <div className="pf-sel-plot">
              <FormulaCurveSvg points={plotPoints} unit={f.unit} xSymbol={f.variables[0].symbol} />
            </div>
          )}
        </>
      ) : (
        <div className="pf-sel-pills">
          <button
            type="button"
            onClick={() => {
              onAskCompanion(`请结合上下文解释这段内容：${selection.selectedText}`, selection.selectedText);
              onClose();
            }}
          >
            让咚豆解释此段
          </button>
          <button
            type="button"
            onClick={() => {
              onAskCompanion(`核对这段论述中的数值与实验条件：${selection.selectedText}`, selection.selectedText);
              onClose();
            }}
          >
            核对实验数据与条件
          </button>
        </div>
      )}
    </div>
  );
}

function FormulaCurveSvg({
  points,
  unit,
  xSymbol
}: {
  points: Array<{ xVal: number; yVal: number }>;
  unit: string;
  xSymbol: string;
}) {
  const ys = points.map((p) => p.yVal);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanY = Math.max(0.001, maxY - minY);

  const poly = points
    .map((pt, i) => {
      const x = 28 + (i * 310) / Math.max(1, points.length - 1);
      const y = 104 - ((pt.yVal - minY) / spanY) * 82;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox="0 0 360 124" className="pf-formula-svg">
      <line x1="28" y1="104" x2="342" y2="104" stroke="currentColor" strokeOpacity="0.2" />
      <polyline fill="none" stroke="var(--pf-accent)" strokeWidth="2.2" points={poly} />
      <text x="28" y="14" className="pf-chart-lbl">
        峰值 {maxY.toFixed(2)} {unit}
      </text>
      <text x="338" y="118" textAnchor="end" className="pf-chart-lbl">
        自变量 {xSymbol}: {points[0].xVal} → {points[points.length - 1].xVal}
      </text>
    </svg>
  );
}

/* ==================== 2. 演示即教学录制与工作流检查条 (DemonstrationBar) ==================== */
function RecordedSteps({ steps }: { steps: DemonstratedStep[] }) {
  return (
    <ol style={{ margin: "6px 0", paddingInlineStart: 24, lineHeight: 1.75, overflowWrap: "anywhere" }}>
      {steps.map((step, i) => {
        const issue = stepIssue(step);
        return (
          <li key={step.id + "-" + i}>
            <strong>{step.verb}</strong> · {step.targetTitle} · {issue ? "仅查看（" + issue + "）" : "可执行"}
            <div className="pf-muted-tag">{step.detail}</div>
          </li>
        );
      })}
    </ol>
  );
}

export function DemonstrationTeachingBar({
  recording,
  steps,
  savedWorkflows,
  onToggleRecording,
  onCompileWorkflow,
  onClearSteps,
  onReplayWorkflow
}: {
  recording: boolean;
  steps: DemonstratedStep[];
  savedWorkflows: PersonalWorkflow[];
  onToggleRecording: () => void;
  onCompileWorkflow: (name: string) => void;
  onClearSteps: () => void;
  onReplayWorkflow: (wf: PersonalWorkflow) => void;
}) {
  const [wfName, setWfName] = useState("参数调整与仿真记录流程");
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const selected = savedWorkflows.find(wf => wf.id === inspectId);
  const issue = selected && replayIssue(selected.steps);

  async function execute(wf: PersonalWorkflow) {
    if (runningId || replayIssue(wf.steps)) return;
    setRunningId(wf.id);
    try {
      await onReplayWorkflow(wf);
    } finally {
      setRunningId(null);
    }
  }

  if (!recording && steps.length === 0 && savedWorkflows.length === 0) return null;

  return (
    <aside className="pf-demo-ribbon" aria-label="演示即教学工作流栏"
      style={{ maxHeight: "34vh", overflowY: "auto" }}>
      {(recording || steps.length > 0) && (
        <div className="pf-demo-live">
          {recording && <span className="pf-rec-dot" />}
          <strong>{recording ? "正在记录示范" : "示范已暂停"}</strong>
          {steps.length === 0 ? (
            <span className="pf-demo-chain">试试修改参数 → 运行仿真 → 记入实验表</span>
          ) : (
            <details>
              <summary className="pf-demo-chain" style={{ cursor: "pointer" }}>
                回看 {steps.length} 步 · {steps[steps.length - 1].verb}
              </summary>
              <RecordedSteps steps={steps} />
            </details>
          )}
          {steps.length >= 2 && (
            <>
              <input
                className="pf-demo-name-input"
                value={wfName}
                onChange={(e) => setWfName(e.target.value)}
                aria-label="工作流名称"
              />
              <button
                type="button"
                className="pf-btn-primary"
                onClick={() => onCompileWorkflow(wfName)}
              >
                {replayIssue(steps) ? "保存为示范记录" : "整理为可检查工作流"}
              </button>
            </>
          )}
          <button type="button" className="pf-text-btn" onClick={onClearSteps}>
            清空
          </button>
          <button type="button" className="pf-text-btn" onClick={onToggleRecording}>
            {recording ? "结束示范" : "继续示范"}
          </button>
        </div>
      )}
      {!recording && savedWorkflows.length > 0 && (
        <>
          <div className="pf-demo-saved">
            <span>本次示范</span>
            {savedWorkflows.map((wf) => (
              <div key={wf.id} className="pf-wf-pill">
                <span>{wf.name} · {replayIssue(wf.steps) ? "仅查看" : "可执行"}</span>
                <button type="button" aria-expanded={selected === wf}
                  onClick={() => setInspectId(selected === wf ? null : wf.id)}>
                  {selected === wf ? "收起" : `回看 ${wf.steps.length} 步`}
                </button>
              </div>
            ))}
          </div>
          {selected && (
            <section aria-label="示范步骤">
              <RecordedSteps steps={selected.steps} />
              {issue ? (
                <p>{issue}。整段示范仅供回看，不会执行。</p>
              ) : (
                <div className="pf-row-gap" style={{ flexWrap: "wrap" }}>
                  <span>使用当前工作区的代码、数据和工具，按录制的输入重新计算。保存步骤会将新结果记入实验表。</span>
                  <button type="button" className="pf-btn-primary" disabled={runningId !== null}
                    onClick={() => void execute(selected)}>
                    {runningId === selected.id ? "正在执行…" : "执行工作流"}
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </aside>
  );
}

/* ==================== 3. 界面生成引擎：多方案实时刷动预览栏 (ProposalDeckBar) ==================== */
export function ProposalSwipeBanner({
  proposals,
  activeIndex,
  synthesizing,
  onSelectIndex,
  onCustomizeSlotWithTool,
  onAdoptProposalForTrial,
  onCancelProposals
}: {
  proposals: EnvironmentSpec[];
  activeIndex: number;
  synthesizing: boolean;
  onSelectIndex: (idx: number) => void;
  onCustomizeSlotWithTool: (wishText: string) => void;
  onAdoptProposalForTrial: () => void;
  onCancelProposals: () => void;
}) {
  const [slotWish, setSlotWish] = useState("把右下角换成一个用时对比计算器");
  if (proposals.length === 0) return null;
  const current = proposals[activeIndex] || proposals[0];

  return (
    <section className="pf-proposal-banner" aria-label="界面生成引擎多方案刷动体验">
      <div className="pf-prop-top">
        <div className="pf-row-gap">
          <span className="pf-prop-tag">界面生成引擎 · 刷动真机预览</span>
          <button
            type="button"
            className="pf-swipe-arrow"
            onClick={() => onSelectIndex((activeIndex - 1 + proposals.length) % proposals.length)}
          >
            ‹
          </button>
          <strong>{current.name}</strong>
          <div className="pf-swipe-dots">
            {proposals.map((p, i) => (
              <button
                key={p.id}
                type="button"
                className={"pf-dot" + (i === activeIndex ? " active" : "")}
                onClick={() => onSelectIndex(i)}
                aria-label={p.name}
              />
            ))}
          </div>
          <button
            type="button"
            className="pf-swipe-arrow"
            onClick={() => onSelectIndex((activeIndex + 1) % proposals.length)}
          >
            ›
          </button>
          <small className="pf-prop-desc">{current.description}</small>
        </div>

        <div className="pf-row-gap">
          <button type="button" className="pf-btn-subtle" onClick={onCancelProposals}>
            放弃预览
          </button>
          <button type="button" className="pf-btn-primary" onClick={onAdoptProposalForTrial}>
            体验并验证此方案
          </button>
        </div>
      </div>

      <form
        className="pf-prop-customize"
        onSubmit={(e) => {
          e.preventDefault();
          if (slotWish.trim() && !synthesizing) onCustomizeSlotWithTool(slotWish.trim());
        }}
      >
        <span>按需创造新组件：</span>
        <input
          value={slotWish}
          onChange={(e) => setSlotWish(e.target.value)}
          placeholder="例如，把右下角换成温度换算工具"
          aria-label="描述需要补充或替换的动态软件组件"
        />
        <button type="submit" className="pf-btn-subtle" disabled={synthesizing}>
          {synthesizing ? "隔离沙箱开发与验证中…" : "现场创造并嵌入组件"}
        </button>
      </form>
    </section>
  );
}
