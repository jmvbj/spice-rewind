// Pure Version_Timeline state for the desktop renderer: no DOM, no Node, no window.
import type { DiffReport, EngineError } from "../../core";

/** Structural subset of SnapshotMeta (src/node) so this module stays dependency-free. */
export interface VersionMeta {
  seq: number;
  timestamp: string;
  sourceName: string;
  componentCount: number;
  netCount: number;
}

export interface TimelineNotice {
  id: number;
  kind: "parse-error" | "error";
  fileName: string;
  line?: number;
  message: string;
}

export interface TimelineState {
  /** Newest first. */
  versions: VersionMeta[];
  newSeq: number | null;
  oldSeq: number | null;
  /** Number of changes vs the immediately previous version, by new seq (when known). */
  changes: Record<number, number>;
  notices: TimelineNotice[];
  /** Row to flash after a live version event. */
  flashSeq: number | null;
  nextNoticeId: number;
}

export type TimelineAction =
  | { type: "reset" }
  | { type: "loaded"; versions: VersionMeta[] }
  | { type: "versionAdded"; meta: VersionMeta }
  | { type: "selectNew"; seq: number }
  | { type: "selectOld"; seq: number }
  | { type: "recordChanges"; seq: number; count: number }
  | { type: "skipped"; filePath: string; error?: Pick<EngineError, "message"> & { line?: number } }
  | { type: "watchError"; message: string; filePath?: string }
  | { type: "dismissNotice"; id: number }
  | { type: "clearFlash" };

export const INITIAL_TIMELINE: TimelineState = {
  versions: [],
  newSeq: null,
  oldSeq: null,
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

function previousOf(versions: readonly VersionMeta[], seq: number): number | null {
  // versions are newest first: the previous one is the next older entry.
  let best: number | null = null;
  for (const v of versions) if (v.seq < seq && (best === null || v.seq > best)) best = v.seq;
  return best;
}

function latestVsPrevious(versions: VersionMeta[]): Pick<TimelineState, "newSeq" | "oldSeq"> {
  const newSeq = versions[0]?.seq ?? null;
  return { newSeq, oldSeq: newSeq === null ? null : previousOf(versions, newSeq) };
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
      return { ...state, versions, changes: {}, flashSeq: null, ...latestVsPrevious(versions) };
    }
    case "versionAdded": {
      if (state.versions.some((v) => v.seq === action.meta.seq)) return state;
      const versions = [action.meta, ...state.versions].sort((a, b) => b.seq - a.seq);
      return { ...state, versions, flashSeq: action.meta.seq, ...latestVsPrevious(versions) };
    }
    case "selectNew": {
      if (!state.versions.some((v) => v.seq === action.seq)) return state;
      // Keep a user-chosen older "old" when it is still older than the new selection.
      const keepOld = state.oldSeq !== null && state.oldSeq < action.seq;
      return {
        ...state,
        newSeq: action.seq,
        oldSeq: keepOld ? state.oldSeq : previousOf(state.versions, action.seq),
      };
    }
    case "selectOld": {
      if (!state.versions.some((v) => v.seq === action.seq)) return state;
      if (state.newSeq === action.seq) return state;
      // Choosing an old version newer than the current "new" swaps the pair.
      if (state.newSeq !== null && action.seq > state.newSeq) {
        return { ...state, oldSeq: state.newSeq, newSeq: action.seq };
      }
      return { ...state, oldSeq: action.seq };
    }
    case "recordChanges":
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
