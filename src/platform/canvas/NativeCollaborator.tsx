import { useEffect, useRef, useState } from "react";
import { hasLocalDesktopEngine, invokeBackendEngine, taskSignal } from "../engineGateway";

export default function NativeCollaboratorView() {
  const [windows, setWindows] = useState<Array<{ id: string; app: string; title: string }>>([]);
  const [statusMsg, setStatusMsg] = useState("仅列出已获授权的桌面会话中的可用窗口。此处不连接或控制外部软件。");

  const scan = useRef<AbortController>();
  useEffect(() => () => scan.current?.abort(), []);

  async function scanWindows() {
    scan.current?.abort();
    const owner = new AbortController();
    scan.current = owner;
    const signal = taskSignal(owner.signal);
    signal.addEventListener("abort", () => {
      if (owner.signal.aborted) return;
      setWindows([]);
      setStatusMsg("已停止读取窗口。");
    }, {once:true});
    setWindows([]);
    if (!hasLocalDesktopEngine()) {
      setStatusMsg("浏览器预览无法列出本机窗口。请使用咚豆桌面版。");
      return;
    }
    const list = await invokeBackendEngine<Array<{ id: string; app: string; title: string }>>("windowList", {}, {signal});
    if (signal.aborted) return;
    if (Array.isArray(list) && list.length > 0) {
      setWindows(list.slice(0, 8));
      setStatusMsg(`发现 ${list.length} 个可协作的普通权限窗口`);
    } else {
      setStatusMsg(list ? "当前没有可用窗口。" : "未获得桌面会话授权，或本机引擎暂不可用。");
    }
  }

  return (
    <div className="pf-native-pane">
      <header className="pf-pane-header">
        <strong className="pf-pane-title">本机窗口列表</strong>
        <button type="button" className="pf-btn-subtle" onClick={() => void scanWindows()}>
          扫描可用窗口
        </button>
      </header>
      <div className="pf-native-body">
        <p className="pf-muted-p">{statusMsg}</p>
        {windows.length > 0 && (
          <ul className="pf-win-list">
            {windows.map((w) => (
              <li key={w.id}>
                <span>
                  {w.app} · {w.title}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
