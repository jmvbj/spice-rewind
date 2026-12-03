import { useState } from "react";
import { STRINGS as S } from "./i18n/strings";
import { TimelinePane } from "./panes/TimelinePane";
import { DiffPane } from "./panes/DiffPane";
import { SpicePane } from "./panes/SpicePane";
import { useWorkbench } from "./state/useWorkbench";
import type { DemoSamples } from "./state/workbench";
import "./styles/crt.css";

export function App({ demo }: { demo?: DemoSamples }) {
  const [reduced, setReduced] = useState(false);
  const wb = useWorkbench();
  return (
    <div className={`crt${reduced ? " crt-reduced" : ""}`}>
      <header className="app-header">
        <h1 className="brand">
          {S.product}
          <span className="cursor" aria-hidden="true" />
        </h1>
        <p className="tagline">{S.tagline}</p>
        <label className="toggle">
          <input
            type="checkbox"
            checked={reduced}
            onChange={(e) => setReduced(e.target.checked)}
          />{" "}
          {S.reducedEffects}
        </label>
      </header>
      <main className="panes">
        <TimelinePane wb={wb} demo={demo} />
        <DiffPane view={wb.view} onModeChange={wb.setDiffMode} />
        <SpicePane view={wb.view} onChangedOnly={wb.setChangedNetsOnly} />
      </main>
    </div>
  );
}
