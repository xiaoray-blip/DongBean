import { useState } from "react";
import { writeDragPayload } from "../DynamicLayout";
import { SAMPLE_CSV_DATASETS, type ComponentInstance } from "../protocol";
import type { PlatformActionCallbacks } from "./contracts";

type Actions = Pick<PlatformActionCallbacks,
  "liveBus" | "onAppendSnapshot" | "onNotice" | "onUpdateComponentConfig">;

export default function ExperimentLogView({
  instance,
  cb
}: {
  instance: ComponentInstance;
  cb: Actions;
}) {
  const [section, setSection] = useState<"params" | "results" | "compare" | "notes">("compare");
  const [noteText, setNoteText] = useState(
    String(instance.config.noteText ?? "可在这里记录思路。进阶代码的硬件参数为示例值，波形和断言来自当前代码与输入。")
  );

  return (
    <div
      className="pf-exp-footer"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        try {
          const raw = e.dataTransfer.getData("application/x-dongbean-payload");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.kind === "code-snapshot") {
              e.preventDefault();
              e.stopPropagation();
              cb.onAppendSnapshot({
                id: "snap-" + Date.now(),
                runLabel: `拖入版本 #${cb.liveBus.snapshots.length + 1}`,
                variantTitle: parsed.title,
                params: String(parsed.data?.params || "param=1"),
                clockMHz: Number(parsed.data?.clockMHz) || 0,
                powerMw: Number(parsed.data?.powerMw) || 0,
                areaUm2: Number(parsed.data?.areaUm2) || 0,
                passText: String(parsed.data?.passText || "未记录运行状态"),
                codeExcerpt: String(parsed.data?.codeExcerpt || ""),
                at: Date.now()
              });
              setSection("results");
              cb.onNotice(`已保存「${parsed.title}」对应代码版本与实验快照`);
            }
          }
        } catch {
          /* ignore */
        }
      }}
    >
      <div className="pf-exp-tabs">
        {(
          [
            ["params", "实验参数"],
            ["results", `运行结果 (${cb.liveBus.snapshots.length})`],
            ["compare", "示例数据对比"],
            ["notes", "记录"]
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={section === key ? "active" : ""}
            onClick={() => setSection(key)}
          >
            {label}
          </button>
        ))}
        <span className="pf-exp-sub">{instance.subtitle}</span>
      </div>

      <div className="pf-exp-content">
        {section === "compare" && (
          <div className="pf-csv-deck">
            {SAMPLE_CSV_DATASETS.map((ds) => (
              <div
                key={ds.id}
                className="pf-csv-card"
                draggable
                title="将此 CSV 数据集拖到右上方图表组件上，可直接更换数据源"
                onDragStart={(e) =>
                  writeDragPayload(e, {
                    kind: "csv-dataset",
                    sourceId: instance.id,
                    title: ds.title,
                    data: { csv: ds.csv }
                  })
                }
              >
                <strong>{ds.title}</strong>
                <small>拖动此 CSV 到图表直接换源 · {ds.csv.split("\n").length - 1} 行样本</small>
              </div>
            ))}
          </div>
        )}

        {section === "results" && (
          <div className="pf-snap-list">
            {cb.liveBus.snapshots.length === 0 ? (
              <small className="pf-muted-tag">
                点击代码区「记入实验表」或直接把代码标签拖入此处，即可保存对应版本快照。
              </small>
            ) : (
              cb.liveBus.snapshots.map((s) => (
                <div key={s.id} className="pf-snap-item">
                  <b>{s.runLabel}</b>
                  <span>{s.variantTitle}</span>
                  {s.clockMHz > 0 && s.powerMw > 0 && <span>示例 {s.clockMHz} MHz · {s.powerMw} mW</span>}
                  <span title={s.passText}>{s.passText.slice(0, 48)}</span>
                  <code>{s.params}</code>
                </div>
              ))
            )}
          </div>
        )}

        {section === "params" && (
          <div className="pf-param-strip">
            <span>切换代码方案</span>
            <span>调整参数</span>
            <span>编辑输入数据</span>
            <span>运行后对比结果</span>
          </div>
        )}

        {section === "notes" && (
          <textarea
            className="pf-exp-note-input"
            value={noteText}
            onChange={(e) => {
              setNoteText(e.target.value);
              cb.onUpdateComponentConfig(instance.id, { noteText: e.target.value });
            }}
            aria-label="实验记录手记"
          />
        )}
      </div>
    </div>
  );
}
