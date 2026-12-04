import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import type { JlcBackupResult, JlcProjectInfo, KicadBackupResult, KicadProjectInfo, SpiceRewindApi, ProcessPairResult, Snapshot, WatchState } from "../../main/bridge";
import type { AsciiSelection } from "../../core";
import { computeAscii, type DiffMode, type SlotParse, type WorkbenchView } from "./workbench";
import {
  INITIAL_TIMELINE,
  countChanges,
  previousInProject,
  timelineReducer,
  type TimelineState,
} from "./timeline";

export type WatchStatus = "stopped" | "watching" | "error";

export interface DesktopWorkbench {
  view: WorkbenchView;
  timeline: TimelineState;
  /** Folders being watched. */
  folders: string[];
  /** Saved folders that cannot be watched right now; they can still be removed from the list. */
  unavailable: string[];
  /** KiCad projects found in the watched folders, with their state. */
  kicadProjects: KicadProjectInfo[];
  /** JLC EDA projects found in the watched folders, with their state. */
  jlcProjects: JlcProjectInfo[];
  /** Where the snapshot store shared by all folders lives (null until known). */
  storeDir: string | null;
  status: WatchStatus;
  /** Last operation error (folder choice, processing), or null. */
  error: string | null;
  busy: boolean;
  /** Opens the folder picker and watches the chosen folder in addition to the ones already watched. */
  chooseAndWatch: () => Promise<void>;
  /** Stops watching a folder; its snapshots stay. */
  removeFolder: (folder: string) => Promise<void>;
  /** Selects a version; it is compared with the previous version of the same project. */
  select: (seq: number) => void;
  /** On: pick any two versions of one project to compare. Off: compare a version with its predecessor. */
  setPairMode: (value: boolean) => void;
  dismissNotice: (id: number) => void;
  setDiffMode: (mode: DiffMode) => void;
  setChangedNetsOnly: (value: boolean) => void;
  selectAscii: (selection: AsciiSelection | null) => void;
  /** An empty name restores the automatic project name. */
  renameProject: (projectId: string, name: string) => Promise<void>;
  /** Moves all versions of `fromId` into `intoId`. */
  mergeProjects: (fromId: string, intoId: string) => Promise<void>;
  /** Moves one version into a new project of its own. */
  splitVersion: (seq: number) => Promise<void>;
  /** Sets (or, with an empty text, clears) the remark of a version. */
  setNote: (seq: number, note: string) => Promise<void>;
  /** Exports every KiCad project now; resolves with what happened to each one. */
  backupKicad: () => Promise<KicadBackupResult[]>;
  /** Exports every JLC EDA project now; resolves with what happened to each one. */
  backupJlc: () => Promise<JlcBackupResult[]>;
  /** Reloads versions and projects from the store (after a cleanup, for example). */
  reload: () => Promise<void>;
}

const EMPTY_VIEW = (diffMode: DiffMode): WorkbenchView => ({
  old: null,
  new: null,
  spice: null,
  diff: null,
  diffError: null,
  diffCounts: null,
  findings: [],
  diffMode,
  changedNetsOnly: false,
  asciiSelection: null,
  asciiView: null,
  asciiError: null,
  asciiOptions: [],
  projectMismatch: null,
});

function slot(s: Snapshot | null | undefined): SlotParse | null {
  if (!s) return null;
  return { file: { name: s.sourceName, text: s.spice }, model: s.model, error: null, warnings: [] };
}

