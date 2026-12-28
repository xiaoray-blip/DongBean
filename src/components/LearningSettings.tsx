import { useId, useLayoutEffect, useRef, useState } from "react";
import { tr } from "../en/tr";
import { getAppLocale } from "../lib/appLocale";
import { manageLearning, type LearningAction, type LearningStatus } from "../lib/learningClient";
import { RankReview } from "./RankReview";
import "./LearningSettings.css";

const datasets = [
  ["corpus", "公开正文", "Public articles"],
  ["index", "索引", "Index entries"],
  ["sample", "训练样本", "Training samples"],
  ["pair", "偏好对", "Preference pairs"],
  ["adapter", "模型适配器", "Model adapters"],
  ["cache", "缓存", "Cache entries"],
  ["eval", "评测记录", "Evaluations"]
] as const;

function validStatus(data: LearningStatus) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  return typeof data.available === "boolean" && typeof data.granted === "boolean" &&
    typeof data.active === "boolean" && (!data.active || (data.granted && data.available)) &&
    (data.since === null || count(data.since) && Number.isFinite(new Date(data.since).getTime())) &&
    count(data.bytes) && data.counts && !Array.isArray(data.counts) &&
    datasets.every(([key]) => count(data.counts[key])) && Object.values(data.counts).every(count);
}

function capacity(bytes: number) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return bytes.toLocaleString(getAppLocale(), { maximumFractionDigits: 1 }) + " " + units[i];
}

