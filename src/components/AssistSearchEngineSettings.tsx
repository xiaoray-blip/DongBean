import { useState } from "react";
import type { SearchEnginePrefs } from "../lib/searchEnginePrefs";
import {
  getWebSearchEngines,
  WEB_GENERAL_SEARCH_IDS,
  type WebSearchEngineId
} from "../lib/searchEngineRegistry";
import {
  addCustomSearchEngine,
  isBuiltinSearchEngineEnabled,
  removeCustomSearchEngine,
  toggleBuiltinSearchEngine,
  validateCustomSearchEngine
} from "../lib/searchEnginePrefs";
import { tr } from "../en/tr";
import * as uiEn from "../en/ui";

type Props = {
  prefs: SearchEnginePrefs;
  onChange: (next: SearchEnginePrefs) => void;
};

export function AssistSearchEngineSettings({ prefs, onChange }: Props) {
  const [label, setLabel] = useState("");
  const [template, setTemplate] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const submitCustom = () => {
    const result = validateCustomSearchEngine(label, template);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    setFormError(null);
    onChange(addCustomSearchEngine(prefs, result.engine));
    setLabel("");
    setTemplate("");
  };

  return (
    <details className="assist-search-engine-settings">
      <summary className="assist-search-engine-settings-summary">
        {tr("管理搜索引擎", uiEn.assist.engineSettingsTitle)}
      </summary>
      <div className="assist-search-engine-settings-body">
        <p className="muted small assist-search-engine-settings-lead">
          {tr("可以选择常用搜索来源，也可以手动添加一个搜索入口。添加时链接里需要包含 ", uiEn.assist.engineSettingsLeadBefore)}
          <code>{"{query}"}</code>
          {tr("。", uiEn.assist.engineSettingsLeadAfter)}
        </p>

        <fieldset className="assist-search-engine-builtin-field">
          <legend className="assist-search-engine-legend">{tr("通用内置引擎", uiEn.assist.builtinEngines)}</legend>
          <ul className="assist-search-engine-builtin-list">
            {WEB_GENERAL_SEARCH_IDS.map((id: WebSearchEngineId) => {
              const eng = getWebSearchEngines([id])[0]!;
              const enabled = isBuiltinSearchEngineEnabled(prefs, id);
              return (
                <li key={id}>
                  <label className="assist-search-engine-check">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) =>
                        onChange(toggleBuiltinSearchEngine(prefs, id, e.target.checked))
                      }
                    />
                    <span>{eng.label}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>

        {prefs.customEngines.length > 0 ? (
          <fieldset className="assist-search-engine-custom-field">
            <legend className="assist-search-engine-legend">{tr("手动自定义", uiEn.assist.manualCustomLegend)}</legend>
            <ul className="assist-search-engine-custom-list">
              {prefs.customEngines.map((eng) => (
                <li key={eng.id} className="assist-search-engine-custom-row">
                  <span className="assist-search-engine-custom-label">{eng.label}</span>
                  <button
                    type="button"
                    className="ghost assist-search-engine-remove"
                    onClick={() => onChange(removeCustomSearchEngine(prefs, eng.id))}
                  >
                    {tr("删除", uiEn.assist.deleteEngine)}
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>
        ) : null}

        <form
          className="assist-search-engine-add-form"
          onSubmit={(e) => {
            e.preventDefault();
            submitCustom();
          }}
        >
          <p className="assist-search-engine-legend">{tr("添加自定义引擎", uiEn.assist.addCustomLegend)}</p>
          <label className="assist-search-engine-add-label">
            <span className="sr-only">{tr("名称", uiEn.assist.nameSrOnly)}</span>
            <input
              type="text"
              className="assist-search-input"
              placeholder={tr("名称，如 Perplexity", uiEn.assist.namePlaceholder)}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={32}
            />
          </label>
          <label className="assist-search-engine-add-label">
            <span className="sr-only">{tr("搜索链接模板", uiEn.assist.templateSrOnly)}</span>
            <input
              type="url"
              className="assist-search-input"
              placeholder="https://example.com/search?q={query}"
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              maxLength={512}
            />
          </label>
          {formError ? (
            <p className="assist-search-engine-form-error" role="alert">
              {formError}
            </p>
          ) : null}
          <button type="submit" className="btn-secondary assist-search-engine-add-btn">
            {tr("添加", uiEn.assist.addEngine)}
          </button>
        </form>
      </div>
    </details>
  );
}
