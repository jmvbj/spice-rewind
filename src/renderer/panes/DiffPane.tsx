import { useStrings } from "../i18n";
import { isDiffEmpty, type AsciiSelection, type ComponentRef, type DiffMode, type DiffReport } from "../../core";
import type { WorkbenchView } from "../state/workbench";
import { Pane } from "./Pane";

type Kind = "added" | "removed" | "rewired";

const MARK: Record<Kind, string> = { added: "+", removed: "-", rewired: "~" };

function describe(c: ComponentRef): string {
  return [c.designator, c.partType, c.footprint, c.value ?? ""].filter((s) => s !== "").join(" ");
}

function toLines(r: DiffReport): { kind: Kind; text: string; designator: string }[] {
  const out: { kind: Kind; text: string; designator: string }[] = [];
  for (const c of r.added) out.push({ kind: "added", text: `+ ${describe(c)}`, designator: c.designator });
  for (const c of r.removed) out.push({ kind: "removed", text: `- ${describe(c)}`, designator: c.designator });
  for (const w of r.rewired) out.push({ kind: "rewired", text: `~ ${w.text}`, designator: w.designator });
  for (const c of r.changed) {
    out.push({ kind: "rewired", text: `~ ${c.designator} ${c.field}: ${c.from} -> ${c.to}`, designator: c.designator });
  }
  return out;
}

export function DiffPane({
  view,
  onModeChange,
  onSelect,
}: {
  view: WorkbenchView;
  onModeChange: (mode: DiffMode) => void;
  /** Clicking a diff line or touched net selects it in the ASCII view. */
  onSelect?: (selection: AsciiSelection) => void;
}) {
  const S = useStrings();
  const { diff, diffError } = view;
  return (
    <Pane id="diff" title={S.diff.title}>
      <div className="seg" role="radiogroup" aria-label={S.diff.mode}>
        {(["designator", "topology"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={view.diffMode === m}
            className={`seg-btn${view.diffMode === m ? " seg-on" : ""}`}
            onClick={() => onModeChange(m)}
          >
            {m === "designator" ? S.diff.modeDesignator : S.diff.modeTopology}
          </button>
        ))}
      </div>
      <p className="dim" data-testid="diff-mode-explain">
        {view.diffMode === "designator" ? S.diff.explainDesignator : S.diff.explainTopology}
      </p>
      {view.diffCounts && view.diffCounts.designator === view.diffCounts.topology && (
        <p className="dim" data-testid="diff-mode-compare">
          {S.diff.sameBothModes}
        </p>
      )}
      {view.diffCounts && view.diffCounts.designator > view.diffCounts.topology && (
        <p className="dim" data-testid="diff-mode-compare">
          {S.diff.hidesReannotation.replace("{n}", String(view.diffCounts.designator - view.diffCounts.topology))}
        </p>
      )}
      <ul className="legend" aria-label="Legend">
        {(["added", "removed", "rewired"] as const).map((k) => (
          <li key={k} className={`diff-${k}`}>
            {MARK[k]} {S.diff[k]}
          </li>
        ))}
        <li className="diff-rewired">~ {S.diff.changed}</li>
      </ul>
      {diffError && (
        <p className="parse-error" role="alert">
          <span className="badge badge-error">{S.severity.error}</span> [{diffError.code}]{" "}
          {diffError.message}
        </p>
      )}
      {view.projectMismatch && (
        <p className="parse-error" role="alert">
          <span className="badge badge-error">{S.severity.error}</span>{" "}
          {S.diff.differentProjects.replace("{old}", view.projectMismatch.oldName).replace("{new}", view.projectMismatch.newName)}
        </p>
      )}
      {!diff && !diffError && !view.projectMismatch && <p className="dim">{S.diff.empty}</p>}
      {diff && (
        <pre className="code" aria-label="Diff report">
          {isDiffEmpty(diff) ? (
            <span className="line dim">{S.diff.noDifferences}</span>
          ) : (
            toLines(diff).map((l, i) => (
              <span
                key={i}
                className={`line diff-${l.kind}${onSelect ? " clickable" : ""}`}
                role={onSelect ? "button" : undefined}
                tabIndex={onSelect ? 0 : undefined}
                title={onSelect ? S.ascii.clickHint : undefined}
                onClick={onSelect ? () => onSelect({ kind: "component", id: l.designator }) : undefined}
                onKeyDown={
                  onSelect
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelect({ kind: "component", id: l.designator });
                        }
                      }
                    : undefined
                }
              >
                {l.text}
              </span>
            ))
          )}
          {diff.touchedNets.length > 0 && (
            <span className="line dim">
              # nets touched:{" "}
              {diff.touchedNets.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="net-link"
                  disabled={!onSelect}
                  onClick={() => onSelect?.({ kind: "net", id: n })}
                >
                  {n}
                </button>
              ))}
            </span>
          )}
        </pre>
      )}
    </Pane>
  );
}
