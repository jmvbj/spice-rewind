// Pure Version_Timeline state for the desktop renderer: no DOM, no Node, no window.
// Versions belong to projects; a pair (old, new) always lies inside one project.
import type { DiffReport, EngineError } from "../../core";

/** Structural subset of SnapshotMeta (src/node) so this module stays dependency-free. */
export interface VersionMeta {
  seq: number;
  timestamp: string;
  sourceName: string;
  componentCount: number;
  netCount: number;
  /** Project of the version; versions without one share a single implicit project. */
  projectId?: string;
  /** 1-based revision inside the project. */
  rev?: number;
  /** Folder the netlist file was saved in. */
  sourceDir?: string;
  /** Free-text remark added by the user. */
  note?: string;
}

/** Structural subset of ProjectInfo (src/node). */
export interface ProjectMeta {
  id: string;
  name: string;
  nameLocked: boolean;
  versionCount: number;
  latestSeq: number;
  latestTimestamp: string;
}

export interface TimelineNotice {
  id: number;
  kind: "parse-error" | "error";
  fileName: string;
  line?: number;
  message: string;
  /** Set for KiCad errors: the UI shows its own text for the code and appends `detail`. */
  code?: string;
  detail?: string;
}

export interface TimelineState {
  /** Newest first. */
  versions: VersionMeta[];
  /** Most recently updated first. */
  projects: ProjectMeta[];
  newSeq: number | null;
  oldSeq: number | null;
  /**
   * False: a selected version is compared with its predecessor in time.
   * True: the user picks any two versions of one project; the earlier one is "old", the later one "new".
   */
  pairMode: boolean;
  /** Number of changes vs the immediately previous version of the project, by new seq (when known). */
  changes: Record<number, number>;
  notices: TimelineNotice[];
  /** Row to flash after a live version event. */
  flashSeq: number | null;
  nextNoticeId: number;
}

export type TimelineAction =
  | { type: "reset" }
  | { type: "loaded"; versions: VersionMeta[]; projects?: ProjectMeta[] }
  | { type: "versionAdded"; meta: VersionMeta }
  /** Versions and projects were edited (rename, merge, split); keeps the selection when it is still valid. */
  | { type: "projectsChanged"; versions: VersionMeta[]; projects: ProjectMeta[] }
  | { type: "setProjects"; projects: ProjectMeta[] }
  /** Selects a version; it is compared with the previous version (by time) of the same project. */
  | { type: "select"; seq: number }
  | { type: "setPairMode"; value: boolean }
  | { type: "recordChanges"; seq: number; count: number }
  | { type: "skipped"; filePath: string; error?: Pick<EngineError, "message"> & { line?: number } }
  | { type: "watchError"; message: string; filePath?: string }
  | { type: "kicadError"; project: string; code: string; message: string; detail?: string }
  | { type: "jlcError"; project: string; code: string; message: string; detail?: string }
  | { type: "dismissNotice"; id: number }
  | { type: "clearFlash" };

export const INITIAL_TIMELINE: TimelineState = {
  versions: [],
  projects: [],
  newSeq: null,
  oldSeq: null,
  pairMode: false,
  changes: {},
  notices: [],
  flashSeq: null,
  nextNoticeId: 1,
};

const MAX_NOTICES = 5;

export function fileBaseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

/** The next older version in the same project as `seq`, or null. */
export function previousInProject(versions: readonly VersionMeta[], seq: number): number | null {
  const target = versions.find((v) => v.seq === seq);
  if (!target) return null;
  let best: number | null = null;
  for (const v of versions) {
    if (v.projectId === target.projectId && v.seq < seq && (best === null || v.seq > best)) best = v.seq;
  }
  return best;
}

function latestVsPrevious(versions: VersionMeta[]): Pick<TimelineState, "newSeq" | "oldSeq"> {
  const newSeq = versions[0]?.seq ?? null;
  return { newSeq, oldSeq: newSeq === null ? null : previousInProject(versions, newSeq) };
}

/** Keeps the selection when it still exists (its project may have changed), else selects the latest. */
function reselect(state: TimelineState, versions: VersionMeta[]): Pick<TimelineState, "newSeq" | "oldSeq"> {
  const n = versions.find((v) => v.seq === state.newSeq);
  if (n && state.pairMode && state.oldSeq !== null) {
    const o = versions.find((v) => v.seq === state.oldSeq);
    if (o && o.projectId === n.projectId && o.seq < n.seq) return { newSeq: n.seq, oldSeq: o.seq };
  }
  return n ? { newSeq: n.seq, oldSeq: previousInProject(versions, n.seq) } : latestVsPrevious(versions);
}

