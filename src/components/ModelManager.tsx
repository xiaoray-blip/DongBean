import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {CapabilityHistory} from "../platform/adaptive/CapabilityHistory";
import { tr } from "../en/tr";
import { getAppLocale, subscribeAppLocale } from "../lib/appLocale";
import { getLlmProviderPresets } from "../lib/regionBundle";
import {
  fetchModelRoutes, isLocalModelUrl, modelService, testModelProfile, validModelUrl,
  type ModelEngine, type ModelInput, type ModelProfile, type ModelRoutes, type ModelService, type RoutingDraft
} from "../lib/modelManager";
import "./ModelManager.css";

type Notice = { text: string; error?: boolean };
type Edit = ModelInput & { headers: string; clear: boolean; makeGlobal: boolean };
type State = { service: ModelService; routes: ModelRoutes };
type Panel = "library" | "engines";
const english: Record<string, string> = {
  companion: "DongBean chat", needs: "Needs & onboarding", personalization: "Preference interview",
  design: "Workspace design", study: "Document study", workflow: "Workflow steps", tools: "Tool creation",
  planning: "Action planning", research: "Research", software: "Software creation", refine: "Refinement",
  learning: "Learning & practice", projects: "Projects", vision: "Vision", webAssistant: "Web assistant",
  plugins: "Plugin generation & repair", crawler: "Crawl quality", themes: "Topic discovery",
  official: "Official sites", recommendations: "Personal recommendations"
};
const englishReasons: Record<string,string> = {
  "内置模型仅供桌面服务使用。": "Desktop service required",
  "未允许云端推理。": "Cloud processing is off",
  "原网页接口尚未配置。": "No legacy API configured",
  "请为此接口填写密钥或认证请求头。": "API key or authentication headers required",
  "未授权云端个性推荐，使用本地规则。": "Personal data sharing is off. Using local rules.",
  "请选择支持图片输入的模型。": "Requires image input"
};
const engineName = (engine: ModelEngine) => tr(engine.label, english[engine.id] || engine.label);

function profileFields(p: ModelProfile | Edit): ModelInput {
  return { id: p.id, provider: p.provider, label: p.label, baseUrl: p.baseUrl,
    model: p.model, jsonMode: p.jsonMode, temperature: p.temperature ?? null, vision: p.vision };
}

function prepareProfile(form: Edit) {
  const p = profileFields(form);
  p.baseUrl = p.baseUrl.trim();
  p.model = p.model.trim();
  p.label = p.label.trim() || p.model.slice(0, 48);
  if (!p.model) throw Error(tr("请填写服务中的模型名称。", "Enter the model name used by the service."));
  if (!validModelUrl(p.baseUrl)) throw Error(tr(
    "请填写不含密码、查询参数或锚点的 HTTPS 地址。本机回环地址也可以用 HTTP。",
    "Use HTTPS without credentials, query strings or fragments. Loopback URLs can also use HTTP."));
  if (form.clear) {
    p.apiKey = "__CLEAR__";
    p.extraHeaders = {};
  } else {
    if (form.apiKey?.trim()) p.apiKey = form.apiKey.trim();
    if (form.headers.trim()) {
      try {
        const headers = JSON.parse(form.headers);
        if (!headers || Array.isArray(headers) || typeof headers !== "object" ||
          Object.keys(headers).length > 12 || Object.entries(headers).some(([k, v]) =>
            !/^[a-z0-9_-]{1,64}$/i.test(k) || typeof v !== "string" || v.length > 400 || /[\r\n]/.test(v))) throw Error();
        p.extraHeaders = headers;
      } catch {
        throw Error(tr("请求头请使用 JSON 对象，最多 12 项，值须为单行文本。", "Use a JSON object with up to 12 single-line text headers."));
      }
    }
  }
  return p;
}

function profileName(p: ModelProfile) {
  return p.label === p.model ? p.label : p.label + " · " + p.model;
}

function targetName(routes: ModelRoutes, id: string) {
  if (id === "auto") return tr("原有设置", "Original settings");
  if (id === "builtin") return tr("本机内置", "Built-in model");
  if (id === "legacy") return tr("原网页接口", "Legacy API") +
    (routes.legacy.configured ? " · " + routes.legacy.model : tr(" · 未配置", " · not set"));
  const p = routes.profiles.find(item => item.id === id);
  return p ? profileName(p) : tr("未配置", "Not configured");
}

