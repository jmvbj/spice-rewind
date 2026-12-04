import { useState } from "react";
import { useStrings } from "../i18n";
import { SettingsGroup } from "./SettingsGroup";
import type { SpiceRewindApi } from "../../main/bridge";

/** Today minus 90 days as YYYY-MM-DD (local time): the default day for a cleanup. */
function defaultDay(): string {
  const d = new Date();
  d.setDate(d.getDate() - 90);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Desktop settings section: where the shared snapshot store lives, and a cleanup of old versions. */
export function StorageInfo({ dir, api, onPruned }: { dir: string | null; api: SpiceRewindApi; onPruned: () => Promise<void> }) {
  const S = useStrings();
  const [day, setDay] = useState(defaultDay);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  if (!dir) return null;

  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const preview = await api.previewPrune(day);
      if (!preview.ok) throw new Error(preview.error);
      if (preview.value.count === 0) {
        setMessage({ text: S.settings.pruneNone, error: false });
        return;
      }
      const question = S.settings.pruneConfirm.replace("{count}", String(preview.value.count)).replace("{day}", day);
      if (!window.confirm(question)) return;
      const r = await api.pruneSnapshots(day);
      if (!r.ok) throw new Error(r.error);
      await onPruned();
      const parts = [S.settings.pruneDone.replace("{count}", String(r.value.removed))];
      if (r.value.failedFiles > 0) parts.push(S.settings.pruneFailedFiles.replace("{count}", String(r.value.failedFiles)));
      setMessage({ text: parts.join(" "), error: r.value.failedFiles > 0 });
    } catch (e) {
      console.error("snapshot cleanup failed", e);
      setMessage({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsGroup title={S.settings.storage}>
      <p className="dim">{S.settings.storageHint}</p>
      <label className="field">
        <input type="text" readOnly value={dir} aria-label={S.settings.storage} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <h4 className="section-title">{S.settings.pruneTitle}</h4>
      <p className="dim">{S.settings.pruneHint}</p>
      <div className="actions">
        <label className="field">
          {S.settings.pruneBefore}
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        <button type="button" className="btn" disabled={busy || day === ""} onClick={() => void run()}>
          {S.settings.pruneRun}
        </button>
      </div>
      {message ? (
        <p className={message.error ? "parse-error" : "dim"} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      ) : null}
    </SettingsGroup>
  );
}
