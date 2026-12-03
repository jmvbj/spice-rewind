import { useCallback, useEffect, useState, type ReactNode } from "react";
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

function Shell({ children }: { children: ReactNode }) {
  const S = useStrings();
  const [reduced, setReduced] = useState(false);
  return (
    <div className={`crt${reduced ? " crt-reduced" : ""}`}>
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
        <LanguageToggle />
      </header>
      <main className="panes">{children}</main>
    </div>
  );
}

function WebApp({ demo, reannotatedDemo }: { demo?: DemoSamples; reannotatedDemo?: DemoSamples }) {
  const wb = useWorkbench();
  return (
    <Shell>
      <TimelinePane wb={wb} demo={demo} reannotatedDemo={reannotatedDemo} />
      <DiffPane view={wb.view} onModeChange={wb.setDiffMode} onSelect={wb.selectAscii} />
      <SpicePane view={wb.view} onChangedOnly={wb.setChangedNetsOnly} onSelectAscii={wb.selectAscii} />
    </Shell>
  );
}

function DesktopApp({ api }: { api: SpiceRewindApi }) {
  const wb = useDesktopWorkbench(api);
  return (
    <Shell>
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
