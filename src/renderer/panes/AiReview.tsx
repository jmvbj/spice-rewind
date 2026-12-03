import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { buildReviewPack, type WorkbenchView } from "../state/workbench";
import type { SpiceRewindApi } from "../../main/bridge";

type State =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "needConfig" }
  | { kind: "done"; text: string; savedTo?: string; saveError?: string }
  | { kind: "failed"; message: string };

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return "";
  }
}

/** Desktop only: sends the review pack to the configured model and shows the answer. */
export function AiReview({ api, view }: { api: SpiceRewindApi; view: WorkbenchView }) {
  const { S, lang } = useI18n();
  const [state, setState] = useState<State>({ kind: "idle" });
  const [host, setHost] = useState("");
  const [copied, setCopied] = useState(false);
  const enabled = view.new?.model != null && state.kind !== "running";

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api.getAiConfig();
        if (alive && r.ok) setHost(hostOf(r.value.baseUrl));
      } catch (e) {
        console.error("AI config unavailable", e);
      }
    })();
    return () => {
      alive = false;
    };
  }, [api, state.kind]);

  const run = async () => {
    setCopied(false);
    try {
      const cfg = await api.getAiConfig();
      if (!cfg.ok) throw new Error(cfg.error);
      if (!cfg.value.baseUrl || !cfg.value.model || !cfg.value.keySet) {
        setState({ kind: "needConfig" });
        return;
      }
      setState({ kind: "running" });
      const r = await api.aiReview(buildReviewPack(view), lang);
      setState(r.ok ? { kind: "done", text: r.value } : { kind: "failed", message: r.error });
    } catch (e) {
      console.error("AI review failed", e);
      setState({ kind: "failed", message: e instanceof Error ? e.message : String(e) });
    }
  };

  /** Saves the answer as a Markdown file through the native save dialog. */
  const downloadResult = async (current: { text: string }) => {
    try {
      const r = await api.exportReport(current.text, "spice-rewind-ai-review.md");
      if (!r.ok) throw new Error(r.error);
      if (r.value.cancelled) return;
      setState({ kind: "done", text: current.text, savedTo: r.value.path });
    } catch (e) {
      console.error("Download AI result failed", e);
      setState({ kind: "done", text: current.text, saveError: e instanceof Error ? e.message : String(e) });
    }
  };

  const copyResult = async (text: string) => {
    try {
      const r = await api.copyText(text);
      if (!r.ok) throw new Error(r.error);
      setCopied(true);
    } catch (e) {
      console.error("Copy AI result failed", e);
    }
  };

  return (
    <div>
      <div className="actions">
        <button type="button" className="btn" disabled={!enabled} onClick={() => void run()}>
          {state.kind === "running" ? S.ai.running : S.ai.run}
        </button>
      </div>
      {host ? <p className="dim">{S.ai.disclosure.replace("{host}", host)}</p> : null}
      <div role="status" aria-live="polite">
        {state.kind === "needConfig" && <p className="dim">{S.ai.needConfig}</p>}
        {state.kind === "failed" && (
          <p className="parse-error" role="alert">
            <span className="badge badge-error">{S.ai.failed}</span> {state.message}
          </p>
        )}
      </div>
      {state.kind === "done" && (
        <>
          <h3 className="section-title">{S.ai.resultTitle}</h3>
          <pre className="code" aria-label={S.ai.resultTitle}>
            {state.text}
          </pre>
          <div className="actions">
            <button type="button" className="btn" onClick={() => void copyResult(state.text)}>
              {copied ? S.right.copied : S.ai.copyResult}
            </button>
            <button type="button" className="btn" onClick={() => void downloadResult(state)}>
              {S.ai.download}
            </button>
          </div>
          {state.savedTo && (
            <p>
              {S.right.exported} {state.savedTo}
            </p>
          )}
          {state.saveError && (
            <p className="parse-error" role="alert">
              <span className="badge badge-error">{S.right.exportFailed}</span> {state.saveError}
            </p>
          )}
        </>
      )}
    </div>
  );
}