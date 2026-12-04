import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { installAudioUnlock, playBeep } from "./beep";
import {
  DEFAULT_LANG,
  I18nProvider,
  loadWebLang,
  parseLang,
  saveWebLang,
  useStrings,
  type Lang,
} from "./i18n";
import { AiSettings } from "./panes/AiSettings";
import { KicadSettings } from "./panes/KicadSettings";
import { JlcSettings } from "./panes/JlcSettings";
import { BackgroundSettings } from "./panes/BackgroundSettings";
import { StorageInfo } from "./panes/StorageInfo";
import { SettingsDialog } from "./panes/SettingsDialog";
import { applyTheme, DEFAULT_THEME, loadTheme, saveTheme, type Theme } from "./theme";
import { TimelinePane } from "./panes/TimelinePane";
import { VersionTimelinePane } from "./panes/VersionTimelinePane";
import { DiffPane } from "./panes/DiffPane";
import { SpicePane } from "./panes/SpicePane";
import { useWorkbench } from "./state/useWorkbench";
import { useDesktopWorkbench } from "./state/useDesktopWorkbench";
import type { DemoSamples } from "./state/workbench";
import type { SpiceRewindApi } from "../main/bridge";
import "./styles/crt.css";

interface ShellProps {
  children: ReactNode;
  /** Desktop only: sound checkbox. */
  sound?: { value: boolean; onChange: (v: boolean) => void };
  /** Desktop only: persisted reduced-effects state; when omitted the Shell keeps it locally. */
  reduced?: { value: boolean; onChange: (v: boolean) => void };
  /** Desktop only: in-window notification text. */
  notice?: { text: string; onDismiss: () => void } | null;
  /** Web only: links to the desktop download and the source repository. */
  showLinks?: boolean;
  /** Extra sections rendered inside the settings dialog (desktop: AI connection). */
  settingsExtra?: ReactNode;
  /** Desktop only: extra toggles at the end of the General group. */
  settingsGeneralExtra?: ReactNode;
}

const REPO_URL = "https://github.com/jmvbj/spice-rewind";
const RELEASES_URL = "https://github.com/jmvbj/spice-rewind/releases/latest";

function Shell({ children, sound, reduced: reducedProp, notice, showLinks, settingsExtra, settingsGeneralExtra }: ShellProps) {
  const S = useStrings();
  const [localReduced, setLocalReduced] = useState(false);
  const reduced = reducedProp ? reducedProp.value : localReduced;
  const setReduced = reducedProp ? reducedProp.onChange : setLocalReduced;
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Desktop mode (preload bridge present) uses the integrated title bar and the colour theme;
  // the web build is a plain demo without a theme.
  const desktop = typeof window !== "undefined" && window.spiceRewind !== undefined;
  const [theme, setTheme] = useState<Theme>(() => (desktop ? loadTheme() : DEFAULT_THEME));
  useEffect(() => {
    if (!desktop) return;
    applyTheme(theme);
    const bridge = window.spiceRewind;
    if (!bridge) return;
    void bridge
      .setTitleBarColors(theme.bg, theme.fg)
      .then((r) => {
        if (!r.ok) console.error("theme: cannot recolor the title bar:", r.error);
      })
      .catch((e: unknown) => console.error("theme: cannot recolor the title bar:", e));
  }, [desktop, theme]);
  const changeTheme = useCallback((next: Theme) => {
    setTheme(next);
    saveTheme(next);
  }, []);
  return (
    <div className={`crt${reduced ? " crt-reduced" : ""}${desktop ? " desktop" : ""}`}>
      <header className="app-header">
        <h1 className="brand">
          {S.product}
          <span className="cursor" aria-hidden="true" />
        </h1>
        <p className="tagline">{S.tagline}</p>
        {showLinks ? (
          <>
            <a className="toggle" href={RELEASES_URL} target="_blank" rel="noopener noreferrer">
              {S.links.desktopDownload}
            </a>
            <a className="toggle" href={REPO_URL} target="_blank" rel="noopener noreferrer">
              {S.links.source}
            </a>
          </>
        ) : null}
        <button type="button" className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label={S.settings.open} title={S.settings.open}>
          {/* Gear: the "settings" glyph of Material Design Icons (Apache License 2.0). */}
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" focusable="false">
            <path d="M19.14 12.94c.04-.31.06-.63.06-.94 0-.31-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.5.5 0 0 0-.61.22L2.7 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.07.63-.07.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.12.22.37.29.61.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.26.42.5.42h3.84c.24 0 .45-.18.5-.42l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.49 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
          </svg>
        </button>
      </header>
      {settingsOpen ? (
        <SettingsDialog
          onClose={() => setSettingsOpen(false)}
          reduced={{ value: reduced, onChange: setReduced }}
          theme={desktop ? { value: theme, onChange: changeTheme } : undefined}
          sound={sound}
          generalExtra={settingsGeneralExtra}
        >
          {settingsExtra}
        </SettingsDialog>
      ) : null}
      {notice ? (
        <div className="notice-line" role="status">
          {notice.text}{" "}
          <button type="button" onClick={notice.onDismiss} aria-label={S.desktop.dismiss}>
            ×
          </button>
        </div>
      ) : null}
      <main className="panes">{children}</main>
    </div>
  );
}