function pushNotice(s: TimelineState, n: Omit<TimelineNotice, "id">): TimelineState {
  const notice: TimelineNotice = { ...n, id: s.nextNoticeId };
  return {
    ...s,
    notices: [notice, ...s.notices].slice(0, MAX_NOTICES),
    nextNoticeId: s.nextNoticeId + 1,
  };
}

export function timelineReducer(state: TimelineState, action: TimelineAction): TimelineState {
  switch (action.type) {
    case "reset":
      return INITIAL_TIMELINE;
    case "loaded": {
      const versions = [...action.versions].sort((a, b) => b.seq - a.seq);
      return { ...state, versions, projects: action.projects ?? [], changes: {}, flashSeq: null, ...latestVsPrevious(versions) };
    }
    case "versionAdded": {
      if (state.versions.some((v) => v.seq === action.meta.seq)) return state;
      const versions = [action.meta, ...state.versions].sort((a, b) => b.seq - a.seq);
      // A hand-picked pair stays put; otherwise the newest version is shown against its predecessor.
      const keep = state.pairMode ? { newSeq: state.newSeq, oldSeq: state.oldSeq } : latestVsPrevious(versions);
      return { ...state, versions, flashSeq: action.meta.seq, ...keep };
    }
    case "projectsChanged": {
      const versions = [...action.versions].sort((a, b) => b.seq - a.seq);
      return { ...state, versions, projects: action.projects, changes: {}, ...reselect(state, versions) };
    }
    case "setProjects":
      return { ...state, projects: action.projects };
    case "select": {
      const target = state.versions.find((v) => v.seq === action.seq);
      if (!target) return state;
      if (!state.pairMode) {
        return { ...state, newSeq: action.seq, oldSeq: previousInProject(state.versions, action.seq) };
      }
      // Pair mode: the second click (same project) completes the pair; any other click starts a new pair.
      const first = state.oldSeq === null && state.newSeq !== null ? state.versions.find((v) => v.seq === state.newSeq) : undefined;
      if (first && first.seq !== target.seq && first.projectId === target.projectId) {
        const [o, n] = first.seq < target.seq ? [first.seq, target.seq] : [target.seq, first.seq];
        return { ...state, oldSeq: o, newSeq: n };
      }
      return { ...state, newSeq: target.seq, oldSeq: null };
    }
    case "setPairMode": {
      if (state.pairMode === action.value) return state;
      if (action.value) return { ...state, pairMode: true };
      // Leaving pair mode: back to "selected version vs its predecessor".
      return {
        ...state,
        pairMode: false,
        oldSeq: state.newSeq === null ? null : previousInProject(state.versions, state.newSeq),
      };
    }    case "recordChanges":
      return { ...state, changes: { ...state.changes, [action.seq]: action.count } };
    case "skipped":
      return pushNotice(state, {
        kind: "parse-error",
        fileName: fileBaseName(action.filePath),
        line: action.error?.line,
        message: action.error?.message ?? "parse error",
      });
    case "watchError":
      return pushNotice(state, {
        kind: "error",
        fileName: action.filePath ? fileBaseName(action.filePath) : "",
        message: action.message,
      });
    case "kicadError":
      return pushNotice(state, {
        kind: "error",
        fileName: action.project,
        message: action.message,
        code: action.code,
        ...(action.detail !== undefined ? { detail: action.detail } : {}),
      });
    case "jlcError":
      // The "jlc:" prefix tells the pane which table of texts belongs to the code.
      return pushNotice(state, {
        kind: "error",
        fileName: action.project,
        message: action.message,
        code: `jlc:${action.code}`,
        ...(action.detail !== undefined ? { detail: action.detail } : {}),
      });
    case "dismissNotice":
      return { ...state, notices: state.notices.filter((n) => n.id !== action.id) };
    case "clearFlash":
      return state.flashSeq === null ? state : { ...state, flashSeq: null };
    default:
      return state;
  }
}

export function countChanges(d: DiffReport | null): number | null {
  if (!d) return null;
  return d.added.length + d.removed.length + d.rewired.length + d.changed.length;
}

/** Local HH:MM:SS from an ISO timestamp; falls back to the raw text when unparsable. */
export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Local "YYYY-MM-DD HH:MM:SS" from an ISO timestamp; falls back to the raw text when unparsable. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${formatTime(iso)}`;
}
