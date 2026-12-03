import { useState, type DragEvent } from "react";
import { useStrings } from "../i18n";
import type { DemoSamples, SlotId, SlotParse } from "../state/workbench";
import type { Workbench } from "../state/useWorkbench";
import { Pane } from "./Pane";

interface SlotProps {
  slot: SlotId;
  label: string;
  parsed: SlotParse | null;
  wb: Workbench;
}

function Slot({ slot, label, parsed, wb }: SlotProps) {
  const S = useStrings();
  const inputId = `file-${slot}`;
  return (
    <div className="slot">
      <div className="slot-head">
        <span>{label}</span>
        <span className="actions">
          <label htmlFor={inputId} className="btn">
            {S.timeline.choose}
          </label>
          {parsed && (
            <button type="button" className="btn" onClick={() => wb.clear(slot)}>
              {S.timeline.clear}
            </button>
          )}
        </span>
        <input
          id={inputId}
          type="file"
          className="visually-hidden"
          accept=".net,.txt,.cir,.sp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void wb.loadFile(slot, f);
          }}
        />
      </div>
      {parsed && <div className="dim">{parsed.file.name}</div>}
      {parsed?.error && (
        <div className="parse-error" role="alert">
          <span className="badge badge-error">{S.timeline.parseError}</span>{" "}
          {parsed.error.line !== undefined && (
            <span>
              {S.timeline.line} {parsed.error.line}:{" "}
            </span>
          )}
          <span>
            [{parsed.error.code}] {parsed.error.message}
          </span>
        </div>
      )}
      {parsed?.model && (
        <div className="dim">
          {parsed.model.format} · {parsed.model.components.length} {S.right.components} ·{" "}
          {parsed.model.nets.length} {S.right.nets}
          {parsed.warnings.length > 0 && ` · ${parsed.warnings.length} ${S.timeline.warnings}`}
        </div>
      )}
    </div>
  );
}

export function TimelinePane({
  wb,
  demo,
  reannotatedDemo,
}: {
  wb: Workbench;
  demo?: DemoSamples;
  reannotatedDemo?: DemoSamples;
}) {
  const S = useStrings();
  const [over, setOver] = useState(false);
  const { old, new: next } = wb.view;

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    void wb.dropFiles(Array.from(e.dataTransfer.files));
  };

  return (
    <Pane id="timeline" title={S.timeline.title}>
      <div
        className={`dropzone${over ? " dropzone-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        {demo && (
          <div className="demo-box">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => wb.loadTexts(demo.old, demo.new)}
            >
              {S.demo.load}
            </button>
            <p className="dim">{S.demo.caption}</p>
          </div>
        )}
        {reannotatedDemo && (
          <div className="demo-box">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => wb.loadTexts(reannotatedDemo.old, reannotatedDemo.new)}
            >
              {S.demo.loadReannotated}
            </button>
            <p className="dim">{S.demo.reannotatedCaption}</p>
          </div>
        )}
        <h3 className="section-title">{S.timeline.inputs}</h3>
        <Slot slot="old" label={S.timeline.oldSlot} parsed={old} wb={wb} />
        <Slot slot="new" label={S.timeline.newSlot} parsed={next} wb={wb} />
        {wb.readErrors.map((m, i) => (
          <div key={i} className="parse-error" role="alert">
            <span className="badge badge-error">{S.timeline.readError}</span> {m}
          </div>
        ))}
        {!old && !next && <p className="dim">{S.timeline.empty}</p>}
        <p className="dim">{S.timeline.dropHint}</p>
      </div>
    </Pane>
  );
}
