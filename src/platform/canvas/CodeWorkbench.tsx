import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { interruptible } from "../../lib/service/cycle/limits";
import { writeDragPayload } from "../DynamicLayout";
import { taskSignal, runSandboxSimulation } from "../engineGateway";
import { RTL_VARIANTS, type ComponentInstance } from "../protocol";
import type { PlatformActionCallbacks } from "./contracts";

type Actions = Pick<PlatformActionCallbacks,
  "canvasSignal" | "onAppendSnapshot" | "onClearWave" | "onEmitWave" | "onNotice" | "onRecordDemoStep" | "onUpdateComponentConfig">;

export default function CodeWorkbenchView({
  instance,
  cb
}: {
  instance: ComponentInstance;
  cb: Actions;
}) {
  const [code, setCode] = useState(String(instance.config.code || ""));
  const [params, setParams] = useState(String(instance.config.params || "1"));
  const [data, setData] = useState(String(instance.config.data ?? ""));
  const [statusText, setStatusText] = useState("等待运行");
  const [running, setRunning] = useState(false);
  const [showData, setShowData] = useState(false);
  const owner = useRef<AbortController | null>(null);
  const variant = RTL_VARIANTS.find((v) => v.id === instance.config.variantId);
  const isRtl = !!variant || /\.rtl$/i.test(instance.title);
  const isJs = /\.js$/i.test(instance.title) || instance.id.startsWith("formula-code-");
  const supported = isRtl || isJs;
  const unchanged = variant && code === variant.code && params === variant.params && data === variant.data;

  useLayoutEffect(() => {
    setCode(String(instance.config.code || ""));
    setParams(String(instance.config.params ?? "1"));
    setData(String(instance.config.data ?? ""));
    setRunning(false);
    setStatusText(supported ? "待手动运行" : "仅编辑 · 此语言暂不支持运行");
    return () => owner.current?.abort();
  }, [instance.id, instance.title, instance.config.variantId, instance.config.code, instance.config.params, instance.config.data, supported]);

  function invalidate() {
    owner.current?.abort();
    setRunning(false);
    setStatusText(supported ? "内容已修改，请重新运行" : "仅编辑 · 此语言暂不支持运行");
    if (isRtl) cb.onClearWave?.();
  }

  async function execute(recordStep: boolean) {
    if (!supported) return;
    owner.current?.abort();
    const request = new AbortController();
    owner.current = request;
    const signal = taskSignal(AbortSignal.any([request.signal,cb.canvasSignal()]));
    if (signal.aborted) return;
    setRunning(true);
    setStatusText("运行中…");
    if (isRtl) cb.onClearWave?.();
    try {
      const res = await interruptible(signal,()=>runSandboxSimulation({ isRtl, code, params, data, signal }));
      if (signal.aborted) return;
      const report = res.wave && res.ok
        ? (res.wave.checks ? `仿真通过 · ${res.wave.checks}/${res.wave.checks} 项校验` : `仿真完成 · ${res.wave.rows.length} 个周期，未设置断言`)
        : res.text.trim().replace(/\s*\n\s*/g, " ");
      setStatusText(report || "运行结束，未返回内容");
      if (res.wave) {
        cb.onEmitWave(instance.id, res.wave);
      }
      if (recordStep && res.ok) {
        cb.onRecordDemoStep("运行实验仿真", instance.id, instance.title, `参数倍率=${params}，完成隔离仿真`, { params });
      }
    } catch (err) {
      if (!signal.aborted) setStatusText(String((err as Error)?.message || err));
    } finally {
      if (!request.signal.aborted) {
        if (signal.aborted) setStatusText("已停止运行");
        setRunning(false);
      }
    }
  }

  // Only unmodified, bundled examples may run on mount. Imported code requires an explicit click.
  useEffect(() => {
    if (unchanged && instance.config.code===code && instance.config.params===params && instance.config.data===data) void execute(false);
    else {
      if (isRtl) cb.onClearWave?.();
      setStatusText(!supported ? "仅编辑 · 沙箱只支持 JavaScript 和咚豆 RTL"
        : isRtl && !data ? "请在「激励」中填写 CSV，再运行仿真" : "待手动运行");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance.id]);

  function saveSnapshotToLog() {
    cb.onAppendSnapshot({
      id: "snap-" + Date.now(),
      runLabel: `实验快照 #${Math.floor(Date.now() / 1000) % 1000}`,
      variantTitle: instance.title,
      params: `倍率 param=${params}`,
      clockMHz: unchanged ? variant.clockMHz : 0,
      powerMw: unchanged ? variant.powerMw : 0,
      areaUm2: unchanged ? variant.areaUm2 : 0,
      passText: statusText.slice(0, 48),
      codeExcerpt: code.split("\n").slice(0, 4).join(" | "),
      at: Date.now()
    });
    cb.onRecordDemoStep("保存结果至表格", instance.id, instance.title, `提取结果并记录快照 (param=${params})`, { params });
    cb.onNotice("已将当前代码摘要与运行状态记入实验表");
  }

  return (
    <div className="pf-code-bench">
      <header className="pf-pane-header">
        <div className="pf-row-gap">
          <strong className="pf-pane-title">{instance.title}</strong>
          {supported && <label className="pf-inline-param">
            参数
            <input
              value={params}
              onChange={(e) => {
                invalidate();
                setParams(e.target.value);
                cb.onUpdateComponentConfig(instance.id, { params: e.target.value });
                cb.onRecordDemoStep("修改实验参数", instance.id, instance.title, `调整参数为 ${e.target.value}`, { params: e.target.value });
              }}
              aria-label="实验参数"
            />
          </label>}
          {isRtl && (
            <button type="button" className="pf-btn-subtle" onClick={() => setShowData(!showData)}>
              {showData ? "代码" : "激励"}
            </button>
          )}
        </div>
        <div className="pf-row-gap">
          <span
            className="pf-drag-chip"
            draggable
            title="将这段代码拖到底部实验记录中，可直接保存对应版本快照"
            onDragStart={(e) =>
              writeDragPayload(e, {
                kind: "code-snapshot",
                sourceId: instance.id,
                title: instance.title,
                data: {
                  variantTitle: instance.title,
                  params: `param=${params}`,
                  clockMHz: unchanged ? variant.clockMHz : 0,
                  powerMw: unchanged ? variant.powerMw : 0,
                  areaUm2: unchanged ? variant.areaUm2 : 0,
                  passText: statusText,
                  codeExcerpt: code.slice(0, 180)
                }
              })
            }
          >
            拖动保存版本
          </span>
          <button type="button" className="pf-btn-subtle" onClick={saveSnapshotToLog}>
            记入实验表
          </button>
          <button
            type="button"
            className="pf-btn-primary"
            disabled={running || !supported}
            onClick={() => void execute(true)}
          >
            {running ? "运行中…" : isRtl ? "▶ 运行仿真" : isJs ? "▶ 运行脚本" : "仅编辑"}
          </button>
        </div>
      </header>

      <textarea
        className="pf-code-editor"
        spellCheck={false}
        value={showData ? data : code}
        onChange={(e) => {
          invalidate();
          if (showData) {
            setData(e.target.value);
            cb.onUpdateComponentConfig(instance.id, { data: e.target.value });
          } else {
            setCode(e.target.value);
            cb.onUpdateComponentConfig(instance.id, { code: e.target.value });
          }
        }}
        aria-label={showData ? "RTL 激励 CSV" : "代码编辑器"}
      />

      <footer className="pf-code-console">
        <span title={statusText} style={{ overflow: "auto", whiteSpace: "nowrap" }}>{statusText}</span>
      </footer>
    </div>
  );
}
