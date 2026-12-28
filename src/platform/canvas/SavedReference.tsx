import type {ComponentInstance} from "../protocol";
import {cleanPage} from "../../space/workDiscovery";

// A legacy saved layout may have a pinned page. Never navigate on restore.
export default function SavedReference({instance}:{instance:ComponentInstance}) {
  const raw = instance.config.directUrl;
  const url = typeof raw === "string" ? cleanPage(raw) : "";
  return <section className="pf-pane-header">
    <h2 className="pf-pane-title">参考资料</h2>
    {url ? <button type="button" className="pf-btn-primary" onClick={() =>
      window.dispatchEvent(new CustomEvent("dongbean:inside-link", {detail:url}))}>
      在此打开 {new URL(url).hostname}
    </button> : <p>从上方选择与当前任务相关的资料。</p>}
  </section>;
}
