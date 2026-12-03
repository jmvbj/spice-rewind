import { useEffect, useRef, useState } from "react";
import { useStrings } from "../i18n";
import { buildReport, buildReviewPack, type ReportIds, type WorkbenchView } from "../state/workbench";

const PACK_FILENAME = "spice-rewind-review.md";

type Status =
  | { kind: "none" }
  | { kind: "copied"; chars: number }
  | { kind: "exported"; path: string }
  | { kind: "exportFailed"; message: string }
  | { kind: "failed"; message: string; text: string };

function reportName(ids: ReportIds | undefined): string {
  return ids?.newSeq != null ? `spice-rewind-report-${ids.newSeq}.md` : "spice-rewind-report.md";
}

export function PackControls({ view, reportIds }: { view: WorkbenchView; reportIds?: ReportIds }) {
  const S = useStrings();
  const [status, setStatus] = useState<Status>({ kind: "none" });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const enabled = view.new?.model != null;

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (status.kind === "failed") {
      area.current?.focus();
      area.current?.select();
    }
  }, [status]);

  const copy = async () => {
    const text = buildReviewPack(view);
    if (timer.current) clearTimeout(timer.current);
    try {
      const bridge = window.spiceRewind;
      if (bridge) {
        const r = await bridge.copyText(text);
        if (!r.ok) throw new Error(r.error);
      } else {
        if (!navigator.clipboard) throw new Error("Clipboard API unavailable (insecure context?)");
        await navigator.clipboard.writeText(text);
      }
      setStatus({ kind: "copied", chars: text.length });
      timer.current = setTimeout(() => setStatus({ kind: "none" }), 3000);
    } catch (e) {
      console.error("Clipboard write failed", e);
      setStatus({ kind: "failed", message: e instanceof Error ? e.message : String(e), text });
    }
  };

  const download = () => {
    const blob = new Blob([buildReviewPack(view)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement("a");
      a.href = url;
      a.download = PACK_FILENAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      // Deferred so the browser has started the download before the URL dies.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  const exportReport = async () => {
    if (timer.current) clearTimeout(timer.current);
    const name = reportName(reportIds);
    try {
      const markdown = buildReport(view, reportIds, new Date().toISOString());
      const bridge = window.spiceRewind;
      if (bridge) {
        const r = await bridge.exportReport(markdown, name);
        if (!r.ok) throw new Error(r.error);
        if (r.value.cancelled) {
          setStatus({ kind: "none" });
          return;
        }
        setStatus({ kind: "exported", path: r.value.path });
      } else {
        const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        try {
          const a = document.createElement("a");
          a.href = url;
          a.download = name;
          document.body.appendChild(a);
          a.click();
          a.remove();
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        setStatus({ kind: "exported", path: name });
      }
    } catch (e) {
      console.error("Report export failed", e);
      setStatus({ kind: "exportFailed", message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <>
      <div className="actions">
        <button type="button" className="btn" disabled={!enabled} onClick={() => void copy()}>
          {S.right.copy}
        </button>
        <button type="button" className="btn" disabled={!enabled} onClick={download}>
          {S.right.download}
        </button>
        <button type="button" className="btn" disabled={!enabled} onClick={() => void exportReport()}>
          {S.right.exportReport}
        </button>
      </div>
      {!enabled && <p className="dim">{S.right.needNew}</p>}
      <div role="status" aria-live="polite">
        {status.kind === "copied" && (
          <p>
            {S.right.copied} ({status.chars} {S.right.chars})
          </p>
        )}
        {status.kind === "exported" && (
          <p>
            {S.right.exported} {status.path}
          </p>
        )}
        {status.kind === "exportFailed" && (
          <p className="parse-error" role="alert">
            <span className="badge badge-error">{S.right.exportFailed}</span> {status.message}
          </p>
        )}
      </div>
      {status.kind === "failed" && (
        <div className="pack-modal" role="dialog" aria-modal="true" aria-label={S.right.packLabel}>
          <div className="pack-modal-box">
            <p className="parse-error" role="alert">
              <span className="badge badge-error">{S.right.copyFailed}</span> {status.message}
            </p>
            <p className="dim">{S.right.copyFailedHint}</p>
            <textarea
              ref={area}
              className="pack-text"
              readOnly
              aria-label={S.right.packLabel}
              value={status.text}
            />
            <div className="actions">
              <button type="button" className="btn" onClick={() => setStatus({ kind: "none" })}>
                {S.right.close}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
