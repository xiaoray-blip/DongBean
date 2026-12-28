import { useEffect, useMemo, useState } from "react";
import { importCsv22 } from "../../lib/records22";
import { writeDragPayload } from "../DynamicLayout";
import { SAMPLE_CSV_DATASETS, type ComponentInstance } from "../protocol";
import type { PlatformActionCallbacks } from "./contracts";

type Actions = Pick<PlatformActionCallbacks,
  "onNotice" | "onUpdateComponentConfig">;

export default function DataTableView({
  instance,
  cb
}: {
  instance: ComponentInstance;
  cb: Actions;
}) {
  const [csv, setCsv] = useState(String(instance.config.csvText || SAMPLE_CSV_DATASETS[0].csv));
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (typeof instance.config.csvText === "string") setCsv(instance.config.csvText);
  }, [instance.config.csvText]);

  const rows = useMemo(() => {
    try {
      return importCsv22(csv);
    } catch {
      return csv.split(/\r?\n/).map((r) => r.split(","));
    }
  }, [csv]);

  const header = rows[0] || [];
  const filtered = rows
    .slice(1)
    .filter((r) => !query.trim() || r.join(" ").toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div
      className="pf-data-grid-pane"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        try {
          const raw = e.dataTransfer.getData("application/x-dongbean-payload");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.kind === "csv-dataset" && typeof parsed.data?.csv === "string") {
              e.preventDefault();
              e.stopPropagation();
              setCsv(parsed.data.csv);
              cb.onUpdateComponentConfig(instance.id, { csvText: parsed.data.csv });
              cb.onNotice(`数据表已切换为：${parsed.title}`);
            }
          }
        } catch {
          /* ignore */
        }
      }}
    >
      <header className="pf-pane-header">
        <strong className="pf-pane-title">{instance.title}</strong>
        <div className="pf-row-gap">
          <input
            className="pf-mini-filter"
            placeholder="筛选数据行…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="筛选表格"
          />
          <span
            className="pf-drag-chip"
            draggable
            title="拖动到任意图表上直接更换数据源"
            onDragStart={(e) =>
              writeDragPayload(e, {
                kind: "csv-dataset",
                sourceId: instance.id,
                title: instance.title,
                data: { csv }
              })
            }
          >
            拖至图表换源
          </span>
        </div>
      </header>
      <div className="pf-table-scroll">
        <table className="pf-clean-table">
          <thead>
            <tr>
              {header.map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td key={ci}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
