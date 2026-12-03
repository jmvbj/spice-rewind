import type { AsciiSelection } from "../../core";
import { useStrings } from "../i18n";
import { findingText } from "../state/findingText";
import { summarizeFindings, type ReportIds, type WorkbenchView } from "../state/workbench";
import { Pane } from "./Pane";
import { PackControls } from "./PackControls";
import { AiReview } from "./AiReview";

export function SpicePane({
  view,
  onChangedOnly,
  reportIds,
  onSelectAscii,
}: {
  view: WorkbenchView;
  onChangedOnly: (value: boolean) => void;
  /** Desktop only: snapshot sequence numbers, used in report labels and the default file name. */
  reportIds?: ReportIds;
  onSelectAscii: (selection: AsciiSelection | null) => void;
}) {
  const S = useStrings();
  const loaded = view.new !== null;
  const sum = summarizeFindings(view.findings);
  return (
    <Pane id="right" title={S.right.title}>
      {window.spiceRewind ? <AiReview api={window.spiceRewind} view={view} /> : null}
      <h3 className="section-title">{S.ascii.title}</h3>
      {view.new?.model ? (
        <>
          <label className="ascii-select">
            {S.ascii.label}{" "}
            <input
              type="text"
              list="ascii-options"
              className="ascii-input"
              placeholder={S.ascii.placeholder}
              aria-label={S.ascii.label}
              value={typeof view.asciiSelection === "string" ? view.asciiSelection : (view.asciiSelection?.id ?? "")}
              onChange={(e) => onSelectAscii(e.target.value)}
            />
          </label>
          <datalist id="ascii-options">
            {view.asciiOptions.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
          {view.asciiError && (
            <p className="parse-error" role="alert">
              <span className="badge badge-error">{S.ascii.notFound}</span> [{view.asciiError.code}]{" "}
              {view.asciiError.message}
            </p>
          )}
          {view.asciiView !== null ? (
            <pre className="ascii-view" aria-label="ASCII view">
              {view.asciiView}
            </pre>
          ) : (
            !view.asciiError && <p className="dim">{S.ascii.none}</p>
          )}
        </>
      ) : (
        <p className="dim">{loaded ? S.right.emptySpice : S.timeline.empty}</p>
      )}
      <h3 className="section-title">{S.right.spice}</h3>
      {view.spice !== null ? (
        <pre className="code" aria-label="Canonical SPICE">
          {view.spice}
        </pre>
      ) : (
        <p className="dim">{loaded ? S.right.emptySpice : S.timeline.empty}</p>
      )}
      <h3 className="section-title">{S.right.audit}</h3>
      <label className="toggle" title={view.diff ? undefined : S.right.changedOnlyHint}>
        <input
          type="checkbox"
          checked={view.changedNetsOnly}
          disabled={view.diff === null}
          onChange={(e) => onChangedOnly(e.target.checked)}
        />{" "}
        {S.right.changedOnly}
      </label>
      {view.new?.model && (
        <p className="dim" aria-label="Findings summary">
          {sum.error} {S.severity.error.toLowerCase()} · {sum.warn} {S.severity.warn.toLowerCase()} ·{" "}
          {sum.info} {S.severity.info.toLowerCase()}
        </p>
      )}
      {view.new?.model ? (
        view.findings.length === 0 ? (
          <p className="dim">{S.right.noFindings}</p>
        ) : (
          <ul className="findings" aria-label="Audit findings">
            {view.findings.map((f, i) => (
              <li key={i}>
                <span className={`badge badge-${f.severity}`}>{S.severity[f.severity]}</span>{" "}
                <span title={f.ruleId}>{findingText(f, S.findings)}</span>
                {(f.designators.length > 0 || f.nets.length > 0) && (
                  <span className="dim">
                    {" "}
                    ({f.designators.join(", ") || "-"}; {f.nets.join(", ") || "-"})
                  </span>
                )}
              </li>
            ))}
          </ul>
        )
      ) : (
        <p className="dim">{S.timeline.empty}</p>
      )}
      <div className="pack-bottom">
        <PackControls view={view} reportIds={reportIds} />
      </div>
    </Pane>
  );
}
