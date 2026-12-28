import { useEffect, useMemo, useState } from "react";
import { importCsv22 } from "../../lib/records22";
import { type Wave22 } from "../../lib/rtl22";
import { SAMPLE_CSV_DATASETS, type ComponentInstance } from "../protocol";
import type { PlatformActionCallbacks } from "./contracts";

type Actions = Pick<PlatformActionCallbacks,
  "liveBus" | "onEmitCsv" | "onNotice">;

export default function WaveformChartView({
  instance,
  cb
}: {
  instance: ComponentInstance;
  cb: Actions;
}) {
  const modeInit = instance.config.displayMode === "chart" ? "chart" : "waveform";
  const [mode, setMode] = useState<"waveform" | "chart">(modeInit);
  const [cycleCursor, setCycleCursor] = useState(4);
  const [metricCol, setMetricCol] = useState(1);

  const liveCsv = cb.liveBus.csvBySource[instance.id];
  useEffect(() => {
    if (liveCsv) setMode("chart");
  }, [liveCsv]);
  const csvTitle = liveCsv?.title || String(instance.config.csvTitle || SAMPLE_CSV_DATASETS[0].title);
  const csvText = liveCsv?.csv || String(instance.config.csvText || SAMPLE_CSV_DATASETS[0].csv);

  // 取最新活跃 RTL 波形
  const waveEntries = Object.values(cb.liveBus.wavesBySource);
  const activeWave: Wave22 | undefined = waveEntries[waveEntries.length - 1];

  const parsedRows = useMemo(() => {
    try {
      return importCsv22(csvText);
    } catch {
      return csvText.split(/\r?\n/).map((line) => line.split(","));
    }
  }, [csvText]);

  const headers = parsedRows[0] || [];
  const dataRows = parsedRows.slice(1).filter((r) => r.length >= 2);
  const safeCol = Math.max(1, Math.min(headers.length - 1, metricCol));
  const series = dataRows
    .map((r) => ({ label: r[0], val: Number(r[safeCol]) }))
    .filter((d) => Number.isFinite(d.val));
  const maxVal = Math.max(1, ...series.map((s) => s.val));

  return (
    <div
      className="pf-wave-chart"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        try {
          const raw = e.dataTransfer.getData("application/x-dongbean-payload");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.kind === "csv-dataset" && typeof parsed.data?.csv === "string") {
              e.preventDefault();
              e.stopPropagation();
              cb.onEmitCsv(instance.id, parsed.title, parsed.data.csv);
              setMode("chart");
              cb.onNotice(`已直接更换图表数据源：${parsed.title}`);
            }
          }
        } catch {
          /* ignore */
        }
      }}
    >
      <header className="pf-pane-header">
        <div className="pf-row-gap">
          <strong className="pf-pane-title">{instance.title}</strong>
          <div className="pf-seg-switch" role="tablist">
            <button
              type="button"
              className={mode === "waveform" ? "active" : ""}
              onClick={() => setMode("waveform")}
            >
              数字时序波形
            </button>
            <button
              type="button"
              className={mode === "chart" ? "active" : ""}
              onClick={() => setMode("chart")}
            >
              数据对比曲线
            </button>
          </div>
        </div>

        {mode === "chart" ? (
          <div className="pf-row-gap">
            <small className="pf-muted-tag">{csvTitle}</small>
            {headers.length > 1 && (
              <select
                value={safeCol}
                onChange={(e) => setMetricCol(Number(e.target.value))}
                aria-label="选择绘图指标列"
              >
                {headers.map((h, i) =>
                  i === 0 ? null : (
                    <option key={h + i} value={i}>
                      {h}
                    </option>
                  )
                )}
              </select>
            )}
          </div>
        ) : (
          activeWave && (
            <small className="pf-pass-tag" style={activeWave.failures.length ? { color: "#bd542d" } : undefined}>
              {activeWave.failures.length
                ? `${activeWave.failures.length}/${activeWave.checks} 项校验失败`
                : activeWave.checks
                ? `${activeWave.checks}/${activeWave.checks} 项校验通过`
                : `${activeWave.rows.length} 拍实时采样`}
            </small>
          )
        )}
      </header>

      <div className="pf-wave-body">
        {mode === "waveform" && !activeWave ? (
          <small className="pf-muted-tag">等待 RTL 仿真波形。请运行代码或检查激励与报错。</small>
        ) : mode === "waveform" && activeWave ? (
          <DigitalWaveformCanvas
            wave={activeWave}
            cursor={cycleCursor}
            onSelectCursor={setCycleCursor}
          />
        ) : (
          <div className="pf-svg-chart-wrap">
            <svg viewBox="0 0 540 175" className="pf-svg-chart" role="img" aria-label="实验数据图表">
              <line x1="36" y1="145" x2="516" y2="145" stroke="currentColor" strokeOpacity="0.18" />
              {series.map((pt, i) => {
                const x = 68 + (i * 420) / Math.max(1, series.length - 1);
                const barH = (pt.val / maxVal) * 112;
                const y = 145 - barH;
                return (
                  <g key={pt.label + i}>
                    <rect
                      x={x - 18}
                      y={y}
                      width="36"
                      height={barH}
                      rx="4"
                      className="pf-chart-bar"
                    />
                    <text x={x} y={y - 6} textAnchor="middle" className="pf-chart-val">
                      {pt.val}
                    </text>
                    <text x={x} y="164" textAnchor="middle" className="pf-chart-lbl">
                      {pt.label.slice(0, 9)}
                    </text>
                  </g>
                );
              })}
              {series.length > 1 && (
                <polyline
                  fill="none"
                  stroke="var(--pf-accent)"
                  strokeWidth="2.2"
                  points={series
                    .map((pt, i) => {
                      const x = 68 + (i * 420) / Math.max(1, series.length - 1);
                      const y = 145 - (pt.val / maxVal) * 112;
                      return `${x},${y}`;
                    })
                    .join(" ")}
                />
              )}
            </svg>
            <small className="pf-drop-hint">{liveCsv ? "当前数据源：" + liveCsv.title : "示例性能数据 · 拖入 CSV 换源"}</small>
          </div>
        )}
      </div>
    </div>
  );
}

