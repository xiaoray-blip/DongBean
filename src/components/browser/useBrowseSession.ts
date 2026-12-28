import {useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction} from "react";
import {tr} from "../../en/tr";
import {setRealtimeCrawlerClientEnabled} from "../../lib/crawlClientPolicy";
import {applyWebProxyConfig} from "../../lib/hostBridge";
import {setLearningPrivacy} from "../../lib/learningClient";
import {flushPersonalData, pausePersonalMemory, resumePersonalMemory} from "../../lib/personalSession";
import {stopNetworkSession} from "../../lib/profileAccess";
import {
  canDiscover, changeCrawler, changeProxy, mergeNetworkSettings, type RealtimeCrawlerPrefs
} from "../../lib/networkConsent";
import {loadState, saveState, type UserState, type WebProxyPrefs} from "../../lib/store";

export type BrowseSession = {
  user: UserState;
  setUser: Dispatch<SetStateAction<UserState>>;
  isDesk: boolean;
  showToast: (msg:string, durationMs?:number) => void;
};

// A network operation requires the active profile and exact proxy settings
// acknowledged by the desktop bridge. Opening settings does not start a crawl.
export function useBrowseSession({
  user, setUser, isDesk, showToast
}: BrowseSession) {
  const proxyFeedback = useRef(false);
  const [confirmedNetwork, setConfirmedNetwork] = useState<WebProxyPrefs | null>(null);
  const crawlNetworkReady = isDesk && confirmedNetwork === user.webProxyPrefs &&
    canDiscover(user.realtimeCrawlerPrefs, user.webProxyPrefs, user.privacyMode);

  useLayoutEffect(() => {
    setLearningPrivacy(Boolean(user.privacyMode));
    if(!window.dongBeanEngine)return () => setLearningPrivacy(true);
  }, [user.privacyMode,user.profileEpoch]);

  useEffect(() => {
    if (user.privacyMode) return;
    void resumePersonalMemory().catch(() => {});
    const flush = () => { if (document.hidden) flushPersonalData(); };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flushPersonalData);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flushPersonalData);
      pausePersonalMemory();
    };
  }, [user.privacyMode, user.profileEpoch]);

  useLayoutEffect(() => {
    if (!crawlNetworkReady) {
      stopNetworkSession();
      return;
    }
    setRealtimeCrawlerClientEnabled(true);
    return stopNetworkSession;
  }, [crawlNetworkReady, user.privacyMode, user.realtimeCrawlerPrefs, user.webProxyPrefs, user.profileEpoch]);

  // These switches persist immediately. The normal debounced write cannot
  // resurrect an older grant while another window is receiving this change.
  const commit = useCallback((change: { crawler: RealtimeCrawlerPrefs } | { proxy: WebProxyPrefs }) => {
    stopNetworkSession();
    const saved = loadState();
    if (saved.profileEpoch > user.profileEpoch) {
      setUser(saved);
      return;
    }
    const current = mergeNetworkSettings({ ...saved, webProxyPrefs: user.webProxyPrefs, realtimeCrawlerPrefs: user.realtimeCrawlerPrefs }, saved);
    const enabling = "crawler" in change ? change.crawler.enabled : change.proxy.enabled;
    if (enabling && (current.privacyMode || (current.privacyRevision ?? 0) !== (user.privacyRevision ?? 0) ||
        ("crawler" in change ? current.realtimeCrawlerPrefs.revision !== user.realtimeCrawlerPrefs.revision :
          current.webProxyPrefs.revision !== user.webProxyPrefs.revision))) {
      setUser(current);
      showToast(tr("权限已变化，请核对当前设置。", "Permissions changed. Check the current settings."));
      return;
    }
    const next = "crawler" in change
      ? { ...current, realtimeCrawlerPrefs: changeCrawler(current.realtimeCrawlerPrefs, change.crawler) }
      : { ...current, webProxyPrefs: changeProxy(current.webProxyPrefs, change.proxy) };
    try {
      saveState(next);
    } catch {
      showToast(tr("无法保存网络设置，请检查本机存储。", "Network settings could not be saved. Check local storage."));
      if ("crawler" in change ? change.crawler.enabled : change.proxy.enabled) return;
    }
    setUser(next);
    return next;
  }, [user, setUser, showToast]);

  const setWebProxyPrefs = useCallback((proxy: WebProxyPrefs) => {
    if (proxy.enabled && !proxy.proxyRules.trim()) {
      showToast(tr("请先填写代理地址。", "Enter a proxy address first."));
      return;
    }
    proxyFeedback.current = Boolean(commit({ proxy }));
  }, [commit, showToast]);

  const setRealtimeCrawlerPrefs = useCallback((crawler: RealtimeCrawlerPrefs) => {
    const next = commit({ crawler });
    if (!next) return;
    const message = !next.realtimeCrawlerPrefs.enabled
      ? tr("本客户端已停止实时爬取。服务器定时任务由管理员控制。", "Client crawling stopped. Server schedules are managed separately.")
      : next.privacyMode || next.webProxyPrefs.enabled
        ? tr("已开启，隐私模式或代理生效时暂停抓取。", "Enabled. Discovery pauses while private mode or a proxy is active.")
        : tr("已允许联网发现资料", "Online discovery allowed");
    showToast(message, 1400);
  }, [commit, showToast]);

  useEffect(() => {
    if (!isDesk) return;
    const next = user.webProxyPrefs;
    let active = true;
    void applyWebProxyConfig(next).catch(() => false).then(ok => {
      if (!active) return;
      setConfirmedNetwork(ok ? next : null);
      if (!proxyFeedback.current) return;
      proxyFeedback.current = false;
      if (!ok) showToast(tr("代理设置未生效，自动抓取已暂停", "Proxy update failed. Automatic crawling is paused."));
      else if (next.enabled) showToast(tr("网页加速已启用，自动抓取已暂停", "Web proxy enabled. Automatic crawling is paused."));
      else showToast(tr("网页代理已关闭", "Web proxy disabled"));
    });
    return () => { active = false; };
  }, [isDesk, user.webProxyPrefs, user.profileEpoch, showToast]);

  return {crawlNetworkReady, setWebProxyPrefs, setRealtimeCrawlerPrefs};
}
