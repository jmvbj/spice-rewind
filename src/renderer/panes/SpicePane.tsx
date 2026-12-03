import { STRINGS as S } from "../i18n/strings";
import { summarizeFindings, type ReportIds, type WorkbenchView } from "../state/workbench";
import { Pane } from "./Pane";
import { PackControls } from "./PackControls";

export function SpicePane({
  view,
  onChangedOnly,
  reportIds,
}: {
  view: WorkbenchView;
  onChangedOnly: (value: boolean) => void;
  /** Desktop only: snapshot sequence numbers, used in report labels and the default file name. */
  reportIds?: ReportIds;
}) {
  const loaded = view.new !== null;
  const sum = summarizeFindings(view.findings);
  return (
    <Pane id="right" title={S.right.title}>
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
                <span>
                  {f.ruleId}: {f.message}
                </span>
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
      <h3 className="section-title">{S.right.ai}</h3>
      <PackControls view={view} reportIds={reportIds} />
    </Pane>
  );
}
