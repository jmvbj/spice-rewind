import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { installAudioUnlock, playBeep } from "./beep";
import {
  DEFAULT_LANG,
  I18nProvider,
  LanguageToggle,
  loadWebLang,
  parseLang,
  saveWebLang,
  useStrings,
  type Lang,
} from "./i18n";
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
  /** Desktop only: in-window notification text. */
  notice?: { text: string; onDismiss: () => void } | null;
  /** Web only: links to the desktop download and the source repository. */
  showLinks?: boolean;
}

const REPO_URL = "https://github.com/jmvbj/spice-rewind";
const RELEASES_URL = "https://github.com/jmvbj/spice-rewind/releases/latest";

function Shell({ children, sound, notice, showLinks }: ShellProps) {
  const S = useStrings();
  const [reduced, setReduced] = useState(false);
  // Desktop mode (preload bridge present) uses the integrated title bar; the web build is unchanged.
  const desktop = typeof window !== "undefined" && window.spiceRewind !== undefined;
  return (
    <div className={`crt${reduced ? " crt-reduced" : ""}${desktop ? " desktop" : ""}`}>
      <header className="app-header">
        <h1 className="brand">
          {S.product}
          <span className="cursor" aria-hidden="true" />
        </h1>
        <p className="tagline">{S.tagline}</p>
        <label className="toggle">
          <input type="checkbox" checked={reduced} onChange={(e) => setReduced(e.target.checked)} />{" "}
          {S.reducedEffects}
        </label>
        {sound ? (
          <label className="toggle">
            <input type="checkbox" checked={sound.value} onChange={(e) => sound.onChange(e.target.checked)} />{" "}
            {S.sound}
          </label>
        ) : null}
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
        <LanguageToggle />
      </header>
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
        if (s.ok) setSound(s.value.sound);
        else console.error("sound: cannot load settings:", s.error);
      } catch (e) {
        console.error("sound: cannot load settings:", e);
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

  return (
    <Shell
      sound={{ value: sound, onChange: changeSound }}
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
