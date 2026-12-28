import { profileAccess } from "../lib/profileAccess";
import { isRealtimeCrawlerClientEnabled } from "../lib/crawlClientPolicy";
import { useCallback, useEffect, useState } from "react";
import {
  fetchLlmConfig,
  saveLlmConfig,
  triggerCrawl,
  testServerConnection,
  fetchBrowseStatus
} from "../lib/llmAdminApi";
import { ModelManager } from "./ModelManager";
import {
  getServerConfigSync,
  setServerConfig,
  isDesktopSecureStore,
  hasLocalServer,
  getLocalServerBaseUrl,
  canDeployServer,
  deployServerCode,
  type PlaymateServerMode
} from "../lib/serverConfig";
import { tr } from "../en/tr";
import * as uiEn from "../en/ui";
import "./ServerLlmSettings.css";

type Flash = { kind: "ok" | "err" | "info"; text: string } | null;

export function ServerLlmSettings({ canCrawl }: { canCrawl: boolean }) {
  const initial = getServerConfigSync();
  const localAvailable = hasLocalServer();
  const localUrl = getLocalServerBaseUrl();
  // 服务连接
  const [serverMode, setServerMode] = useState<PlaymateServerMode>(initial.serverMode);
  const [remoteBaseUrl, setRemoteBaseUrl] = useState(initial.remoteBaseUrl);
  const [adminKey, setAdminKey] = useState(initial.adminKey);
  const [connFlash, setConnFlash] = useState<Flash>(null);
  const [testingConn, setTestingConn] = useState(false);
  const [deployFlash, setDeployFlash] = useState<Flash>(null);
  const [deploying, setDeploying] = useState(false);
  const [remoteDeployEnabled, setRemoteDeployEnabled] = useState<boolean | null>(null);

  const [generation, setGeneration] = useState(0);
  const [quality, setQuality] = useState<{ crawlEvalEnabled: boolean; qualityMin: number }>();
  const [legacyKey, setLegacyKey] = useState(false);
  const [llmFlash, setLlmFlash] = useState<Flash>(null);
  const [crawling, setCrawling] = useState(false);
  const [saving, setSaving] = useState(false);
  const dirty = serverMode !== initial.serverMode || remoteBaseUrl.trim() !== initial.remoteBaseUrl || adminKey.trim() !== initial.adminKey;

  useEffect(() => {
    let active = true;
    setQuality(undefined);
    setLegacyKey(false);
    void fetchLlmConfig().then(cfg => {
      if (!cfg || !active) return;
      setQuality({ crawlEvalEnabled: cfg.crawlEvalEnabled !== false, qualityMin: cfg.qualityMin ?? 0.35 });
      setLegacyKey(Boolean(cfg.apiKeyMasked || cfg.hasExtraHeaders));
    });
    return () => { active = false; };
  }, [generation]);

  const onTestConn = async () => {
    setTestingConn(true);
    setConnFlash(null);
    const r = await testServerConnection(remoteBaseUrl);
    setTestingConn(false);
    setConnFlash(
      r.ok
        ? {
            kind: "ok",
            text: tr(`连接正常 · 站点池 ${r.sites} · ${r.latencyMs}ms`, uiEn.server.connOk(r.sites, r.latencyMs))
          }
        : { kind: "err", text: tr(`连不上：${r.error}`, uiEn.server.connFail(r.error)) }
    );
  };

  // 远程模式 + 桌面：探测远端是否开启了一键部署
  useEffect(() => {
    if (dirty || serverMode !== "remote" || !canDeployServer()) {
      setRemoteDeployEnabled(null);
      return;
    }
    let alive = true;
    void fetchBrowseStatus().then((s) => {
      if (alive) setRemoteDeployEnabled(Boolean(s?.adminDeploy?.enabled));
    });
    return () => {
      alive = false;
    };
  }, [serverMode, dirty, generation]);

  const onDeploy = async () => {
    setDeploying(true);
    setDeployFlash(null);
    const r = await deployServerCode(remoteBaseUrl, adminKey);
    setDeploying(false);
    if (!r) {
      setDeployFlash({ kind: "err", text: tr("仅桌面版支持上传服务端代码。", uiEn.server.deployDeskOnly) });
    } else if (r.ok) {
      setDeployFlash({ kind: "ok", text: tr("已上传并触发服务端重启，约数秒后生效。", uiEn.server.deployOk) });
    } else {
      const hint =
        r.error === "deploy_disabled"
          ? tr("远端未开启：在服务器 ecosystem 加 BROWSE_ADMIN_DEPLOY=1 并重启。", uiEn.server.deployDisabled)
          : r.error === "unauthorized" || r.error === "no_api_key_set"
            ? tr("鉴权失败：检查访问密钥，且服务端需已设 BROWSE_API_KEY。", uiEn.server.deployAuth)
            : r.error || tr("未知错误", uiEn.server.unknownError);
      setDeployFlash({
        kind: "err",
        text: tr(`上传失败：${hint}`, uiEn.server.deployFail(hint))
      });
    }
  };

  const persistServer = useCallback(async () => {
    setSaving(true);
    setConnFlash(null);
    try {
      await setServerConfig({ serverMode, remoteBaseUrl: remoteBaseUrl.trim(), adminKey: adminKey.trim() });
      setAdminKey(getServerConfigSync().adminKey);
      setGeneration(v => v + 1);
      setLlmFlash(null);
      setConnFlash({ kind: "ok", text: tr("服务设置已保存。", "Service settings saved.") });
    } catch (error) {
      setConnFlash({ kind: "err", text: (error as Error).message });
    } finally {
      setSaving(false);
    }
  }, [serverMode, remoteBaseUrl, adminKey]);

  const saveOptions = async (clearKey = false) => {
    if (dirty || !quality || (clearKey && !window.confirm(tr("清除旧版接口的密钥与自定义请求头？", "Clear credentials for the legacy API?")))) return;
    setSaving(true);
    setLlmFlash(null);
    try {
      const saved = await saveLlmConfig(clearKey ? { apiKey: "__CLEAR__" } : quality);
      if (!saved) {
        setLlmFlash({ kind: "err", text: tr("保存失败，请检查服务连接与访问密钥。", "Check the server connection and access key.") });
        return;
      }
      if (clearKey) setGeneration(v => v + 1);
      setLlmFlash({ kind: "ok", text: clearKey
        ? tr("旧版接口密钥已清除。", "Legacy credentials cleared.")
        : tr("质检设置已更新。", "Crawl quality settings updated.") });
    } finally {
      setSaving(false);
    }
  };

  const onCrawl = async () => {
    if (!canCrawl || !profileAccess().online || !isRealtimeCrawlerClientEnabled()) return;
    setCrawling(true);
    setLlmFlash(null);
    const r = await triggerCrawl();
    setCrawling(false);
    if (r?.ok) {
      if (r.pending) {
        setLlmFlash({ kind: "info", text: tr("已在采集中，稍后刷新查看新增结果。", uiEn.server.llmCrawlPending) });
      } else {
        setLlmFlash({
          kind: "ok",
          text: tr(
            `采集完成 · 新增 ${r.added ?? 0} · 质检 ${r.evaluated ?? 0} · 低质跳过 ${r.skippedLowQuality ?? 0}`,
            uiEn.server.llmCrawlDone(r.added ?? 0, r.evaluated ?? 0, r.skippedLowQuality ?? 0)
          )
        });
      }
    } else {
      setLlmFlash({
        kind: "err",
        text: tr(
          `采集失败：${r?.error || "服务不可达/采集进行中"}`,
          uiEn.server.llmCrawlFail(r?.error || tr("服务不可达/采集进行中", uiEn.server.llmCrawlFailDefault))
        )
      });
    }
  };

  const flashCls = (f: Flash) => (f ? `sls-flash sls-flash-${f.kind}` : "sls-flash");

  return (
    <div className="server-llm-sheet">
      <div className="sls-status">
        <span className={`sls-dot ${serverMode === "local" ? (localAvailable ? "on" : "off") : remoteBaseUrl.trim() ? "on" : "off"}`} />
        {tr("服务：", uiEn.server.statusService)}
        {serverMode === "local"
          ? localAvailable
            ? tr(`本机内置 · ${localUrl}`, uiEn.server.statusLocalOk(localUrl))
            : tr("本机内置（启动中/不可用）", uiEn.server.statusLocalStarting)
          : remoteBaseUrl.trim() || tr("未设置（用内置静态站点池）", uiEn.server.statusRemoteUnset)}
      </div>

      {/* 1. 服务 */}
      <div className="sls-section">
        <div className="sls-section-title">{tr("服务连接", "Service connection")}</div>
        <div className="sls-row">
          <span className="sls-label">{tr("来源", uiEn.server.source)}</span>
          <label className="sls-radio">
            <input
              type="radio"
              disabled={!localAvailable}
              checked={serverMode === "local"}
              onChange={() => { setServerMode("local"); setConnFlash(null); }}
            />
            {tr("本机内置", uiEn.server.local)}
            {localAvailable
              ? tr("（推荐）", uiEn.server.localRecommended)
              : tr("〔桌面版可用〕", uiEn.server.localDeskOnlyBracket)}
          </label>
          <label className="sls-radio">
            <input
              type="radio"
              checked={serverMode === "remote"}
              onChange={() => { setServerMode("remote"); setConnFlash(null); }}
            />
            {tr("远程服务器", uiEn.server.remote)}
          </label>
        </div>
        {serverMode === "remote" ? (
          <>
            <label className="ws-field">
              <span>{tr("服务地址", uiEn.server.remoteUrl)}</span>
              <input
                type="text"
                value={remoteBaseUrl}
                placeholder={tr(
                  "https://example.com",
                  uiEn.server.remoteUrlPlaceholder
                )}
                onChange={(e) => { setRemoteBaseUrl(e.target.value); setAdminKey(""); setConnFlash(null); }}
              />
            </label>
            <label className="ws-field">
              <span>{tr("访问密钥（远程需鉴权时填）", uiEn.server.adminKey)}</span>
              <input
                type="password"
                value={adminKey}
                placeholder="BROWSE_API_KEY"
                onChange={(e) => { setAdminKey(e.target.value); setConnFlash(null); }}
              />
            </label>
            <div className="sls-actions">
              <button type="button" className="sls-btn" disabled={testingConn} onClick={onTestConn}>
                {testingConn ? tr("测试中…", uiEn.server.testingConn) : tr("测试连接", uiEn.server.testConn)}
              </button>
              {connFlash ? <span className={flashCls(connFlash)}>{connFlash.text}</span> : null}
            </div>
            {canDeployServer() ? (
              <div className="sls-actions">
                <button
                  type="button"
                  className="sls-btn"
                  disabled={dirty || deploying || remoteDeployEnabled === false || !remoteBaseUrl.trim()}
                  onClick={onDeploy}
                  title={
                    remoteDeployEnabled === false
                      ? tr("远端未开启 BROWSE_ADMIN_DEPLOY=1", uiEn.server.deployDisabledTitle)
                      : undefined
                  }
                >
                  {deploying
                    ? tr("上传中…", uiEn.server.deploying)
                    : tr("上传/更新服务端代码", uiEn.server.deploy)}
                </button>
                {remoteDeployEnabled === false ? (
                  <span className="sls-flash sls-flash-info">
                    {tr("远端未开启（需 BROWSE_ADMIN_DEPLOY=1）", uiEn.server.deployDisabledHint)}
                  </span>
                ) : null}
                {deployFlash ? <span className={flashCls(deployFlash)}>{deployFlash.text}</span> : null}
              </div>
            ) : null}
          </>
        ) : (
          <p className="muted small">{tr("本机内置服务随应用启动，loopback 本地访问、无需密钥与公网。", uiEn.server.localHint)}</p>
        )}
        <div className="sls-actions">
          <button type="button" className="sls-btn sls-btn-primary" disabled={saving || !dirty} onClick={persistServer}>
            {tr("保存服务连接", "Save connection")}
          </button>
          {connFlash ? <span role="status" className={flashCls(connFlash)}>{connFlash.text}</span> : null}
        </div>
        <p className="muted small">{isDesktopSecureStore()
          ? tr("桌面版加密保存服务访问密钥。", "Desktop encrypts the service access key.")
          : tr("服务连接设置保存在此浏览器中。", "Connection settings are stored in this browser.")}</p>
      </div>

      {dirty ? (
        <p className="sls-warn">{tr("保存新连接后即可管理该服务的模型和质检设置。", "Save the new connection to manage its models and crawl settings.")}</p>
      ) : <>
        <ModelManager key={generation} />
        {quality && <div className="sls-section" style={{ marginTop: 16 }}>
          <div className="sls-section-title">{tr("网页质检", "Crawl quality")}</div>
          <div className="sls-row">
            <label className="sls-check">
              <input type="checkbox" checked={quality.crawlEvalEnabled}
                onChange={e => setQuality({ ...quality, crawlEvalEnabled: e.target.checked })} />
              {tr("使用模型质检", "Use a model for crawl QA")}
            </label>
            <label className="sls-label">{tr("质量阈值", uiEn.server.llmQualityMin)}{" "}
              <input className="sls-num" type="number" min={0} max={1} step={0.05} value={quality.qualityMin}
                onChange={e => setQuality({ ...quality, qualityMin: Math.max(0, Math.min(1, Number(e.target.value))) })} />
            </label>
          </div>
          <div className="sls-actions">
            <button type="button" className="sls-btn" disabled={saving} onClick={() => void saveOptions()}>
              {tr("保存质检设置", "Save crawl settings")}
            </button>
            <button type="button" className="sls-btn" disabled={!canCrawl || crawling || saving} onClick={onCrawl}>
              {crawling ? tr("采集中…", uiEn.server.crawling) : tr("立即采集一轮", uiEn.server.llmCrawl)}
            </button>
            {legacyKey && <button type="button" className="sls-btn sls-btn-ghost" disabled={saving} onClick={() => void saveOptions(true)}>
              {tr("清除旧版接口密钥", "Clear legacy credentials")}
            </button>}
          </div>
          {!canCrawl && <p>{tr("采集需要在「隐私与联网」中允许联网发现，且未开启代理。", "Allow discovery in Privacy & network and disable the proxy to crawl.")}</p>}
          {llmFlash && <span role="status" className={flashCls(llmFlash)}>{llmFlash.text}</span>}
        </div>}
      </>}
    </div>
  );
}