function WebApp({ demo, reannotatedDemo }: { demo?: DemoSamples; reannotatedDemo?: DemoSamples }) {
  const wb = useWorkbench();
  return (
    <Shell showLinks>
      <TimelinePane wb={wb} demo={demo} reannotatedDemo={reannotatedDemo} />
      <DiffPane view={wb.view} onModeChange={wb.setDiffMode} onSelect={wb.selectAscii} />
      <SpicePane view={wb.view} onChangedOnly={wb.setChangedNetsOnly} onSelectAscii={wb.selectAscii} />
    </Shell>
  );
}

function DesktopApp({ api }: { api: SpiceRewindApi }) {
  const wb = useDesktopWorkbench(api);
  const [sound, setSound] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const soundRef = useRef(true);
  soundRef.current = sound;

  useEffect(() => {
    let alive = true;
    const removeUnlock = installAudioUnlock();
    void (async () => {
      try {
        const s = await api.getSettings();
        if (!alive) return;
        if (s.ok) {
          setSound(s.value.sound);
          setReduced(s.value.reducedEffects);
        } else console.error("settings: cannot load:", s.error);
      } catch (e) {
        console.error("settings: cannot load:", e);
      }
    })();
    const off = api.onEvent((ev) => {
      if (!alive) return;
      if (ev.type === "version" && soundRef.current) playBeep();
      else if (ev.type === "notice") setNotice(ev.text);
    });
    return () => {
      alive = false;
      off();
      removeUnlock();
    };
  }, [api]);

  const changeSound = useCallback(
    (value: boolean) => {
      setSound(value);
      void api
        .setSettings({ sound: value })
        .then((r) => {
          if (!r.ok) console.error("sound: cannot save:", r.error);
        })
        .catch((e: unknown) => console.error("sound: cannot save:", e));
    },
    [api],
  );

  const changeReduced = useCallback(
    (value: boolean) => {
      setReduced(value);
      void api
        .setSettings({ reducedEffects: value })
        .then((r) => {
          if (!r.ok) console.error("reducedEffects: cannot save:", r.error);
        })
        .catch((e: unknown) => console.error("reducedEffects: cannot save:", e));
    },
    [api],
  );

  return (
    <Shell
      sound={{ value: sound, onChange: changeSound }}
      reduced={{ value: reduced, onChange: changeReduced }}
      settingsGeneralExtra={<BackgroundSettings api={api} />}
      settingsExtra={
        <>
          <StorageInfo dir={wb.storeDir} api={api} onPruned={wb.reload} />
          <KicadSettings api={api} />
          <JlcSettings api={api} />
          <AiSettings api={api} />
        </>
      }
      notice={notice ? { text: notice, onDismiss: () => setNotice(null) } : null}
    >
      <VersionTimelinePane wb={wb} />
      <DiffPane view={wb.view} onModeChange={wb.setDiffMode} onSelect={wb.selectAscii} />
      <SpicePane
        view={wb.view}
        onChangedOnly={wb.setChangedNetsOnly}
        onSelectAscii={wb.selectAscii}
        reportIds={{ oldSeq: wb.timeline.oldSeq, newSeq: wb.timeline.newSeq }}
      />
    </Shell>
  );
}

export function App({ demo, reannotatedDemo }: { demo?: DemoSamples; reannotatedDemo?: DemoSamples }) {
  // Desktop mode is detected at runtime; the web build never has the bridge.
  const api = typeof window !== "undefined" ? window.spiceRewind : undefined;
  return api ? (
    <DesktopRoot api={api} />
  ) : (
    <I18nProvider initial={webInitialLang} onChange={saveWebLang}>
      <WebApp demo={demo} reannotatedDemo={reannotatedDemo} />
    </I18nProvider>
  );
}

const webInitialLang: Lang = typeof window !== "undefined" ? loadWebLang() : DEFAULT_LANG;

function DesktopRoot({ api }: { api: SpiceRewindApi }) {
  const [initial, setInitial] = useState<Lang>(DEFAULT_LANG);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const s = await api.getSettings();
        if (!alive) return;
        if (s.ok) setInitial(parseLang(s.value.language));
        else console.error("language: cannot load settings:", s.error);
      } catch (e) {
        console.error("language: cannot load settings:", e);
      }
    })();
    return () => {
      alive = false;
    };
  }, [api]);
  const persist = useCallback(
    (language: Lang) => {
      void api
        .setSettings({ language })
        .then((r) => {
          if (!r.ok) console.error("language: cannot save:", r.error);
        })
        .catch((e: unknown) => console.error("language: cannot save:", e));
    },
    [api],
  );
  return (
    <I18nProvider initial={initial} onChange={persist}>
      <DesktopApp api={api} />
    </I18nProvider>
  );
}
