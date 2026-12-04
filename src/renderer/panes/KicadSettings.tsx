import { useCallback, useEffect, useState } from "react";
import { useStrings } from "../i18n";
import { SettingsGroup } from "./SettingsGroup";
import { kicadErrorText } from "../state/kicadText";
import type { IpcResult, KicadStatus, SpiceRewindApi } from "../../main/bridge";

/** Desktop settings section: which kicad-cli is used, why none works, and how to choose another one. */
export function KicadSettings({ api }: { api: SpiceRewindApi }) {
  const S = useStrings();
  const [status, setStatus] = useState<KicadStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<IpcResult<KicadStatus>>) => {
    setBusy(true);
    setFailure(null);
    try {
      const r = await action();
      if (r.ok) setStatus(r.value);
      else setFailure(r.error);
    } catch (e) {
      console.error("KiCad settings failed", e);
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void run(() => api.getKicadStatus());
  }, [api, run]);

  return (
    <SettingsGroup title={S.kicad.title}>
      <p className="dim">{S.kicad.hint}</p>
      {status?.cli ? (
        <>
          <p>{S.kicad.found.replace("{version}", status.cli.version)}</p>
          <p className="dim">
            {S.kicad.foundAt.replace("{path}", status.cli.path).replace("{how}", S.kicad.how[status.cli.source])}
          </p>
        </>
      ) : null}
      {status?.error ? (
        <p className="parse-error" role="alert">
          {kicadErrorText(S.kicad.errors, status.error)}
        </p>
      ) : null}
      {failure ? (
        <p className="parse-error" role="alert">
          {failure}
        </p>
      ) : null}
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api.chooseKicadCli())}>
          {S.kicad.choose}
        </button>
        {status?.savedPath ? (
          <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api.clearKicadCliPath())}>
            {S.kicad.auto}
          </button>
        ) : null}
        <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api.recheckKicad())}>
          {S.kicad.recheck}
        </button>
      </div>
    </SettingsGroup>
  );
}