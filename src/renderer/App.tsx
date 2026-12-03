import { useState, type ReactNode } from "react";
import { STRINGS as S } from "./i18n/strings";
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
  return api ? <DesktopApp api={api} /> : <WebApp demo={demo} reannotatedDemo={reannotatedDemo} />;
}
