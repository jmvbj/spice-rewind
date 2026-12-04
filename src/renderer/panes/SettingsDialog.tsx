import { useEffect, useState, type ReactNode } from "react";
import { LanguageToggle, useStrings } from "../i18n";
import { SettingsGroup } from "./SettingsGroup";
import { DEFAULT_THEME, hasEnoughContrast, makeTheme, THEME_PRESETS, type Theme } from "../theme";

export interface SettingsDialogProps {
  onClose: () => void;
  reduced: { value: boolean; onChange: (v: boolean) => void };
  /** Desktop only: the web demo has no colour theme. */
  theme?: { value: Theme; onChange: (t: Theme) => void };
  /** Desktop only. */
  sound?: { value: boolean; onChange: (v: boolean) => void };
  /** Desktop only: extra toggles at the end of the General group. */
  generalExtra?: ReactNode;
  /** Extra sections (desktop: AI connection). */
  children?: ReactNode;
}

export function SettingsDialog({ onClose, reduced, theme, sound, generalExtra, children }: SettingsDialogProps) {
  const S = useStrings();
  const [lowContrast, setLowContrast] = useState(false);
  /** Applies a color pair only when the text stays readable. */
  const tryTheme = (fg: string, bg: string) => {
    if (!hasEnoughContrast(fg, bg)) {
      setLowContrast(true);
      return;
    }
    setLowContrast(false);
    theme?.onChange(makeTheme(fg, bg));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="pack-modal" role="dialog" aria-modal="true" aria-label={S.settings.title}>
      <div className="pack-modal-box settings-box">
        <h2 className="section-title">{S.settings.title}</h2>
        <SettingsGroup title={S.settings.general} defaultOpen>
        <label className="toggle">
          <input type="checkbox" checked={reduced.value} onChange={(e) => reduced.onChange(e.target.checked)} />{" "}
          {S.reducedEffects}
        </label>
        {sound ? (
          <label className="toggle">
            <input type="checkbox" checked={sound.value} onChange={(e) => sound.onChange(e.target.checked)} />{" "}
            {S.sound}
          </label>
        ) : null}
        <div>
          {S.language}: <LanguageToggle />
        </div>
          {generalExtra}
        </SettingsGroup>
        {theme ? (
          <SettingsGroup title={S.theme.title}>
          <p className="dim">{S.theme.hint}</p>
          <div className="actions" role="group" aria-label={S.theme.title}>
            {THEME_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="btn"
                aria-pressed={theme.value.id === p.id}
                disabled={theme.value.id === p.id}
                onClick={() => theme.onChange(p)}
              >
                <span className="swatch" style={{ background: p.fg, borderColor: p.bg }} aria-hidden="true" />{" "}
                {S.theme.presets[p.id as keyof typeof S.theme.presets]}
              </button>
            ))}
          </div>
          <div className="actions">
            <label className="toggle">
              {S.theme.fg}{" "}
              <input type="color" value={theme.value.fg} onChange={(e) => tryTheme(e.target.value, theme.value.bg)} />
            </label>
            <label className="toggle">
              {S.theme.bg}{" "}
              <input type="color" value={theme.value.bg} onChange={(e) => tryTheme(theme.value.fg, e.target.value)} />
            </label>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setLowContrast(false);
                theme.onChange(DEFAULT_THEME);
              }}
            >
              {S.theme.reset}
            </button>
          </div>
          {lowContrast ? (
            <p className="parse-error" role="alert">
              {S.theme.lowContrast}
            </p>
          ) : null}
          </SettingsGroup>
        ) : null}
        {children}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            {S.settings.close}
          </button>
        </div>
      </div>
    </div>
  );
}