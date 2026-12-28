import { useRef, useState } from "react";
import { tr } from "../../en/tr";
import { profileAllowsExternalSnapshot, type SnapshotPermission } from "../../lib/snapshotPermission";
import { formatWindowsSnapshotForDisplay } from "../../lib/simpleLabels";
import type { AppLocale, UserState, WebProxyPrefs } from "../../lib/store";
import { useWindowsSnapshotPoll } from "../../lib/useWindowsSnapshotPoll";
import type { BrowseSession, useBrowseSession } from "../browser/useBrowseSession";
import { useWindowPreview } from "../browser/useWindowPreview";

type Props = BrowseSession & ReturnType<typeof useBrowseSession> & {
  updateConsent: (field: keyof SnapshotPermission, enabled: boolean) => void;
  setLanguage: (language: AppLocale) => void;
  reset: () => void;
};

function ProxySettings({ prefs, apply, privateMode }: {
  prefs: WebProxyPrefs;
  apply: (next: WebProxyPrefs) => void;
  privateMode: boolean;
}) {
  const [rules, setRules] = useState(prefs.proxyRules);
  const [bypass, setBypass] = useState(prefs.bypassRules);
  const next = { ...prefs, proxyRules: rules.trim(), bypassRules: bypass.trim() || "<local>" };
  return (
    <section className="settings-card">
      <label>
        <input data-consent="proxy" type="checkbox" checked={prefs.enabled} disabled={privateMode && !prefs.enabled}
          onChange={e => apply(e.target.checked ? { ...next, enabled: true } : { ...prefs, enabled: false })} />
        {tr("网页访问使用代理", "Use a web proxy")}
      </label>
      <p>{tr("启用代理会暂停联网发现，仍可查找已有索引。", "A proxy pauses discovery. Existing indexed results remain available.")}</p>
      {!privateMode && <>
        <label className="ws-field">{tr("代理地址", "Proxy address")}
          <input type="text" autoComplete="off" maxLength={240} value={rules} placeholder="http://127.0.0.1:7890"
            onChange={e => setRules(e.target.value)} />
        </label>
        <label className="ws-field">{tr("绕过规则", "Bypass rules")}
          <input type="text" autoComplete="off" maxLength={240} value={bypass} onChange={e => setBypass(e.target.value)} />
        </label>
        <div className="ws-row">
          <button className="settings-btn" type="button" disabled={!next.proxyRules} onClick={() => apply(next)}>
            {prefs.enabled ? tr("应用更改", "Apply changes") : tr("保存地址，保持关闭", "Save address, keep off")}
          </button>
          <button type="button" className="settings-btn" onClick={() => {
            setRules("");
            setBypass("<local>");
            apply({ ...prefs, enabled: false, proxyRules: "", bypassRules: "<local>" });
          }}>{tr("关闭并清除", "Turn off and clear")}</button>
        </div>
      </>}
    </section>
  );
}

function ignoreUpdate() {}

export function PrivacySettings(props: Props) {
  const { user, isDesk, setUser, updateConsent, setWebProxyPrefs, setRealtimeCrawlerPrefs, setLanguage, reset } = props;
  const { privacyMode, profileEpoch, realtimeCrawlerPrefs, webProxyPrefs } = user;
  const lastExternalSnapRef = useRef<UserState["windowsSnapshot"]>();
  const allowed = isDesk && profileAllowsExternalSnapshot(user);
  const preview = useWindowPreview({ ...props, lastExternalSnapRef });
  useWindowsSnapshotPoll(setUser, {
    enabled: allowed, profileEpoch, privacyRevision: user.privacyRevision ?? 0,
    pollPaused: false, lastExternalSnapRef, onRefAssistUpdate: ignoreUpdate
  });
  const permission = (field: keyof SnapshotPermission, label: string) => (
    <label>
      <input type="checkbox" data-consent={field} checked={user[field]} disabled={privacyMode && !user[field]}
        onChange={e => updateConsent(field, e.target.checked)} />
      {label}
    </label>
  );

  return <>
    <section className="settings-card">
      {permission("privacyMode", tr("隐私模式", "Private mode"))}
      <p>{tr("暂停联网发现、系统情境和本机学习。关闭隐私模式后，可继续使用已授权的功能。",
        "Pauses discovery, system context and local learning. Previously granted permissions resume when you leave private mode.")}</p>
      <label>
        <input type="checkbox" data-consent="crawler" checked={realtimeCrawlerPrefs.enabled}
          disabled={(privacyMode || !isDesk) && !realtimeCrawlerPrefs.enabled}
          onChange={e => setRealtimeCrawlerPrefs({ ...realtimeCrawlerPrefs, enabled: e.target.checked })} />
        {tr("允许工作空间联网发现资料", "Allow online resource discovery")}
      </label>
      <p>{!isDesk ? tr("联网发现在桌面版可用。", "Online discovery requires the desktop app.") :
        tr("按任务查找时可向服务提交查找词并抓取公开网页。可随时关闭，本机索引不受影响。",
          "A lookup may send search terms to the service and fetch public pages. Turn it off at any time without losing the local index.")}</p>
    </section>
    {isDesk && <>
      <ProxySettings key={webProxyPrefs.revision ?? 0} prefs={webProxyPrefs} apply={setWebProxyPrefs} privateMode={privacyMode} />
      <section className="settings-card">
        {permission("sceneFromOs", tr("从前台应用识别当前场景", "Infer context from the foreground app"))}
        {permission("windowsSignalsInBlend", tr("将场景用于本机偏好计算", "Use context in local preferences"))}
        <p>{tr("任一选项开启后，本页可读取前台应用与窗口标题。标题和程序路径不写入档案，关闭两项即停止。",
          "Either option allows this panel to read the active application and title. Titles and executable paths are excluded from your profile. Turn both off to stop.")}</p>
        {allowed && <>
          <button type="button" className="settings-btn" data-preview-window="" onClick={preview}>
            {tr("三秒后查看系统快照", "Preview in three seconds")}
          </button>
          {user.windowsSnapshot && <pre>{formatWindowsSnapshotForDisplay(user.windowsSnapshot)}</pre>}
        </>}
      </section>
    </>}
    <section className="settings-card ws-row">
      <label>{tr("设置语言", "Settings language")}
        <select value={user.uiLocale} disabled={privacyMode} onChange={e => setLanguage(e.target.value as AppLocale)}>
          <option value="zh-CN">简体中文</option><option value="en-US">English</option>
        </select>
      </label>
      <button type="button" className="settings-btn settings-btn--danger" data-settings-reset="" onClick={reset}>
        {tr("清除本机资料与授权", "Reset local data and permissions")}
      </button>
    </section>
  </>;
}
