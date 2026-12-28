import { useEffect, useRef, useState } from "react";
import { tr } from "../../en/tr";
import { clearBrowseHistory, loadBrowseHistory, removeBrowseHistoryItem } from "../../lib/browseHistory";
import { hostKeyFromHref } from "../../lib/browseSiteIdentity";
import { fetchCrawlStatus, startDesktopCrawl, type CrawlStatus } from "../../lib/crawlBridge";
import { addToHomeBrowseLibrary, removeFromHomeBrowseLibrary, type HomeSavedSite } from "../../lib/homeBrowseLibrary";
import { runLocalSearchWithCrawl, type LocalSearchHit } from "../../lib/localSearch";
import { getCatalog, inferBrowseTheme } from "../../lib/regionBundle";
import { buildSearchUrlFromTemplate, isBuiltinSearchEngineEnabled } from "../../lib/searchEnginePrefs";
import { getWebSearchEngines } from "../../lib/searchEngineRegistry";
import { loadState, type UserState } from "../../lib/store";
import { profileAccess } from "../../lib/profileAccess";
import { realtimeCrawlSignal } from "../../lib/crawlClientPolicy";
import { siteUrl } from "../../lib/workflows";
import { AssistSearchEngineSettings } from "../AssistSearchEngineSettings";
import { LocalKnowledge } from "../LocalKnowledge";

type Props = {
  user: UserState;
  canCrawl: boolean;
  save: (changes: Partial<Pick<UserState, "homeBrowseLibrary" | "homeBrowsePrefs" | "searchEnginePrefs">>) => void;
  onClose: () => void;
};
type Source = { href: string; title: string };

