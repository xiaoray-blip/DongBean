import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../en/tr";
import { setAppLocale } from "../lib/appLocale";
import { clearAssistSnapshotMemory, isPlaymateDesktop } from "../lib/hostBridge";
import { resetLearningData, setLearningPrivacy } from "../lib/learningClient";
import { clearPersonalData, suspendPersonalSession } from "../lib/personalSession";
import { stopNetworkSession } from "../lib/profileAccess";
import type { SnapshotPermission } from "../lib/snapshotPermission";
import { commitSnapshotConsent, loadState, saveState, type UserState } from "../lib/store";
import { usePersistentState } from "../lib/usePersistentState";
import { useBrowseSession } from "./browser/useBrowseSession";
import { PrivacySettings } from "./settings/PrivacySettings";
import "./WorkspaceSettings.css";

const Resources = lazy(() => import("./settings/Resources"));
const LearningSettings = lazy(() => import("./LearningSettings").then(m => ({ default: m.LearningSettings })));
const ExposurePanel = lazy(() => import("./ExposurePanel").then(m => ({ default: m.ExposurePanel })));
const ServiceSettings = lazy(() => import("./ServerLlmSettings").then(m => ({ default: m.ServerLlmSettings })));
type Section = "privacy" | "resources" | "learning" | "models";
type Props = { onClose: () => void };

export default function WorkspaceSettings({ onClose }: Props) {
  const [user, setUser, resetProfile] = usePersistentState();
  const [section, select] = useState<Section>("privacy");
  const [message, show] = useState("");
  const timer = useRef(0);
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const isDesk = isPlaymateDesktop();
  const showToast = useCallback((text: string, duration = 3000) => {
    window.clearTimeout(timer.current);
    show(text);
    timer.current = window.setTimeout(() => show(""), duration);
  }, []);
  const session = { user, setUser, isDesk, showToast };
  const network = useBrowseSession(session);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => {
      node.close();
      window.clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => select("privacy"), [user.privacyMode, user.profileEpoch]);

  function updateConsent(field: keyof SnapshotPermission, enabled: boolean) {
    if (field === "privacyMode" && enabled && !window.confirm(tr(
      "进入隐私模式将结束个人会话。未加密保存的临时空间可能丢失，继续吗？",
      "Private mode ends your personal session. Unsaved temporary workspaces may be lost. Continue?"
    ))) return;
    if (field === "privacyMode" && enabled) stopNetworkSession();
    const next = commitSnapshotConsent(user, field, enabled);
    const replaced = next.profileEpoch !== user.profileEpoch;
    if (replaced || next.privacyMode) {
      setLearningPrivacy(true);
      suspendPersonalSession();
    }
    setUser(next);
    if (replaced || next[field] !== enabled) {
      showToast(tr("权限已变化，请核对当前设置。", "Permissions changed. Check the current settings."));
    }
  }

  // Resource edits must survive closing the dialog in the same click.
  function save(changes: Partial<Pick<UserState, "homeBrowseLibrary" | "homeBrowsePrefs" | "searchEnginePrefs" | "uiLocale" | "uiLocaleLocked">>) {
    const latest = loadState();
    if (latest.profileEpoch !== user.profileEpoch || latest.privacyMode || latest.privacyRevision !== user.privacyRevision) {
      setUser(latest);
      return;
    }
    const next = { ...latest, ...changes };
    try {
      saveState(next);
      if (changes.uiLocale) setAppLocale(changes.uiLocale, { persistedFromUser: true });
      setUser(next);
      showToast(tr("已保存", "Saved"));
    } catch {
      showToast(tr("保存失败，请检查本机存储。", "Could not save. Check local storage."));
    }
  }

  async function reset() {
    if (!window.confirm(tr(
      "清除本机资料偏好、收藏、历史、学习数据和临时草稿，并重置授权？此操作无法撤销。",
      "Delete local preferences, saved sites, history, learning data and temporary drafts, and reset permissions? This cannot be undone."
    ))) return;
    suspendPersonalSession();
    try {
      const next = resetProfile();
      setUser(next);
      setAppLocale(next.uiLocale, { persistedFromUser: true });
      const { clearResourceData } = await import("./settings/clearResourceData");
      await Promise.all([clearAssistSnapshotMemory(), clearPersonalData(), resetLearningData(), clearResourceData()]);
      showToast(tr("已清除本机资料并重置授权。", "Local data and permissions reset."));
    } catch {
      showToast(tr("部分资料未清除。请重新打开应用后重试。", "Some data could not be cleared. Reopen the app and retry."), 5000);
    }
  }

  const sections: Record<Section, string> = {
    privacy: tr("隐私与联网", "Privacy & network"),
    resources: tr("资料与索引", "Resources & index"),
    learning: tr("本机学习", "Local learning"),
    models: tr("模型与服务", "Models & services")
  };
  return createPortal(
    <dialog className="ws-settings" ref={dialog} aria-labelledby={title} data-workspace-settings=""
      onCancel={e => { e.preventDefault(); onClose(); }}
      onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
      <header>
        <h2 id={title}>{tr("工作空间设置", "Workspace settings")}</h2>
        <button type="button" className="settings-btn" onClick={onClose}>{tr("完成", "Done")}</button>
      </header>
      <nav aria-label={tr("设置分类", "Settings sections")}>
        {(Object.keys(sections) as Section[]).map(id =>
          <button key={id} type="button" data-settings-section={id} aria-pressed={section === id}
            onClick={() => select(id)}>{sections[id]}</button>)}
      </nav>
      <div className="ws-settings-body" key={user.profileEpoch + "-" + section}>
        <Suspense fallback={<p role="status">{tr("正在打开…", "Opening…")}</p>}>
          {section === "privacy" ? (
            <PrivacySettings {...session} {...network} updateConsent={updateConsent} reset={reset}
              setLanguage={uiLocale => save({ uiLocale, uiLocaleLocked: true })} />
          ) : user.privacyMode ? (
            <p>{tr("隐私模式下已暂停资料、学习与远程服务管理。", "Private mode pauses resource, learning and service management.")}</p>
          ) : section === "resources" ? (
            <Resources user={user} save={save} onClose={onClose} canCrawl={network.crawlNetworkReady} />
          ) : section === "learning" ? (
            <><LearningSettings privateMode={false} /><ExposurePanel privateMode={false} /></>
          ) : (
            <ServiceSettings canCrawl={network.crawlNetworkReady} />
          )}
        </Suspense>
      </div>
      <div className="ws-message" role="status">{message}</div>
    </dialog>, document.body
  );
}
