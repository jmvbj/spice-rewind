import { useCallback, useEffect, useState } from "react";
import { useStrings } from "../i18n";
import { SettingsGroup } from "./SettingsGroup";
import type { DesktopSettings, SpiceRewindApi } from "../../main/bridge";

type BackgroundKey = "openAtLogin" | "closeToTray" | "jlcDailyBackup";

/** Desktop settings group: start at login, keep running in the tray, daily JLC EDA backup. */
export function BackgroundSettings({ api }: { api: SpiceRewindApi }) {
  const S = useStrings();
  const [s, setS] = useState<DesktopSettings | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .getSettings()
      .then((r) => {
        if (!alive) return;
        if (r.ok) setS(r.value);
        else setFailure(r.error);
      })
      .catch((e: unknown) => {
        console.error("background settings: cannot load:", e);
        if (alive) setFailure(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [api]);

  const change = useCallback(
    async (key: BackgroundKey, value: boolean) => {
      setFailure(null);
      try {
        const r = await api.setSettings({ [key]: value });
        if (r.ok) setS(r.value);
        else setFailure(key === "openAtLogin" && /packaged/i.test(r.error) ? S.background.packagedOnly : r.error);
      } catch (e) {
        console.error("background settings: cannot save:", e);
        setFailure(e instanceof Error ? e.message : String(e));
      }
    },
    [api, S],
  );

  const toggle = (key: BackgroundKey, label: string) => (
    <label className="toggle">
      <input type="checkbox" checked={s?.[key] ?? false} disabled={!s} onChange={(e) => void change(key, e.target.checked)} /> {label}
    </label>
  );

  return (
    <SettingsGroup title={S.background.title}>
      <div>{toggle("openAtLogin", S.background.openAtLogin)}</div>
      <div>{toggle("closeToTray", S.background.closeToTray)}</div>
      <div>{toggle("jlcDailyBackup", S.background.jlcDaily)}</div>
      <p className="dim">{S.background.jlcDailyHint}</p>
      {failure ? (
        <p className="parse-error" role="alert">
          {failure}
        </p>
      ) : null}
    </SettingsGroup>
  );
}