// Accept a bare domain only. Never infer a deletion target from pasted page data.
function domainForRemoval(input: string) {
  if (input.length > 255 || /[^\x20-\x7e]/.test(input)) return "";
  const host = input.trim().toLowerCase().replace(/\.$/, "");
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2 || !labels.every(label =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return "";
  if (!/^[a-z]/.test(labels.at(-1)!) ||
      /\.(?:localhost|local|internal|lan|intranet|private|home|localdomain|corp|arpa|onion|invalid)$/.test(host)) return "";
  return host;
}

function Consent({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="learning-settings__confirm" role="group" aria-label={tr("学习授权说明", "Learning permission")}>
      <strong>{tr("开启后会保存什么？", "What will be saved?")}</strong>
      <p>{tr("只从开启后的新记录中提取公开网页的脱敏正文和阅读行为标签，用于本机检索和改进推荐。排序样本包含站点域名、展示时间、主题词摘要和当时的评分，训练需要单独点击。",
        "New activity can provide redacted public page text and reading labels for local search and recommendations. Ranking samples include the domain, time shown, hashed topics and scores. Training requires a separate click.")}</p>
      <p>{tr("排除隐私浏览、登录后页面、键盘输入和表单内容。资料加密保存在本机咚豆用户数据目录的 learning 文件夹。",
        "Private browsing, signed-in pages, keystrokes and forms are excluded. Data is encrypted in the learning folder under DongBean’s local user data directory.")}</p>
      <p>{tr("关闭开关即可撤销授权并停止新增。已有资料可在下方按域名删除，或全部清除。",
        "Switch off to withdraw permission and stop collection. Delete existing data below by domain or clear it all.")}</p>
      <div className="learning-settings__actions">
        <button className="settings-btn" type="button" data-learning-action="cancel" onClick={onCancel}>{tr("取消", "Cancel")}</button>
        <button className="settings-btn settings-btn--primary" type="button" data-learning-action="grant" onClick={onConfirm}>
          {tr("同意并继续", "Agree and continue")}
        </button>
      </div>
    </div>
  );
}

type Prompt = { action: "grant" | "clear" } | { action: "removeHost"; host: string };

function LearningControls() {
  const [status, setStatus] = useState<LearningStatus>();
  const [busy, setBusy] = useState<LearningAction>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [host, setHost] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const request = useRef<{ action: LearningAction }>();
  const domainId = useId();

  function resetPrompt() {
    setPrompt(undefined);
    setMessage(undefined);
  }

  async function run(action: LearningAction, domain?: string) {
    // Revocation takes priority over native file dialogs. An older response
    // must never change the switch or republish data after private teardown.
    if (request.current && (action !== "revoke" || request.current.action === "revoke")) return;
    const ticket = { action };
    request.current = ticket;
    setBusy(action);
    resetPrompt();
    try {
      const result = await manageLearning(action, domain);
      if (request.current !== ticket) return;
      if (!result) {
        if (action === "status") throw Error();
        setMessage({ text: tr("操作已取消。", "Cancelled.") });
        return;
      }
      if (!validStatus(result)) throw Error();
      setStatus(result);
      if (action === "removeHost" || action === "clear") setHost("");
      if (action === "status") return;
      const notice = {
        grant: tr("已授权。", "Permission granted."),
        revoke: tr("已撤销授权，保留已有学习资料。", "Permission withdrawn. Existing data was kept."),
        backup: tr("已保存加密备份。", "Encrypted backup saved."),
        restore: tr("学习资料已恢复。", "Learning data restored."),
        removeHost: tr("已清除相关学习资料。", "Related learning data cleared."),
        clear: tr("已清除全部学习资料并撤销授权。", "Learning data cleared and permission withdrawn.")
      };
      setMessage({ text: notice[action] });
    } catch {
      if (request.current !== ticket) return;
      if (action === "revoke" || action === "clear") setStatus(undefined);
      setMessage({ error: true, text: tr("无法完成操作，请重试。", "Could not complete this action. Try again.") });
    } finally {
      if (request.current === ticket) {
        request.current = undefined;
        setBusy(undefined);
      }
    }
  }

  useLayoutEffect(() => {
    void run("status");
    return () => { request.current = undefined; };
  }, []);

  const feedback = message && <p className="learning-settings__notice" role={message.error ? "alert" : "status"}>{message.text}</p>;
  const clearControls = (
    <>
      <button className="settings-btn settings-btn--danger" type="button" data-learning-action="clear" disabled={Boolean(busy)}
        onClick={() => { resetPrompt(); setPrompt({action:"clear"}); }}>
        {tr("清除全部学习资料并撤销授权", "Clear all learning data and withdraw permission")}
      </button>
      {prompt && prompt.action !== "grant" && (
        <div className="learning-settings__confirm">
          {prompt.action === "removeHost"
            ? <p>{tr("将删除与", "Delete records for")} <bdi>{prompt.host}</bdi> {tr("及其子域名有关的资料，含与其他站点共用的记录。未按域名区分的模型、缓存和评测资料也会清除，无法撤销。",
              "and its subdomains? Shared records and any models, caches or evaluations without a domain will also be removed. This cannot be undone.")}</p>
            : <p>{tr("将永久清除本机全部学习资料并撤销授权。另存的加密备份需自行删除。",
              "Permanently clear all local learning data and withdraw permission? Saved backup files must be deleted separately.")}</p>}
          <div className="learning-settings__actions">
            <button className="settings-btn" type="button" data-learning-action="cancel" onClick={resetPrompt}>{tr("取消", "Cancel")}</button>
            <button className="settings-btn settings-btn--danger" type="button" data-learning-action="confirm"
              onClick={() => void run(prompt.action, prompt.action === "removeHost" ? prompt.host : undefined)}>{tr("确认删除", "Confirm deletion")}</button>
          </div>
        </div>
      )}
    </>
  );
  if (!status) {
    if (busy) return <span role="status">{busy === "clear"
      ? tr("正在清除学习资料…", "Clearing learning data…")
      : tr("正在读取学习设置…", "Reading learning settings…")}</span>;
    return (
      <>
        {feedback}
        <p>{tr("若学习资料库无法读取，可单独清除它，其他偏好设置会保留。",
          "If the learning library cannot be read, clear it without resetting your other preferences.")}</p>
        <div className="learning-settings__actions">
          <button type="button" className="settings-btn" data-learning-action="status" onClick={() => void run("status")}>
            {tr("重试", "Retry")}
          </button>
          {clearControls}
        </div>
      </>
    );
  }

  const empty = Object.values(status.counts).every(n => n === 0);
  const enabled = status.granted;
  const label = tr("用浏览信号改进本地模型", "Improve the local model with browsing signals");
  const description = !status.available
    ? tr("采集尚未开放，仍可管理已有学习资料。", "Collection is not yet available. You can still manage existing data.")
    : !enabled ? tr("默认关闭。开启前会说明保存范围和清除方式。", "Off by default. Review collection and deletion options before enabling.")
    : status.active ? tr("正在使用新记录。", "Using new activity.") : tr("已授权，采集已暂停。", "Permission granted. Collection is paused.");

  return (
    <>
      <div className="learning-settings__header">
        <strong>{label}</strong>
        <button type="button" role="switch" aria-label={label} aria-checked={enabled} data-learning-switch=""
          className="settings-btn learning-settings__switch"
          disabled={enabled ? busy === "revoke" : Boolean(busy) || !status.available}
          onClick={() => {
            if (enabled) { void run("revoke"); return; }
            resetPrompt();
            if (prompt?.action !== "grant") setPrompt({ action: "grant" });
          }}>
          {enabled ? tr("已开启", "On") : tr("已关闭", "Off")}
        </button>
      </div>
      <p>{description}
        {enabled && status.since != null && <> {tr("授权日期", "Allowed since")} {new Date(status.since).toLocaleDateString(getAppLocale())}</>}
      </p>
      {prompt?.action === "grant" && <Consent onCancel={resetPrompt} onConfirm={() => void run("grant")} />}
      <details onToggle={e => { if (!e.currentTarget.open && prompt?.action !== "grant") setPrompt(undefined); }}>
        <summary data-learning-management="">{tr("管理学习资料", "Manage learning data")} · {capacity(status.bytes)}</summary>
        <dl>
          {datasets.map(([key, zh, en]) => <div key={key}><dt>{tr(zh,en)}</dt><dd>{status.counts[key] ?? "—"}</dd></div>)}
        </dl>
        <div className="learning-settings__actions">
          <button className="settings-btn" type="button" data-learning-action="backup" disabled={Boolean(busy) || empty}
            onClick={() => void run("backup")}>{tr("保存加密备份", "Save encrypted backup")}</button>
          <button className="settings-btn" type="button" data-learning-action="restore" disabled={Boolean(busy) || !status.active || !empty}
            onClick={() => void run("restore")}>{tr("从备份恢复", "Restore from backup")}</button>
        </div>
        <p>{tr("备份仅限本机同一 Windows 账户使用。恢复前须开启授权且资料库为空。备份不含授权，可能恢复曾删除的资料。",
          "Use the same Windows account on this computer. Restore requires active permission and an empty library. Backups exclude consent and can bring back deleted records.")}</p>
        <form onSubmit={e => {
          e.preventDefault();
          if (busy || empty) return;
          const domain = domainForRemoval(host);
          resetPrompt();
          if (domain) setPrompt({ action: "removeHost", host: domain });
          else setMessage({ error:true, text:tr("请填写完整域名，不含网址路径或端口。", "Enter a domain without a scheme, path or port.") });
        }}>
          <label htmlFor={domainId}>{tr("按域名删除", "Delete by domain")}</label>
          <div className="learning-settings__actions">
            <input className="settings-input" id={domainId} autoComplete="off" autoCapitalize="none" spellCheck={false}
              placeholder="example.com" disabled={Boolean(busy) || empty} value={host}
              onChange={e => { setHost(e.target.value); resetPrompt(); }} />
            <button className="settings-btn" data-learning-action="removeHost" type="submit" disabled={Boolean(busy) || empty || !host.trim()}>
              {tr("删除", "Delete")}
            </button>
          </div>
        </form>
        {clearControls}
      </details>
      {status.active && !busy && window.playmateDesktop?.ranking && <RankReview />}
      {feedback}
    </>
  );
}

export function LearningSettings({ privateMode }: { privateMode: boolean }) {
  return (
    <section data-learning-settings="" aria-label={tr("数据与模型", "Data & models")}>
      <h3 className="settings-group-label">{tr("数据与模型", "Data & models")}</h3>
      <div className="settings-card learning-settings">
        {privateMode ? <span data-learning-private="">{tr("隐私模式下暂停本地学习和资料管理。", "Private mode pauses local learning and data management.")}</span>
          : <LearningControls />}
      </div>
    </section>
  );
}
