import { useState } from "react";
import { useStrings } from "../i18n";
import { kicadErrorText } from "../state/kicadText";
import { formatDateTime, type ProjectMeta, type VersionMeta } from "../state/timeline";
import type { DesktopWorkbench } from "../state/useDesktopWorkbench";
import { Pane } from "./Pane";

function VersionRow({ v, wb, canSplit }: { v: VersionMeta; wb: DesktopWorkbench; canSplit: boolean }) {
  const S = useStrings();
  const t = wb.timeline;
  const [editingNote, setEditingNote] = useState<string | null>(null);
  const selected = v.seq === t.newSeq;
  const isOld = t.pairMode && v.seq === t.oldSeq;
  const delta = t.changes[v.seq];
  return (
    <li className={`vt-row${selected ? " vt-new" : ""}${isOld ? " vt-old" : ""}${t.flashSeq === v.seq ? " vt-flash" : ""}`}>
      <button
        type="button"
        className="vt-select"
        aria-pressed={selected || isOld}
        title={v.sourceDir ? `${v.sourceName} \u2014 ${v.sourceDir}` : v.sourceName}
        onClick={() => wb.select(v.seq)}
      >
        <span className="vt-seq">{formatDateTime(v.timestamp)}</span>
        <span className="dim">
          {" "}
          {v.componentCount} {S.right.components} · {v.netCount} {S.right.nets}
          {delta !== undefined && ` · Δ ${delta} ${S.desktop.changes}`}
        </span>
      </button>
      <button type="button" className="btn" onClick={() => setEditingNote(v.note ?? "")}>
        {S.projects.note}
      </button>
      {canSplit && (
        <button
          type="button"
          className="btn"
          title={S.projects.splitHint}
          onClick={() => {
            if (window.confirm(S.projects.splitConfirm)) void wb.splitVersion(v.seq);
          }}
        >
          {S.projects.split}
        </button>
      )}
      {editingNote !== null ? (
        <div className="vt-note-edit">
          <input
            type="text"
            className="ascii-input"
            maxLength={200}
            value={editingNote}
            placeholder={S.projects.notePlaceholder}
            aria-label={S.projects.note}
            autoFocus
            onChange={(e) => setEditingNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                void wb.setNote(v.seq, editingNote);
                setEditingNote(null);
              }
              if (e.key === "Escape") setEditingNote(null);
            }}
          />
          <button
            type="button"
            className="btn"
            onClick={() => {
              void wb.setNote(v.seq, editingNote);
              setEditingNote(null);
            }}
          >
            {S.projects.save}
          </button>
          <button type="button" className="btn" onClick={() => setEditingNote(null)}>
            {S.projects.cancel}
          </button>
        </div>
      ) : v.note ? (
        <div className="dim vt-note">{v.note}</div>
      ) : null}
    </li>
  );
}
function ProjectGroup({
  project,
  versions,
  others,
  wb,
  open,
  onToggle,
}: {
  project: ProjectMeta;
  versions: VersionMeta[];
  others: ProjectMeta[];
  wb: DesktopWorkbench;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const S = useStrings();
  const [editing, setEditing] = useState<string | null>(null);
  const commit = () => {
    if (editing !== null) void wb.renameProject(project.id, editing);
    setEditing(null);
  };
  return (
    <li className="vt-project">
      <details open={open} onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <strong>{project.name}</strong>{" "}
          <span className="dim">
            {project.versionCount} {S.projects.versionsCount}
          </span>
        </summary>
        <div className="actions">
          {editing === null ? (
            <button type="button" className="btn" onClick={() => setEditing(project.name)}>
              {S.projects.rename}
            </button>
          ) : (
            <>
              <input
                type="text"
                className="ascii-input"
                value={editing}
                placeholder={S.projects.namePlaceholder}
                aria-label={S.projects.rename}
                autoFocus
                onChange={(e) => setEditing(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commit();
                  if (e.key === "Escape") setEditing(null);
                }}
              />
              <button type="button" className="btn" onClick={commit}>
                {S.projects.save}
              </button>
              <button type="button" className="btn" onClick={() => setEditing(null)}>
                {S.projects.cancel}
              </button>
            </>
          )}
          {others.length > 0 && (
            <select
              className="vt-select-merge"
              aria-label={S.projects.mergeInto}
              value=""
              onChange={(e) => {
                const target = others.find((o) => o.id === e.target.value);
                if (target && window.confirm(S.projects.mergeConfirm.replace("{from}", project.name).replace("{into}", target.name))) {
                  void wb.mergeProjects(project.id, target.id);
                }
              }}
            >
              <option value="">{S.projects.mergeInto}</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <ul className="vt-list" aria-label={project.name}>
          {versions.map((v) => (
            <VersionRow key={v.seq} v={v} wb={wb} canSplit={versions.length > 1} />
          ))}
        </ul>
      </details>
    </li>
  );
}

export function VersionTimelinePane({ wb }: { wb: DesktopWorkbench }) {
  const S = useStrings();
  const { timeline: t } = wb;
  const [manual, setManual] = useState<Record<string, boolean>>({});
  const [backing, setBacking] = useState(false);
  const [backupText, setBackupText] = useState<string | null>(null);
  const [jlcBacking, setJlcBacking] = useState(false);
  const [jlcBackupText, setJlcBackupText] = useState<string | null>(null);
  const runJlcBackup = async () => {
    setJlcBacking(true);
    setJlcBackupText(null);
    try {
      const r = await wb.backupJlc();
      const count = (...s: string[]) => r.filter((x) => s.includes(x.status)).length;
      const waiting = r.filter((x) => x.error?.code === "EDITOR_RUNNING");
      setJlcBackupText(
        [
          S.jlc.backupResult
            .replace("{created}", String(count("created")))
            .replace("{same}", String(count("duplicate")))
            .replace("{failed}", String(count("error", "parse-error") - waiting.length)),
          waiting.length > 0 ? S.jlc.errors.EDITOR_RUNNING : "",
        ]
          .filter((x) => x !== "")
          .join(" "),
      );
    } finally {
      setJlcBacking(false);
    }
  };
  const runBackup = async () => {
    setBacking(true);
    setBackupText(null);
    try {
      const r = await wb.backupKicad();
      const count = (...s: string[]) => r.filter((x) => s.includes(x.status)).length;
      setBackupText(
        S.kicad.backupResult
          .replace("{created}", String(count("created")))
          .replace("{same}", String(count("duplicate")))
          .replace("{failed}", String(count("error", "parse-error"))),
      );
    } finally {
      setBacking(false);
    }
  };
  const activeProject = t.versions.find((v) => v.seq === t.newSeq)?.projectId;
  // Versions without a project (never produced by the desktop store) share one implicit group.
  const projects: ProjectMeta[] =
    t.projects.length > 0
      ? t.projects
      : t.versions.length > 0
        ? [{ id: "", name: "-", nameLocked: false, versionCount: t.versions.length, latestSeq: t.versions[0]?.seq ?? 0, latestTimestamp: t.versions[0]?.timestamp ?? "" }]
        : [];
  return (
    <Pane id="timeline" title={S.timeline.title}>
      <div className="vt-head">
        <button type="button" className="btn btn-primary" disabled={wb.busy} onClick={() => void wb.chooseAndWatch()}>
          {S.desktop.watch}
        </button>
      </div>
      <div className="vt-folder">
        <span className={`vt-dot vt-dot-${wb.status}`} aria-hidden="true" />
        <span className="vt-status" role="status">
          {S.desktop.status[wb.status]}
        </span>{" "}
        {wb.folders.length === 0 ? <span className="dim">{S.desktop.noFolder}</span> : null}
      </div>
      {wb.folders.length > 0 || wb.unavailable.length > 0 ? (
        <ul className="vt-folders" aria-label={S.desktop.folders}>
          {wb.folders.map((f) => (
            <li key={f}>
              <span className="dim vt-folder-path" title={f}>
                {f}
              </span>
              <button type="button" className="btn" onClick={() => void wb.removeFolder(f)}>
                {S.desktop.stop}
              </button>
            </li>
          ))}
          {wb.unavailable.map((f) => (
            <li key={`missing:${f}`}>
              <span className="badge badge-warn">{S.desktop.unavailable}</span>
              <span className="dim vt-folder-path" title={f}>
                {f}
              </span>
              <button type="button" className="btn" onClick={() => void wb.removeFolder(f)}>
                {S.desktop.stop}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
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
          {n.code?.startsWith("jlc:")
            ? kicadErrorText(S.jlc.errors, { code: n.code.slice(4), message: n.message, detail: n.detail })
            : n.code
              ? kicadErrorText(S.kicad.errors, { code: n.code, message: n.message, detail: n.detail })
              : n.message}{" "}
          <button type="button" className="btn" onClick={() => wb.dismissNotice(n.id)}>
            {S.desktop.dismiss}
          </button>
        </div>
      ))}
      {wb.kicadProjects.length > 0 ? (
        <div className="vt-kicad">
          <h3 className="section-title">{S.kicad.projects}</h3>
          <ul className="vt-folders" aria-label={S.kicad.projects}>
            {wb.kicadProjects.map((p) => (
              <li key={`${p.folder}|${p.name}`}>
                <span className={`badge badge-${p.state === "error" ? "error" : p.state === "closed" ? "info" : "warn"}`}>{S.kicad.states[p.state]}</span>
                <span className="vt-folder-path" title={p.schematic}>
                  {p.name}
                </span>
              </li>
            ))}
          </ul>
          <div className="actions">
            <button type="button" className="btn" disabled={backing} onClick={() => void runBackup()}>
              {backing ? S.kicad.backupRunning : S.kicad.backupNow}
            </button>
          </div>
          {backupText ? <p className="dim">{backupText}</p> : null}
        </div>
      ) : null}
      {wb.jlcProjects.length > 0 ? (
        <div className="vt-kicad">
          <h3 className="section-title">{S.jlc.projects}</h3>
          <ul className="vt-folders" aria-label={S.jlc.projects}>
            {wb.jlcProjects.map((p) => (
              <li key={p.file}>
                <span className={`badge badge-${p.state === "error" ? "error" : p.state === "closed" ? "info" : "warn"}`}>{S.jlc.states[p.state]}</span>
                <span className="vt-folder-path" title={p.file}>
                  {p.name}
                </span>
              </li>
            ))}
          </ul>
          <div className="actions">
            <button type="button" className="btn" disabled={jlcBacking} onClick={() => void runJlcBackup()}>
              {jlcBacking ? S.jlc.backupRunning : S.jlc.backupNow}
            </button>
          </div>
          {jlcBackupText ? <p className="dim">{jlcBackupText}</p> : null}
        </div>
      ) : null}
      <h3 className="section-title">{S.projects.title}</h3>
      {t.versions.length === 0 ? (
        <p className="dim">{S.desktop.noVersions}</p>
      ) : (
        <>
          <p className="dim">{S.projects.hint}</p>
          <label className="toggle">
            <input type="checkbox" checked={t.pairMode} onChange={(e) => wb.setPairMode(e.target.checked)} />{" "}
            {S.projects.pairMode}
          </label>
          <p className="dim">{t.pairMode ? S.projects.pairHint : S.desktop.hint}</p>
          <ul className="vt-projects" aria-label={S.projects.title}>
            {projects.map((p) => (
              <ProjectGroup
                key={p.id}
                project={p}
                versions={t.versions.filter((v) => (v.projectId ?? "") === p.id)}
                others={projects.filter((o) => o.id !== p.id)}
                wb={wb}
                open={manual[p.id] ?? p.id === (activeProject ?? "")}
                onToggle={(open) => setManual((m) => ({ ...m, [p.id]: open }))}
              />
            ))}
          </ul>
        </>
      )}
    </Pane>
  );
}