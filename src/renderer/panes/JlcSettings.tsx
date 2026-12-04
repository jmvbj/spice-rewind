import { useCallback, useEffect, useState } from "react";
import { useStrings } from "../i18n";
import { SettingsGroup } from "./SettingsGroup";
import { kicadErrorText } from "../state/kicadText";
import type { IpcResult, JlcStatus, SpiceRewindApi } from "../../main/bridge";

/** Desktop settings section: which JLC EDA client is used, why none works, and how to choose another one. */
export function JlcSettings({ api }: { api: SpiceRewindApi }) {
  const S = useStrings();
  const [status, setStatus] = useState<JlcStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<IpcResult<JlcStatus>>) => {
    setBusy(true);
    setFailure(null);
    try {
      const r = await action();
      if (r.ok) setStatus(r.value);
      else setFailure(r.error);
    } catch (e) {
      console.error("JLC EDA settings failed", e);
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void run(() => api.getJlcStatus());
  }, [api, run]);

  return (
    <SettingsGroup title={S.jlc.title}>
      <p className="dim">{S.jlc.hint}</p>
      {status?.cli ? (
        <>
          <p>{S.jlc.found.replace("{version}", status.cli.version)}</p>
          <p className="dim">
            {S.jlc.foundAt.replace("{path}", status.cli.path).replace("{how}", S.jlc.how[status.cli.source])}
          </p>
        </>
      ) : null}
      {status?.error ? (
        <p className="parse-error" role="alert">
          {kicadErrorText(S.jlc.errors, status.error)}
        </p>
      ) : null}
      {failure ? (
        <p className="parse-error" role="alert">
          {failure}
        </p>
      ) : null}
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api.chooseJlcCli())}>
          {S.jlc.choose}
        </button>
        {status?.savedPath ? (
          <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api.clearJlcCliPath())}>
            {S.jlc.auto}
          </button>
        ) : null}
        <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api.recheckJlc())}>
          {S.jlc.recheck}
        </button>
      </div>
    </SettingsGroup>
  );
}