export default function Resources({ user, save, onClose, canCrawl }: Props) {
  const { homeBrowseLibrary: library, homeBrowsePrefs: prefs, searchEnginePrefs: engines } = user;
  const [history, setHistory] = useState(loadBrowseHistory);
  const [knowledge, showKnowledge] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<LocalSearchHit[]>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<CrawlStatus | null>(null);
  const [error, setError] = useState("");
  const ticket = useRef(0);
  useEffect(() => {
    let active = true;
    void fetchCrawlStatus().then(s => { if (active) setStatus(s); }).catch(() => {});
    return () => { active = false; ticket.current++; };
  }, []);
  const indexing = useRef(false);
  const [starting, setStarting] = useState(false);
  useEffect(() => () => {
    if (indexing.current) void window.playmateDesktop?.crawlStop?.().catch(() => {});
  }, []);
  useEffect(() => {
    if (!status?.running) return;
    let active = true;
    const timer = window.setInterval(() => {
      void fetchCrawlStatus().then(next => {
        if (!active) return;
        setStatus(next);
        if (!next?.running) indexing.current = false;
      }).catch(() => {});
    }, 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [status?.running]);
  async function expandIndex() {
    const signal = realtimeCrawlSignal();
    if (!canCrawl || !current() || !profileAccess().online || !signal || signal.aborted || starting) return;
    const seeds = getCatalog().map(m => siteUrl(m.externalUrl ?? "")).filter(Boolean);
    if (!seeds.length) return;
    indexing.current = true;
    const stop = () => {
      if (indexing.current) void window.playmateDesktop?.crawlStop?.().catch(() => {});
      indexing.current = false;
    };
    signal.addEventListener("abort", stop, { once: true });
    setStarting(true);
    try {
      const result = await startDesktopCrawl(seeds);
      if (signal.aborted || !current()) return stop();
      if (!result.ok) throw Error();
      setStatus(await fetchCrawlStatus());
    } catch {
      stop();
      setError(tr("索引未能扩展。", "Could not expand the index."));
    } finally {
      setStarting(false);
    }
  }
  function current() {
    const state = loadState();
    return !state.privacyMode && state.profileEpoch === user.profileEpoch && state.privacyRevision === user.privacyRevision;
  }
  function open(href: string) {
    const url = siteUrl(href);
    if (!url || !current()) return;
    onClose();
    window.dispatchEvent(new CustomEvent("dongbean:inside-link", { detail: url }));
  }
  async function search() {
    const q = query.trim();
    if (!q || !current()) return;
    const id = ++ticket.current;
    setBusy(true);
    setError("");
    try {
      const hits = await runLocalSearchWithCrawl(q);
      if (id === ticket.current && current()) setFound(hits.filter(hit => siteUrl(hit.href)));
    } catch {
      if (id === ticket.current) setError(tr("本机索引暂不可用。", "Local index unavailable."));
    } finally {
      if (id === ticket.current) setBusy(false);
    }
  }
  function bookmark(item: Source, kind: HomeSavedSite["kind"]) {
    const href = siteUrl(item.href);
    if (!href) return;
    const host = hostKeyFromHref(href);
    const title = item.title.trim() || host;
    const previous = library.items.find(entry => entry.host === host && entry.kind === kind);
    if (previous && previous.href !== href && !window.confirm(tr("替换这个站点已保存的页面吗？", "Replace the saved page for this site?"))) return;
    save({ homeBrowseLibrary: addToHomeBrowseLibrary(library, { kind, title, href, host, theme: inferBrowseTheme({ href, title }) }) });
  }
  const blocked = [...new Set([...Object.keys(prefs.hostBlockedAt),
    ...Object.keys(prefs.hostCooldownUntil).filter(host => prefs.hostCooldownUntil[host] > Date.now())])];
  function block(host: string, hide: boolean) {
    const hostBlockedAt = { ...prefs.hostBlockedAt };
    const hostCooldownUntil = { ...prefs.hostCooldownUntil };
    if (hide) hostBlockedAt[host] = Date.now();
    else { delete hostBlockedAt[host]; delete hostCooldownUntil[host]; }
    save({ homeBrowsePrefs: { ...prefs, hostBlockedAt, hostCooldownUntil } });
  }
  const q = query.trim();
  const direct = /^https:\/\//i.test(q) && siteUrl(q);
  const labels = { favorite: tr("收藏", "Favorites"), later: tr("稍后查看", "Read later") };
  function entry(item: Source, remove?: () => void) {
    const host = hostKeyFromHref(item.href);
    return (
      <li key={item.href} className="ws-row">
        <button type="button" className="ws-source" title={item.href} disabled={!siteUrl(item.href)}
          onClick={() => open(item.href)}>{item.title || host}<small>{host}</small></button>
        {remove ? <button type="button" className="settings-btn" onClick={remove}>{tr("移除", "Remove")}</button> : <>
          <button type="button" className="settings-btn" onClick={() => bookmark(item, "favorite")}>{labels.favorite}</button>
          <button type="button" className="settings-btn" onClick={() => bookmark(item, "later")}>{labels.later}</button>
          {!blocked.includes(host) && <button type="button" className="settings-btn" onClick={() => block(host, true)}>
            {tr("不再推荐", "Hide from suggestions")}</button>}
        </>}
      </li>
    );
  }

  if (knowledge) return <LocalKnowledge onClose={() => showKnowledge(false)} onOpen={open} />;
  return <>
    <section className="settings-card">
      <div className="ws-row">
        <strong>{tr("本机索引", "Local index")}</strong>
        {status && <span>{tr(`${status.pageCount} 页 · ${status.hostCount} 个站点`, `${status.pageCount} pages · ${status.hostCount} sites`)}</span>}
        {status && <button type="button" data-expand-index="" disabled={!status.running && (!canCrawl || starting)}
          className="settings-btn" onClick={() => {
            if (!status.running) void expandIndex();
            else void window.playmateDesktop?.crawlStop?.().then(() => fetchCrawlStatus()).then(setStatus).catch(() => {});
          }}>{status.running ? tr("停止扩展", "Stop indexing") : tr("扩展本机索引", "Expand local index")}</button>}
        <button data-knowledge-open="" type="button" className="settings-btn" onClick={() => showKnowledge(true)}>
          {tr("本地知识库", "Local knowledge")}</button>
      </div>
      <form className="ws-row" onSubmit={e => { e.preventDefault(); void search(); }}>
        <input data-resource-search="" type="search" aria-label={tr("关键词或网址", "Query or URL")}
          placeholder={tr("输入关键词或 HTTPS 网址", "Enter keywords or an HTTPS address")}
          autoComplete="off" maxLength={1200} value={query} onChange={e => {
            ticket.current++;
            setBusy(false);
            setQuery(e.target.value);
            setFound(undefined);
            setError("");
          }} />
        <button type="submit" className="settings-btn settings-btn--primary" disabled={!q || busy}>
          {tr("查本机", "Find locally")}</button>
      </form>
      <p>{tr("查询仅在本机运行。打开网址或选择外部引擎时才会访问相应站点。",
        "Search runs locally. Opening a result or selecting an external engine contacts that site.")}</p>
      {error && <span role="alert">{error}</span>}
      {direct && <ul>{entry({ href: direct, title: hostKeyFromHref(direct) })}</ul>}
      {found && <>
        {!found.length && <p role="status">{tr("本机暂无匹配。", "No local matches.")}</p>}
        <ul>{found.map(hit => entry(hit))}</ul>
      </>}
      {q && !direct && <details>
        <summary>{tr("用外部引擎查找", "Search on another site")}</summary>
        <div className="ws-row">
          {getWebSearchEngines().filter(e => isBuiltinSearchEngineEnabled(engines, e.id)).map(e =>
            <button type="button" key={e.id} className="settings-btn" onClick={() => open(e.href(q))}>{e.label}</button>)}
          {engines.customEngines.map(e =>
            <button type="button" key={e.id} className="settings-btn" onClick={() => open(buildSearchUrlFromTemplate(e.template, q))}>{e.label}</button>)}
        </div>
      </details>}
      <AssistSearchEngineSettings prefs={engines} onChange={searchEnginePrefs => save({ searchEnginePrefs })} />
    </section>
    <section className="settings-card">
      {(["favorite", "later"] as const).map(kind => {
        const items = library.items.filter(i => i.kind === kind);
        return <details key={kind}>
          <summary>{labels[kind]} · {items.length}</summary>
          <ul>{items.map(item => entry(item, () => save({
            homeBrowseLibrary: removeFromHomeBrowseLibrary(library, kind, item.host)
          })))}</ul>
        </details>;
      })}
      <details>
        <summary>{tr("不再推荐的站点", "Hidden sites")} · {blocked.length}</summary>
        <ul>{blocked.map(host => <li className="ws-row" key={host}>
          {host}<button type="button" className="settings-btn" onClick={() => block(host, false)}>{tr("恢复", "Restore")}</button>
        </li>)}</ul>
      </details>
      {history.length > 0 && <details>
        <summary>{tr("历史记录", "History")} · {history.length}</summary>
        <ul>{history.map(item => entry(item, () => { if (current()) setHistory(removeBrowseHistoryItem(item.host)); }))}</ul>
        <button type="button" className="settings-btn" onClick={() => {
          if (current() && window.confirm(tr("清空网页历史记录？", "Clear page history?"))) setHistory(clearBrowseHistory());
        }}>{tr("清空记录", "Clear history")}</button>
      </details>}
    </section>
  </>;
}