function DigitalWaveformCanvas({
  wave,
  cursor,
  onSelectCursor
}: {
  wave: Wave22;
  cursor: number;
  onSelectCursor: (idx: number) => void;
}) {
  const firstParam = wave.rows[0]?.[0] ?? 1;
  const rows = wave.rows.filter((r) => r[0] === firstParam);
  const safeIdx = Math.max(0, Math.min(rows.length - 1, cursor));
  const currentRow = rows[safeIdx] || rows[0];
  const stepW = 62;
  const trackH = 30;
  const topPad = 24;
  const svgW = Math.max(360, rows.length * stepW);
  const svgH = topPad + wave.names.length * trackH + 8;

  return (
    <div className="pf-oscilloscope">
      <div className="pf-osc-labels" style={{ paddingTop: topPad }}>
        {wave.names.map((name, i) => (
          <div key={name} className="pf-osc-sig" style={{ height: trackH }}>
            <code>{name}</code>
            <span>{String(currentRow?.[i + 2] ?? 0)}</span>
          </div>
        ))}
      </div>
      <div className="pf-osc-tracks">
        <svg
          width={svgW}
          height={svgH}
          viewBox={`0 0 ${svgW} ${svgH}`}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const clicked = Math.floor((e.clientX - rect.left) / stepW);
            onSelectCursor(Math.max(0, Math.min(rows.length - 1, clicked)));
          }}
        >
          <rect
            x={safeIdx * stepW}
            y={0}
            width={stepW}
            height={svgH}
            className="pf-osc-cursor-band"
          />
          {rows.map((_, k) => (
            <g key={k}>
              <line
                x1={k * stepW}
                y1={0}
                x2={k * stepW}
                y2={svgH}
                stroke="currentColor"
                strokeOpacity="0.1"
                strokeDasharray="3 3"
              />
              <text x={(k + 0.5) * stepW} y={15} textAnchor="middle" className="pf-osc-cycle-num">
                C{k + 1}
              </text>
            </g>
          ))}
          {wave.names.map((name, i) => {
            const y0 = topPad + i * trackH + 5;
            if (wave.widths[i] === 1) {
              const d = rows
                .map((r, k) => `${k === 0 ? "M 0 " : "V "}${y0 + (r[i + 2] ? 2 : 18)} h ${stepW}`)
                .join(" ");
              return (
                <path
                  key={name}
                  d={d}
                  fill="none"
                  stroke="var(--pf-wave-bit)"
                  strokeWidth="2"
                />
              );
            }
            return (
              <g key={name}>
                {rows.map((r, k) => {
                  const val = String(r[i + 2]);
                  return (
                    <g key={k} transform={`translate(${k * stepW} ${y0})`}>
                      <polygon
                        points={`0,10 5,1 ${stepW - 5},1 ${stepW},10 ${stepW - 5},19 5,19`}
                        className="pf-osc-bus-poly"
                      />
                      <text x={stepW / 2} y={14} textAnchor="middle" className="pf-osc-bus-val">
                        {val}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