function modelOptions(routes: ModelRoutes, engine?: ModelEngine) {
  return <>
    {engine ? <option value="">{tr("跟随全局", "Follow global")}</option>
      : <option value="auto">{tr("原有设置", "Original settings")}</option>}
    {routes.builtinAvailable && <option value="builtin">{targetName(routes, "builtin")}</option>}
    {(routes.legacy.configured || routes.global === "legacy" || Object.values(routes.overrides).includes("legacy")) &&
      <option value="legacy" disabled={!routes.legacy.configured || engine?.id === "vision"}>{targetName(routes, "legacy")}</option>}
    {routes.profiles.map(p => <option key={p.id} value={p.id} disabled={engine?.id === "vision" && !p.vision}>
      {profileName(p)} · {isLocalModelUrl(p.baseUrl) ? tr("本地接口", "Local API") : tr("云端", "Cloud")}
    </option>)}
  </>;
}

function ProfileForm({ draft, before, embedded, change, exit, submit, busy }: {
  draft: Edit; before?: ModelProfile; embedded: boolean; change: (draft: Edit) => void;
  exit: () => void; submit: (test: boolean) => void; busy: string;
}) {
  const presets = getLlmProviderPresets();
  const patch = (values: Partial<Edit>) => change({ ...draft, ...values });
  const same = before !== undefined && before.baseUrl === draft.baseUrl.trim();
  const stored = same && (before.hasKey || before.hasExtraHeaders);
  const local = isLocalModelUrl(draft.baseUrl);
  const fresh = { apiKey: "", headers: "", clear: false };
  return <fieldset className="mm-card mm-form" disabled={!!busy}>
    <div className="mm-line">
      <strong>{before ? tr("编辑模型", "Edit model") : tr("添加模型", "Add a model")}</strong>
      <button type="button" className="mm-quiet" onClick={exit}>{tr("取消", "Cancel")}</button>
    </div>
    <div className="mm-pair">
      <label>{tr("服务商", "Provider")}
        <select value={draft.provider} onChange={e => {
          const p = presets.find(item => item.id === e.target.value);
          if (p) patch({ ...fresh, provider: p.id, model: p.defaultModel, baseUrl: p.baseUrl,
            jsonMode: p.jsonMode, vision: false });
        }}>
          {presets.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>
      <label>{tr("备注名", "Display name")}
        <input maxLength={48} placeholder={tr("默认用模型名", "Defaults to model name")}
          value={draft.label} onChange={e => patch({ label: e.target.value })} />
      </label>
    </div>
    <label>{tr("模型接口地址", "Model API base URL")}
      <input type="url" maxLength={300} value={draft.baseUrl} autoComplete="off" spellCheck={false}
        placeholder="https://example.com/v1" onChange={e => patch({ ...fresh, baseUrl: e.target.value })} />
    </label>
    <small>{local
      ? embedded
        ? tr("请先在本机启动模型服务。本地代理仍可能转发数据。", "Start the local model service first. Proxies may forward requests.")
        : tr("回环地址指向当前服务所在的电脑。", "Loopback refers to the machine hosting the server.")
      : tr("支持 OpenAI 兼容的 /chat/completions 接口。", "Supports OpenAI-compatible /chat/completions endpoints.")}</small>
    <div className="mm-pair">
      <label>{tr("模型名称", "Model name")}
        <input maxLength={120} value={draft.model} spellCheck={false} autoComplete="off"
          placeholder="model-id" onChange={e => patch({ model: e.target.value })} />
      </label>
      <label>API Key
        <input type="password" maxLength={4096} disabled={draft.clear} autoComplete="new-password"
          value={draft.apiKey ?? ""} onChange={e => patch({ apiKey: e.target.value })}
          placeholder={same && before.hasKey ? tr("留空保留原密钥", "Blank keeps key")
            : local ? tr("按需填写", "Optional") : tr("输入新密钥", "Enter key")} />
      </label>
    </div>
    <label className="mm-check"><input type="checkbox" checked={draft.vision} onChange={e => patch({ vision: e.target.checked })} />
      {tr("此模型支持图片输入", "This model accepts images")}
    </label>
    <details>
      <summary>{tr("高级设置", "Advanced settings")}</summary>
      <div className="mm-pair">
        <label>{tr("JSON 格式", "JSON mode")}
          <select value={draft.jsonMode} onChange={e => patch({ jsonMode: e.target.value as ModelInput["jsonMode"] })}>
            <option value="auto">{tr("自动", "Auto")}</option>
            <option value="off">{tr("关闭", "Off")}</option>
            <option value="json_object">json_object</option>
          </select>
        </label>
        <label>{tr("温度", "Temperature")}
          <input type="number" min={0} max={2} step="0.1" placeholder={tr("默认", "Default")} value={draft.temperature ?? ""}
            onChange={e => patch({ temperature: e.target.value === "" ? null : Math.max(0, Math.min(2, Number(e.target.value))) })} />
        </label>
      </div>
      <label>{tr("自定义请求头（JSON）", "Custom headers (JSON)")}
        <input type="password" autoComplete="new-password" disabled={draft.clear} maxLength={6500}
          placeholder={same && before.hasExtraHeaders ? tr("留空保留原设置，填 {} 清除", "Blank keeps headers. {} clears.") : '{"api-key":"…"}'}
          value={draft.headers} onChange={e => patch({ headers: e.target.value })} />
      </label>
      {stored && <label className="mm-check"><input type="checkbox" checked={draft.clear}
        onChange={e => patch({ ...fresh, clear: e.target.checked })} />
        {tr("清除此接口的密钥和请求头", "Clear this profile’s key and headers")}
      </label>}
    </details>
    <label className="mm-check"><input type="checkbox" checked={draft.makeGlobal} onChange={e => patch({ makeGlobal: e.target.checked })} />
      {tr("保存时设为全局模型", "Use as the global model on save")}
    </label>
    <small>{tr("桌面内置服务加密保存密钥，独立服务可能保存明文。换地址需重新填写。测试只发送示例请求。", "The desktop service encrypts keys. Standalone servers may store plaintext. Re-enter after changing URL. Tests use a sample prompt.")}</small>
    <div className="mm-actions">
      <button type="button" onClick={() => submit(true)}>{busy === "test" ? tr("测试中…", "Testing…") : tr("测试连接", "Test connection")}</button>
      <button type="button" className="mm-main" onClick={() => submit(false)}>{busy === "save" ? tr("保存中…", "Saving…") : tr("保存模型", "Save model")}</button>
    </div>
  </fieldset>;
}

function EngineGroup({ routes, group, select }: {
  routes: ModelRoutes; group: ModelEngine["group"]; select: (id: string, value: string) => void;
}) {
  const engines = routes.engines.filter(e => e.group === group);
  if (!engines.length) return null;
  return <div className="mm-group">
    <strong>{group === "desktop" ? tr("桌面引擎", "Desktop") : tr("网页服务", "Web service")}</strong>
    {engines.map(e => {
      const specific = routes.overrides[e.id] ?? "";
      const fallback = e.id === "vision"
        ? "Requires image input"
        : e.id === "recommendations" ? "Check personal data permissions" : "Check model settings";
      return <div className="mm-row" key={e.id}>
        <div>
          <b>{engineName(e)}</b>
          {specific && <span className="mm-tag">{tr("独立", "Override")}</span>}
          <small className={e.usable ? "" : "mm-alert"}>
            {targetName(routes, e.effective)}
            {e.reason && " · " + tr(e.reason, englishReasons[e.reason] || (e.usable ? "Protected fallback" : fallback))}
            {!e.reason && !e.usable && tr(" · 暂不可用", " · unavailable")}
          </small>
        </div>
        <select aria-label={engineName(e)} value={specific} onChange={event => select(e.id, event.target.value)}>
          {modelOptions(routes, e)}
        </select>
      </div>;
    })}
  </div>;
}

function cloudConsent(endpoint = "") {
  return window.confirm((endpoint ? endpoint + "\n" : "") + tr(
    "允许所选云端接口处理任务？依照引擎用途，服务商可能收到对话、工作内容、资料、图片或网页数据，并可能计费。个性推荐另行授权。请只使用受信任的接口。",
    "Allow cloud processing? Depending on the assigned engine, providers may receive chats, work content, documents, images or web data and may charge fees. Personal recommendations require separate consent. Use trusted endpoints only."
  ));
}

export function ModelManager({ desktopOnly = false }: { desktopOnly?: boolean }) {
  useSyncExternalStore(subscribeAppLocale, getAppLocale);
  const [state, setState] = useState<State>();
  const [panel, setPanel] = useState<Panel>("library");
  const [draft, setDraft] = useState<Edit>();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState("load");
  const [version, reload] = useState(0);
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const request = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);

  function report(e: unknown) {
    setNotice({ error: true, text: e instanceof Error ? e.message : tr("操作失败，请重试。", "Try again.") });
  }
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    setBusy("load"); setNotice(undefined); setDraft(undefined); setState(undefined);
    void (async () => {
      try {
        const service = await modelService(desktopOnly);
        const routes = await fetchModelRoutes(service, controller.signal);
        if (!controller.signal.aborted) setState({ service, routes });
      } catch (e) {
        if (!controller.signal.aborted) report(e);
      } finally {
        if (!controller.signal.aborted) setBusy("");
      }
    })();
    return () => { request.current?.abort(); };
  }, [desktopOnly, version]);

  if (!state) return <div className="db-models">
    <div className="mm-card mm-line">
      <span role="status">{notice?.text || tr("正在读取模型配置…", "Loading model settings…")}</span>
      {!busy && <button type="button" onClick={() => reload(v => v + 1)}>{tr("重试", "Retry")}</button>}
    </div>
  </div>;

  const { service, routes } = state;
  const { global, overrides, allowCloud, allowPersonalCloud, profiles, builtinAvailable } = routes;
  const engines = routes.engines.filter(e => e.group === "web" || builtinAvailable);
  const independent = engines.filter(e => overrides[e.id]).length;
  const issues = engines.filter(e => !e.usable && !(e.effective === "legacy" && !routes.legacy.configured && global === "auto" && !overrides[e.id])).length;
  const before = profiles.find(p => p.id === draft?.id);
  const oldCloud = routes.legacy.configured && !routes.legacy.isLocal;
  const serviceName = service.embedded ? tr("本机服务", "Desktop service") : new URL(service.base).host;

  function edit(p?: ModelProfile) {
    const local = getLlmProviderPresets().find(item => item.id === "ollama")!;
    setNotice(undefined);
    setDraft({
      ...(p ? profileFields(p) : { id: crypto.randomUUID(), label: "", provider: local.id,
        model: local.defaultModel, baseUrl: local.baseUrl, vision: false, jsonMode: local.jsonMode }),
      clear: false, headers: "", makeGlobal: p ? p.id === global : profiles.length === 0
    });
    root.current?.scrollIntoView({ block: "nearest" });
  }

  async function save(patch: Partial<RoutingDraft> & { profiles?: ModelInput[] }, cloudTarget = false) {
    if (busy) return;
    if (cloudTarget) {
      const next = { global, overrides, profiles, ...patch };
      const changed = next.profiles.find(p => !isLocalModelUrl(p.baseUrl) &&
        (p.id === next.global || Object.values(next.overrides).includes(p.id)) &&
        (!profiles.some(o => o.id === p.id && o.baseUrl === p.baseUrl) ||
          (next.global !== global && p.id === next.global) ||
          Object.entries(next.overrides).some(([k, v]) => overrides[k] !== v && v === p.id)));
      if (!cloudConsent(changed?.baseUrl)) return;
      patch.allowCloud = true;
      // Personal sharing consent cannot move to a newly selected cloud endpoint.
      const previous = overrides.recommendations ?? global;
      const target = next.overrides.recommendations ?? next.global;
      if (target !== previous || changed?.id === target) patch.allowPersonalCloud = false;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy("save"); setNotice(undefined);
    try {
      const next = await fetchModelRoutes(service, controller.signal, {
        revision: routes.revision, profiles: profiles.map(profileFields),
        global, overrides, allowCloud, allowPersonalCloud, ...patch
      });
      if (!controller.signal.aborted) {
        setState({ service, routes: next });
        setDraft(undefined);
        setNotice({ text: tr("设置已保存，新请求按当前配置处理。", "Saved for new requests.") });
      }
    } catch (e) {
      if (!controller.signal.aborted) report(e);
    } finally {
      if (!controller.signal.aborted) setBusy("");
    }
  }

  async function submit(test: boolean) {
    if (!draft || busy) return;
    let profile: ModelInput;
    try { profile = prepareProfile(draft); } catch (e) { report(e); return; }
    const cloud = !isLocalModelUrl(profile.baseUrl);
    if (test) {
      if ((cloud || !service.embedded) && !window.confirm(tr(
        "将通过 " + serviceName + " 向 " + new URL(profile.baseUrl).host + " 发送测试请求及所需凭据，可能计费。继续吗？",
        "Test " + new URL(profile.baseUrl).host + " via " + serviceName + " with the required credentials? Charges may apply."
      ))) return;
      const controller = new AbortController();
      request.current = controller;
      setBusy("test"); setNotice(undefined);
      try {
        const result = await testModelProfile(service, controller.signal, routes.revision, profile);
        if (!controller.signal.aborted) setNotice({ text: tr("文本连接正常", "Text test passed") + " · " + result.latencyMs + " ms" });
      } catch (e) {
        if (!controller.signal.aborted) report(e);
      } finally {
        if (!controller.signal.aborted) setBusy("");
      }
      return;
    }
    const list = profiles.map(profileFields);
    const i = list.findIndex(p => p.id === profile.id);
    if (i < 0) list.push(profile);
    else list[i] = profile;
    const isAssigned = draft.makeGlobal || global === profile.id || Object.values(overrides).includes(profile.id);
    await save({ profiles: list, global: draft.makeGlobal ? profile.id : global }, cloud && isAssigned);
  }

  function assign(target: string, engine?: string) {
    const next = { ...overrides };
    if (engine) {
      if (target) next[engine] = target;
      else delete next[engine];
    }
    const choice = target || global;
    const profile = profiles.find(p => p.id === choice);
    const cloud = profile ? !isLocalModelUrl(profile.baseUrl) : choice === "legacy" && oldCloud;
    if (choice === "auto" && oldCloud && allowCloud && !window.confirm(tr(
      "网页功能将沿用原有的远程接口，继续吗？", "Web features will use the legacy remote API. Continue?"
    ))) return;
    const selection: Partial<RoutingDraft> = engine ? { overrides: next } : { global: target };
    if (engine === "recommendations" || (!engine && !next.recommendations)) selection.allowPersonalCloud = false;
    void save(selection, cloud);
  }

  function remove(p: ModelProfile) {
    if (global === p.id || Object.values(overrides).includes(p.id)) {
      setNotice({ error: true, text: tr("该模型仍在使用。请先更换全局模型或解除单独指定。", "Reassign the global model or its engine overrides before removing this profile.") });
      return;
    }
    if (window.confirm(tr("从模型库中移除「" + p.label + "」和已保存的凭据？", "Remove “" + p.label + "” and its stored credentials?"))) {
      void save({ profiles: profiles.filter(item => item.id !== p.id).map(profileFields) });
    }
  }

  const active = profiles.find(p => p.id === global);
  const globalSummary = global === "auto"
    ? (builtinAvailable ? tr("桌面与网页助手使用内置模型。", "Desktop and web assistant use the built-in model. ") : "") +
      (routes.legacy.configured ? tr("网页服务沿用", "Web service keeps ") + targetName(routes, "legacy") : tr("其他网页功能默认使用本地规则。", "Other web features use local rules."))
    : active ? new URL(active.baseUrl).host + (active.vision ? tr(" · 支持图片", " · Images") : tr(" · 仅文本", " · Text"))
      : targetName(routes, global);

  return <div className="db-models" ref={root} aria-busy={!!busy}>
    <div className="mm-line mm-meta">
      <span>{serviceName}{!builtinAvailable && tr(" · 仅管理此服务的网页引擎", " · Web engines on this server only")}</span>
      {!draft && <button type="button" className="mm-quiet" disabled={!!busy} onClick={() => reload(v => v + 1)}>
        {tr("刷新", "Refresh")}
      </button>}
    </div>
    {draft ? <ProfileForm draft={draft} before={before} embedded={service.embedded}
      change={d => { setNotice(undefined); setDraft(d); }}
      exit={() => { setDraft(undefined); setNotice(undefined); }} submit={submit} busy={busy} /> : <>
      <fieldset className="mm-card mm-lead" disabled={!!busy}>
        <div className="mm-line">
          <strong className="mm-title">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
              <path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>
            </svg>
            {tr("全局模型", "Global model")}
          </strong>
          <button type="button" className="mm-main" disabled={profiles.length >= 32} onClick={() => edit()}>
            {tr("＋ 添加模型", "+ Add model")}
          </button>
        </div>
        <select aria-label={tr("全局模型", "Global model")} value={global} onChange={e => assign(e.target.value)}>
          {modelOptions(routes)}
        </select>
        <small>{globalSummary}</small>
        <small>{tr("选择后自动保存，单独指定的引擎保持不变。", "Selections save immediately. Engine overrides stay in place.")}</small>
      </fieldset>
      {service.embedded&&window.dongBeanEngine&&<CapabilityHistory key={routes.revision}/>}
      <div className="mm-switch">
        <button type="button" aria-pressed={panel === "library"} onClick={() => setPanel("library")}>
          {tr("模型库", "Library")} · {profiles.length}
        </button>
        <button type="button" aria-pressed={panel === "engines"} onClick={() => setPanel("engines")}>
          {tr("按引擎设置", "Engines")} · {engines.length}
        </button>
      </div>
      <fieldset className="mm-card" disabled={!!busy}>
        {panel === "library" ? <>
          {profiles.length === 0 && <div className="mm-empty">
            <strong>{tr("接入本地或云端模型", "Connect a local or cloud model")}</strong>
            <small>{tr("添加一次，多个引擎即可共用。支持 Ollama 和 OpenAI 兼容接口。", "Save once and reuse across engines. Supports Ollama and OpenAI-compatible services.")}</small>
          </div>}
          {profiles.map(p => <div className="mm-row" key={p.id}>
            <div>
              <b>{p.label}</b>
              {p.id === global && <span className="mm-tag">{tr("全局", "Global")}</span>}
              <small>{p.model} · {isLocalModelUrl(p.baseUrl) ? tr("本地接口", "Local API") : tr("云端", "Cloud")}{p.vision && tr(" · 图片", " · Images")}</small>
              <small>{new URL(p.baseUrl).host}</small>
            </div>
            <div className="mm-actions">
              <button type="button" onClick={() => edit(p)}>{tr("编辑与测试", "Edit & test")}</button>
              <button type="button" className="mm-quiet" onClick={() => remove(p)}>{tr("移除", "Remove")}</button>
            </div>
          </div>)}
          {profiles.length >= 32 && <small>{tr("模型库已达 32 个上限。", "Library limit reached (32).")}</small>}
        </> : <>
          <div className="mm-line">
            <small>{tr(independent + " 个独立设置", independent + " overrides")}</small>
            <button type="button" disabled={!independent} onClick={() => {
              if (window.confirm(tr("清除单独设置，让全部引擎跟随全局模型？", "Clear overrides so all engines follow the global model?"))) {
                void save({ overrides: {}, allowPersonalCloud: false }, (global === "legacy" && oldCloud) || (!!active && !isLocalModelUrl(active.baseUrl)));
              }
            }}>{tr("全部跟随全局", "Reset all to global")}</button>
          </div>
          {builtinAvailable && <EngineGroup routes={routes} group="desktop" select={(id, value) => assign(value, id)} />}
          <EngineGroup routes={routes} group="web" select={(id, value) => assign(value, id)} />
        </>}
      </fieldset>
      {issues > 0 && panel === "library" && <button type="button" className="mm-quiet mm-warning" onClick={() => setPanel("engines")}>
        {tr(issues + " 个引擎的模型暂不可用，查看原因 ›", "Models unavailable for " + issues + " engines. See details ›")}
      </button>}
      <fieldset className="mm-card mm-security" disabled={!!busy}>
        <label className="mm-check">
          <input type="checkbox" checked={allowCloud} onChange={e => {
            const enabled = e.target.checked;
            if (!enabled || cloudConsent()) void save({ allowCloud: enabled, allowPersonalCloud: enabled && allowPersonalCloud });
          }} />{tr("允许指定的云端模型处理任务", "Allow assigned cloud models to process tasks")}
        </label>
        {(allowCloud) && <label className="mm-check">
          <input type="checkbox" checked={allowPersonalCloud} onChange={e => {
            const enabled = e.target.checked;
            if (!enabled || window.confirm(tr(
              "允许云端推荐模型接收兴趣摘要、近期搜索及候选内容？", "Allow the cloud recommendation model to receive interests, recent searches and candidates?"
            ))) void save({ allowPersonalCloud: enabled });
          }} />{tr("允许向云端发送个性推荐数据", "Share personal recommendation data with cloud models")}
        </label>}
        {global === "auto" && oldCloud && !allowCloud && <small className="mm-alert">{tr("保存后会暂停原网页接口的云端推理。", "Saving with cloud processing off pauses legacy cloud requests.")}</small>}
        <small>{tr("私密会话保留本机处理。模型选择不会更改 LoRA 训练、基座验收或非大模型算法。", "Private sessions stay local. Model selection does not change LoRA training, base-model validation or non-LLM algorithms.")}</small>
      </fieldset>
    </>}
    {(notice || busy) && <div className={"mm-notice" + (notice?.error ? " mm-alert" : "")} role={notice?.error ? "alert" : "status"}>
      {notice?.text || (busy === "test" ? tr("正在测试…", "Testing…") : tr("正在保存…", "Saving…"))}
    </div>}
  </div>;
}
