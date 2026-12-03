import { useStrings } from "../i18n";
import { formatTime } from "../state/timeline";
import type { DesktopWorkbench } from "../state/useDesktopWorkbench";
import { Pane } from "./Pane";

export function VersionTimelinePane({ wb }: { wb: DesktopWorkbench }) {
  const S = useStrings();
  const { timeline: t } = wb;
  return (
    <Pane id="timeline" title={S.timeline.title}>
      <div className="vt-head">
        <button type="button" className="btn btn-primary" disabled={wb.busy} onClick={() => void wb.chooseAndWatch()}>
          {S.desktop.watch}
        </button>
        {wb.status === "watching" && (
          <button type="button" className="btn" onClick={() => void wb.stop()}>
            {S.desktop.stop}
          </button>
        )}
      </div>
      <div className="vt-folder" title={wb.folder ?? undefined}>
        <span className={`vt-dot vt-dot-${wb.status}`} aria-hidden="true" />
        <span className="vt-status" role="status">
          {S.desktop.status[wb.status]}
        </span>{" "}
        <span className="dim">{wb.folder ?? S.desktop.noFolder}</span>
      </div>
      {wb.error && (
        <div className="parse-error" role="alert">
          <span className="badge badge-error">{S.severity.error}</span> {wb.error}
        </div>
      )}
      {t.notices.map((n) => (
        <div key={n.id} className="parse-error" role="alert">
          <span className="badge badge-error">{n.kind === "parse-error" ? S.desktop.skipped : S.severity.error}</span>{" "}
          {n.fileName && <span>{n.fileName}</span>}
          {n.line !== undefined && (
            <span>
              {" "}
              {S.timeline.line} {n.line}
            </span>
          )}
          {": "}
          {n.message}{" "}
          <button type="button" className="btn" onClick={() => wb.dismissNotice(n.id)}>
            {S.desktop.dismiss}
          </button>
        </div>
      ))}
      <h3 className="section-title">{S.desktop.versions}</h3>
      {t.versions.length === 0 ? (
        <p className="dim">{S.desktop.noVersions}</p>
      ) : (
        <>
          <p className="dim">{S.desktop.hint}</p>
          <ul className="vt-list" aria-label={S.desktop.versions}>
            {t.versions.map((v) => {
              const isNew = v.seq === t.newSeq;
              const isOld = v.seq === t.oldSeq;
              const delta = t.changes[v.seq];
              return (
                <li
                  key={v.seq}
                  className={`vt-row${isNew ? " vt-new" : ""}${isOld ? " vt-old" : ""}${
                    t.flashSeq === v.seq ? " vt-flash" : ""
                  }`}
                >
                  <button
                    type="button"
                    className="vt-select"
                    aria-pressed={isNew}
                    onClick={(e) => wb.select(v.seq, e.shiftKey || e.ctrlKey ? "old" : "new")}
                  >
                    <span className="vt-seq">#{v.seq}</span> <span>{formatTime(v.timestamp)}</span>{" "}
                    <span className="vt-src">{v.sourceName}</span>
                    <span className="dim">
                      {" "}
                      {v.componentCount} {S.right.components} · {v.netCount} {S.right.nets}
                      {delta !== undefined && ` · Δ ${delta} ${S.desktop.changes}`}
                    </span>
                  </button>
                  {isNew && <span className="badge badge-info">{S.desktop.newTag}</span>}
                  {isOld && <span className="badge badge-warn">{S.desktop.oldTag}</span>}
                  {!isNew && !isOld && (
                    <button type="button" className="btn" onClick={() => wb.select(v.seq, "old")}>
                      {S.desktop.setOld}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Pane>
  );
}