export function useDesktopWorkbench(api: SpiceRewindApi): DesktopWorkbench {
  const [timeline, dispatch] = useReducer(timelineReducer, INITIAL_TIMELINE);
  const [folders, setFolders] = useState<string[]>([]);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [kicadProjects, setKicadProjects] = useState<KicadProjectInfo[]>([]);
  const [jlcProjects, setJlcProjects] = useState<JlcProjectInfo[]>([]);
  const [storeDir, setStoreDir] = useState<string | null>(null);
  const [status, setStatus] = useState<WatchStatus>("stopped");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [diffMode, setDiffMode] = useState<DiffMode>("designator");
  const [changedNetsOnly, setChangedNetsOnly] = useState(false);
  const [asciiExplicit, setAsciiExplicit] = useState<{ seq: number | null; sel: AsciiSelection } | null>(null);
  const [pair, setPair] = useState<{
    result: ProcessPairResult;
    oldSnap: Snapshot | null;
    newSnap: Snapshot | null;
  } | null>(null);

  /** Takes over the watch state reported by the main process (folders, store location, versions, projects). */
  const apply = useCallback((state: WatchState): void => {
    setFolders(state.folders);
    setUnavailable(state.unavailable);
    setKicadProjects(state.kicadProjects);
    setJlcProjects(state.jlcProjects);
    setStoreDir(state.storeDir);
    setStatus(state.folders.length > 0 ? "watching" : "stopped");
    setError(null);
    dispatch({ type: "projectsChanged", versions: state.versions, projects: state.projects });
    for (const w of state.warnings) {
      if (w.code === "FOLDER_UNAVAILABLE") dispatch({ type: "watchError", message: w.message });
    }
  }, []);
  // Subscribe once; always unsubscribe on unmount. Auto-resume the saved folders.
  useEffect(() => {
    let alive = true;
    const off = api.onEvent((ev) => {
      if (!alive) return;
      if (ev.type === "version") {
        dispatch({ type: "versionAdded", meta: ev.meta });
        // A new version may have created or updated a project.
        void api
          .listProjects()
          .then((r) => {
            if (alive && r.ok) dispatch({ type: "setProjects", projects: r.value });
            else if (!r.ok) console.error("listProjects failed:", r.error);
          })
          .catch((e: unknown) => console.error("listProjects failed:", e));
      }
      else if (ev.type === "skipped") {
        if (ev.reason === "parse-error") {
          dispatch({ type: "skipped", filePath: ev.filePath, error: ev.error });
        }
      } else if (ev.type === "error") {
        setStatus("error");
        dispatch({ type: "watchError", message: ev.message, filePath: ev.filePath });
      } else if (ev.type === "ready") {
        setStatus("watching");
      } else if (ev.type === "kicad-state") {
        setKicadProjects(ev.projects);
      } else if (ev.type === "jlc-state") {
        setJlcProjects(ev.projects);
      } else if (ev.type === "jlc-error") {
        dispatch({ type: "jlcError", project: ev.project, code: ev.error.code, message: ev.error.message, detail: ev.error.detail });
      } else if (ev.type === "kicad-error") {
        dispatch({ type: "kicadError", project: ev.project, code: ev.error.code, message: ev.error.message, detail: ev.error.detail });
      }
    });
    void (async () => {
      try {
        const r = await api.resumeWatching();
        if (!alive) return;
        if (r.ok) apply(r.value);
        else setError(r.error);
      } catch (e) {
        console.error("Auto-resume failed", e);
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
      off();
    };
  }, [api, apply]);

  const chooseAndWatch = useCallback(async () => {
    setBusy(true);
    try {
      const c = await api.chooseFolder();
      if (!c.ok) {
        setError(c.error);
        return;
      }
      if (c.value === null) return;
      const r = await api.addFolder(c.value);
      if (r.ok) apply(r.value);
      else setError(r.error);
    } catch (e) {
      console.error("Choose folder failed", e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [api, apply]);

  const removeFolder = useCallback(
    async (folder: string) => {
      try {
        const r = await api.removeFolder(folder);
        if (r.ok) apply(r.value);
        else setError(r.error);
      } catch (e) {
        console.error("Remove folder failed", e);
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [api, apply],
  );

  // Recompute the pair when the selection or options change.
  const { newSeq, oldSeq } = timeline;
  useEffect(() => {
    if (newSeq === null) {
      setPair(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [pr, ns, os] = await Promise.all([
          api.processPair({ oldSeq, newSeq, diffMode, changedNetsOnly }),
          api.getVersion(newSeq),
          oldSeq === null ? Promise.resolve(null) : api.getVersion(oldSeq),
        ]);
        if (cancelled) return;
        if (!pr.ok) {
          setError(pr.error);
          setPair(null);
          return;
        }
        setError(null);
        setPair({
          result: pr.value,
          newSnap: ns && ns.ok ? ns.value : null,
          oldSnap: os && os.ok ? os.value : null,
        });
        const n = countChanges(pr.value.diff);
        if (n !== null && oldSeq !== null) {
          if (previousInProject(timeline.versions, newSeq) === oldSeq) dispatch({ type: "recordChanges", seq: newSeq, count: n });
        }
      } catch (e) {
        console.error("processPair failed", e);
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // timeline.versions is read only to detect "immediate previous"; selection drives reruns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, newSeq, oldSeq, diffMode, changedNetsOnly]);

  // Clear the flash highlight shortly after it starts.
  useEffect(() => {
    if (timeline.flashSeq === null) return;
    const t = setTimeout(() => dispatch({ type: "clearFlash" }), 1200);
    return () => clearTimeout(t);
  }, [timeline.flashSeq]);

  const view = useMemo<WorkbenchView>(() => {
    if (!pair || newSeq === null) return EMPTY_VIEW(diffMode);
    const r = pair.result;
    const newSlot = slot(pair.newSnap);
    // An explicit selection belongs to the version it was made on.
    const explicit = asciiExplicit && asciiExplicit.seq === newSeq ? asciiExplicit.sel : null;
    return {
      old: slot(pair.oldSnap),
      new: newSlot,
      spice: r.spice,
      diff: r.diff,
      diffError: r.oldError,
      diffCounts: r.diffCounts,
      findings: r.findings,
      diffMode,
      changedNetsOnly: changedNetsOnly && r.diff !== null,
      ...computeAscii(newSlot?.model ?? null, explicit, r.diff, r.findings),
      projectMismatch: null,
    };
  }, [pair, newSeq, diffMode, changedNetsOnly, asciiExplicit]);

  const selectAscii = useCallback(
    (selection: AsciiSelection | null) =>
      setAsciiExplicit(selection === null ? null : { seq: newSeq, sel: selection }),
    [newSeq],
  );

  /** Reloads versions and projects after an edit and keeps the selection where possible. */
  const refreshProjects = useCallback(async (): Promise<void> => {
    const [vs, ps] = await Promise.all([api.listVersions(), api.listProjects()]);
    if (!vs.ok) throw new Error(vs.error);
    if (!ps.ok) throw new Error(ps.error);
    dispatch({ type: "projectsChanged", versions: vs.value, projects: ps.value });
  }, [api]);

  const editProjects = useCallback(
    async (action: () => Promise<{ ok: true } | { ok: false; error: string }>): Promise<void> => {
      try {
        const r = await action();
        if (!r.ok) throw new Error(r.error);
        await refreshProjects();
        setError(null);
      } catch (e) {
        console.error("Project edit failed", e);
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [refreshProjects],
  );

  const renameProject = useCallback((id: string, name: string) => editProjects(() => api.renameProject(id, name)), [api, editProjects]);
  const mergeProjects = useCallback((from: string, into: string) => editProjects(() => api.mergeProjects(from, into)), [api, editProjects]);
  const splitVersion = useCallback((seq: number) => editProjects(() => api.splitVersion(seq)), [api, editProjects]);
  const setNote = useCallback((seq: number, note: string) => editProjects(() => api.setVersionNote(seq, note)), [api, editProjects]);

  const backupKicad = useCallback(async (): Promise<KicadBackupResult[]> => {
    try {
      const r = await api.backupKicadNow();
      if (!r.ok) {
        setError(r.error);
        return [];
      }
      await refreshProjects();
      return r.value;
    } catch (e) {
      console.error("KiCad backup failed", e);
      setError(e instanceof Error ? e.message : String(e));
      return [];
    }
  }, [api, refreshProjects]);

  const backupJlc = useCallback(async (): Promise<JlcBackupResult[]> => {
    try {
      const r = await api.backupJlcNow();
      if (!r.ok) {
        setError(r.error);
        return [];
      }
      await refreshProjects();
      return r.value;
    } catch (e) {
      console.error("JLC EDA backup failed", e);
      setError(e instanceof Error ? e.message : String(e));
      return [];
    }
  }, [api, refreshProjects]);

  const select = useCallback((seq: number) => dispatch({ type: "select", seq }), []);
  const setPairMode = useCallback((value: boolean) => dispatch({ type: "setPairMode", value }), []);
  const dismissNotice = useCallback((id: number) => dispatch({ type: "dismissNotice", id }), []);

  return {
    view,
    timeline,
    folders,
    unavailable,
    kicadProjects,
    jlcProjects,
    storeDir,
    status,
    error,
    busy,
    chooseAndWatch,
    removeFolder,
    select,
    setPairMode,
    dismissNotice,
    setDiffMode,
    setChangedNetsOnly,
    selectAscii,
    renameProject,
    mergeProjects,
    splitVersion,
    setNote,
    backupKicad,
    backupJlc,
    reload: refreshProjects,
  };
}
