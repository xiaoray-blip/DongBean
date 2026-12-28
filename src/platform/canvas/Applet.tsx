import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { validateTool22, type Tool22 } from "../../lib/forge22";
import { interruptible } from "../../lib/service/cycle/limits";
import { canvasVerification, taskSignal, runSandboxedTool } from "../engineGateway";
import { DEFAULT_SPEEDUP_TOOL, type ComponentInstance } from "../protocol";
import type { PlatformActionCallbacks } from "./contracts";

type Actions = Pick<PlatformActionCallbacks,
  "onRecordDemoStep" | "canvasSignal">;

export function DynamicAppletCard({
  tool,
  cb,
  componentId
}: {
  tool: Tool22;
  cb: Actions;
  componentId: string;
}) {
  const [values, setValues] = useState<string[]>(() => tool.fields.map((f) => f.value));
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState(false);
  const owner = useRef<AbortController | null>(null);
  const verified = canvasVerification(tool);
  const {passedCases,totalCases,stepsLog}=verified??{};

  useLayoutEffect(() => {
    setRunning(false);
    setOutput("");
    setValues(tool.fields.map(f=>f.value));
    return () => owner.current?.abort();
  }, [componentId,tool]);

  async function execute() {
    const request = new AbortController();
    owner.current?.abort();
    owner.current = request;
    const signal = taskSignal(AbortSignal.any([request.signal,cb.canvasSignal()]));
    if (signal.aborted) return;
    setRunning(true);
    setOutput("");
    try {
      const res = await interruptible(signal,()=>runSandboxedTool(tool, values, signal));
      if (signal.aborted) return;
      setOutput(res);
      cb.onRecordDemoStep("运行动态个人软件", componentId, tool.name, `输入 (${values.join(", ")}) -> ${res}`, { values });
    } catch (err) {
      if (!signal.aborted) setOutput(String((err as Error)?.message || err));
    } finally {
      if (!request.signal.aborted) setRunning(false);
    }
  }

  return (
    <div className="pf-applet-card">
      <header className="pf-pane-header">
        <div>
          <strong className="pf-pane-title">{tool.name}</strong>
          <small className="pf-sandbox-badge">{verified
            ? `QuickJS 隔离验证 (${passedCases}/${totalCases} 通过)`
            : "QuickJS 隔离运行"}</small>
        </div>
        <button type="button" className="pf-btn-primary" disabled={running} onClick={() => void execute()}>
          {running ? "计算中…" : "运行实验计算"}
        </button>
      </header>

      <div className="pf-applet-body">
        <p className="pf-applet-desc">{tool.description}</p>
        <div className="pf-applet-fields">
          {tool.fields.map((f, i) => (
            <label key={f.label + i} className="pf-applet-field">
              <span>{f.label}</span>
              <input
                type={f.kind === "number" ? "number" : "text"}
                step="any"
                disabled={running}
                value={values[i] ?? ""}
                onChange={(e) => {
                  setOutput("");
                  const next = values.map((v, idx) => (idx === i ? e.target.value : v));
                  setValues(next);
                }}
              />
            </label>
          ))}
        </div>

        <div className="pf-applet-output" role="status">
          <span>执行结果</span>
          <strong>{output || (running ? "计算中…" : "等待运行")}</strong>
        </div>

        {stepsLog && stepsLog.length > 0 && (
          <details className="pf-applet-trace">
            <summary>查看隔离创造与验证记录</summary>
            <ul>
              {stepsLog.map((s, idx) => (
                <li key={idx}>{s}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

export default function Applet({instance, cb}:{instance:ComponentInstance; cb:Actions}) {
  const raw=instance.config.tool as Tool22;
  const tool=useMemo(()=>{
    if(raw===undefined)return DEFAULT_SPEEDUP_TOOL;
    if(canvasVerification(raw))return raw;
    try{return validateTool22(raw)}catch{return undefined}
  },[raw]);
  if(!tool)return <p role="status">工具定义不完整，请重新创建。</p>;
  return (
    <DynamicAppletCard
      key={instance.id}
      tool={tool}
      cb={cb}
      componentId={instance.id}
    />
  );
}
