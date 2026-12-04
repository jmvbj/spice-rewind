import { useCallback, useEffect, useState } from "react";
import { AI_PRESETS, CUSTOM_PROVIDER, findPreset } from "../../core/aiPresets";
import { useStrings } from "../i18n";
import { SettingsGroup } from "./SettingsGroup";
import type { AiConfigView, SpiceRewindApi } from "../../main/bridge";

/** Desktop settings section: provider preset, model name and API key (the key is write-only here). */
export function AiSettings({ api }: { api: SpiceRewindApi }) {
  const S = useStrings();
  const [view, setView] = useState<AiConfigView | null>(null);
  const [customUrl, setCustomUrl] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [status, setStatus] = useState<{ kind: "none" } | { kind: "saved" } | { kind: "failed"; message: string }>({ kind: "none" });

  const apply = useCallback((v: AiConfigView) => {
    setView(v);
    setCustomUrl(v.customBaseUrl);
    setModel(v.model);
    setKey("");
  }, []);

  const fail = (e: unknown) => {
    console.error("AI settings failed", e);
    setStatus({ kind: "failed", message: e instanceof Error ? e.message : String(e) });
  };

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api.getAiConfig();
        if (!alive) return;
        if (r.ok) apply(r.value);
        else setStatus({ kind: "failed", message: r.error });
      } catch (e) {
        if (alive) fail(e);
      }
    })();
    return () => {
      alive = false;
    };
  }, [api, apply]);

  const changeProvider = async (provider: string) => {
    try {
      const r = await api.setAiConfig({ provider });
      if (!r.ok) throw new Error(r.error);
      apply(r.value);
      setStatus({ kind: "none" });
    } catch (e) {
      fail(e);
    }
  };

  const save = async (apiKey: string | null | undefined) => {
    if (!view) return;
    try {
      const r = await api.setAiConfig({
        provider: view.provider,
        model,
        ...(view.provider === CUSTOM_PROVIDER ? { customBaseUrl: customUrl } : {}),
        ...(apiKey !== undefined ? { apiKey } : {}),
      });
      if (!r.ok) throw new Error(r.error);
      apply(r.value);
      setStatus({ kind: "saved" });
    } catch (e) {
      fail(e);
    }
  };

  const preset = view ? findPreset(view.provider) : undefined;
  const isCustom = view?.provider === CUSTOM_PROVIDER;

  return (
    <SettingsGroup title={S.ai.settingsTitle}>
      <p className="dim">{S.ai.hint}</p>
      <label className="field">
        {S.ai.provider}
        <select value={view?.provider ?? ""} disabled={!view} onChange={(e) => void changeProvider(e.target.value)}>
          {AI_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === CUSTOM_PROVIDER ? S.ai.custom : p.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        {S.ai.baseUrl}
        <input
          type="text"
          value={isCustom ? customUrl : (view?.baseUrl ?? "")}
          readOnly={!isCustom}
          placeholder={S.ai.baseUrlPlaceholder}
          onChange={(e) => setCustomUrl(e.target.value)}
        />
      </label>
      <label className="field">
        {S.ai.model}
        <input type="text" list="ai-model-options" value={model} placeholder={S.ai.modelPlaceholder} onChange={(e) => setModel(e.target.value)} />
      </label>
      <datalist id="ai-model-options">
        {(preset?.models ?? []).map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {view?.provider === "doubao" ? <p className="dim">{S.ai.doubaoHint}</p> : null}
      <label className="field">
        {S.ai.apiKey}
        <input type="password" autoComplete="off" value={key} placeholder={S.ai.apiKeyPlaceholder} onChange={(e) => setKey(e.target.value)} />
      </label>
      {view ? <p className="dim">{view.keySet ? S.ai.keyStored : S.ai.keyMissing}</p> : null}
      {view && !view.encryptionAvailable ? <p className="parse-error">{S.ai.noEncryption}</p> : null}
      <div className="actions">
        <button type="button" className="btn" disabled={!view} onClick={() => void save(key.trim() === "" ? undefined : key)}>
          {S.ai.save}
        </button>
        <button type="button" className="btn" disabled={!view?.keySet} onClick={() => void save(null)}>
          {S.ai.removeKey}
        </button>
      </div>
      <div role="status" aria-live="polite">
        {status.kind === "saved" && <p>{S.ai.saved}</p>}
        {status.kind === "failed" && (
          <p className="parse-error" role="alert">
            <span className="badge badge-error">{S.ai.saveFailed}</span> {status.message}
          </p>
        )}
      </div>
    </SettingsGroup>
  );
}