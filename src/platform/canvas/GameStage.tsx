import { useState } from "react";
import { LabPlay } from "../../components/LabPlay";
import type { PlatformActionCallbacks } from "./contracts";

type Actions = Pick<PlatformActionCallbacks,
  "companionQuiet" | "isExclusive" | "onQuickNavigate" | "onToggleExclusive">;

export default function MediaGameStageView({ cb }: { cb: Actions }) {
  const [gameVal, setGameVal] = useState("");
  const [boardTip, setBoardTip] = useState("");

  return (
    <div className="pf-entertainment-stage">
      <div className="pf-ent-bar">
        <span>专注娱乐环境 · 无关工作提醒已自动收起</span>
        <div className="pf-row-gap">
          <button type="button" className="pf-btn-subtle" onClick={cb.onToggleExclusive}>
            {cb.isExclusive ? "显示环境控制栏" : "纯净独占窗口"}
          </button>
          <button type="button" className="pf-btn-subtle" onClick={() => cb.onQuickNavigate("home")}>
            返回起点
          </button>
        </div>
      </div>

      <div className="pf-ent-main">
        <LabPlay active={true} value={gameVal} edit={setGameVal} onContext={setBoardTip} />
        {!cb.companionQuiet && boardTip && (
          <p className="pf-ent-bean-comment">咚豆陪玩：{boardTip}</p>
        )}
      </div>
    </div>
  );
}
