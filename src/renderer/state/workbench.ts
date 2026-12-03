// Pure workbench state: no DOM, no Node. Reusable by the Electron renderer
// (feed it snapshot texts instead of dropped files).
import {
  audit,
  diffModels,
  generateSpice,
  parseNetlist,
  type AuditFinding,
  type DiffMode,
  type DiffReport,
  type EngineError,
  type NetlistModel,
  type Result,
  type Warning,
} from "../../core";
import { buildAiPack } from "../../core/aiPack";
import { buildReviewReport } from "../../core/report";
import { DEFAULT_RULES, formatRulesText } from "../../core/rules";

export type { DiffMode };
export type SlotId = "old" | "new";

/** Bundled demo netlists (web build only). */
export interface DemoSamples {
  caption: string;
  old: SlotFile;
  new: SlotFile;
}

export interface SlotFile {
  name: string;
  text: string;
}

export interface WorkbenchState {
  old: SlotFile | null;
  new: SlotFile | null;
  diffMode: DiffMode;
  /** Audit only findings touching nets changed by the diff (needs a diff). */
  changedNetsOnly: boolean;
}

export type WorkbenchAction =
  | { type: "setDiffMode"; mode: DiffMode }
  | { type: "setChangedNetsOnly"; value: boolean }
  | { type: "setFile"; slot: SlotId; file: SlotFile }
  | { type: "clear"; slot: SlotId }
  /** Files dropped on the timeline pane, in drop order. */
  | { type: "dropFiles"; files: SlotFile[] };

export const INITIAL_WORKBENCH: WorkbenchState = {
  old: null,
  new: null,
  diffMode: "designator",
  changedNetsOnly: false,
};

export function workbenchReducer(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  switch (action.type) {
    case "setDiffMode":
      return { ...state, diffMode: action.mode };
    case "setChangedNetsOnly":
      return { ...state, changedNetsOnly: action.value };
    case "setFile":
      return { ...state, [action.slot]: action.file };
    case "clear":
      return { ...state, [action.slot]: null };
    case "dropFiles": {
      const f = action.files;
      if (f.length === 0) return state;
      if (f.length >= 2) return { ...state, old: f[0] as SlotFile, new: f[1] as SlotFile };
      // Single file: fill the new slot if free, else the old slot, else replace new.
      const file = f[0] as SlotFile;
      if (state.new === null) return { ...state, new: file };
      if (state.old === null) return { ...state, old: file };
      return { ...state, new: file };
    }
    default:
      return state;
  }
}

export interface SlotParse {
  file: SlotFile;
  model: NetlistModel | null;
  error: EngineError | null;
  warnings: Warning[];
}

export interface WorkbenchView {
  old: SlotParse | null;
  new: SlotParse | null;
  spice: string | null;
  diff: DiffReport | null;
  diffError: EngineError | null;
  /** Change counts of both diff modes for the same pair (null without a diff). */
  diffCounts: DiffCounts | null;
  findings: AuditFinding[];
  diffMode: DiffMode;
  /** True only when the filter is requested AND a diff exists. */
  changedNetsOnly: boolean;
}

/** Number of reported differences in a DiffReport. */
export function diffSize(r: DiffReport): number {
  return r.added.length + r.removed.length + r.rewired.length + r.changed.length;
}

export interface DiffCounts {
  designator: number;
  topology: number;
}

export interface FindingsSummary {
  error: number;
  warn: number;
  info: number;
}

export function summarizeFindings(findings: readonly AuditFinding[]): FindingsSummary {
  const s: FindingsSummary = { error: 0, warn: 0, info: 0 };
  for (const f of findings) s[f.severity] += 1;
  return s;
}

/** Pure: builds the AI review pack text from the current view. */
export function buildReviewPack(view: WorkbenchView): string {
  const pack = buildAiPack({
    rulesText: formatRulesText(DEFAULT_RULES),
    diff: view.diff,
    findings: view.findings,
    spice: view.spice,
  });
  // buildAiPack has no mode field: label the section headers instead.
  let out = pack;
  if (view.diff) out = out.replace("=== DIFF REPORT ===", `=== DIFF REPORT (mode: ${view.diffMode}) ===`);
  if (view.changedNetsOnly) {
    out = out.replace("=== AUDIT FINDINGS ===", "=== AUDIT FINDINGS (changed nets only) ===");
  }
  return out;
}

/** Snapshot sequence numbers shown in the report (desktop only). */
export interface ReportIds {
  oldSeq: number | null;
  newSeq: number | null;
}

function slotLabel(slot: SlotParse | null, seq: number | null | undefined): string | null {
  if (!slot) return null;
  return seq != null ? `#${seq} ${slot.file.name}` : slot.file.name;
}

/** Pure: builds the Markdown Review_Report from the current view; the timestamp is supplied by the caller. */
export function buildReport(view: WorkbenchView, ids: ReportIds | undefined, timestamp: string): string {
  return buildReviewReport({
    timestamp,
    oldLabel: slotLabel(view.old, ids?.oldSeq),
    newLabel: slotLabel(view.new, ids?.newSeq),
    diffMode: view.diffMode,
    changedNetsOnly: view.changedNetsOnly,
    diff: view.diff,
    findings: view.findings,
    spice: view.spice,
  });
}

export function parseSlot(file: SlotFile | null): SlotParse | null {
  if (!file) return null;
  const r: Result<NetlistModel> = parseNetlist(file.text, file.name);
  return r.ok
    ? { file, model: r.value, error: null, warnings: r.warnings }
    : { file, model: null, error: r.error, warnings: r.warnings };
}

/** Never throws; every failure is surfaced as data. */
export function computeView(state: WorkbenchState): WorkbenchView {
  const o = parseSlot(state.old);
  const n = parseSlot(state.new);
  let diff: DiffReport | null = null;
  let diffError: EngineError | null = null;
  let diffCounts: DiffCounts | null = null;
  if (o?.model && n?.model) {
    const dd = diffModels(o.model, n.model, "designator");
    const dt = diffModels(o.model, n.model, "topology");
    const d = state.diffMode === "designator" ? dd : dt;
    if (d.ok) diff = d.value;
    else diffError = d.error;
    if (dd.ok && dt.ok) diffCounts = { designator: diffSize(dd.value), topology: diffSize(dt.value) };
  }
  const changedNetsOnly = state.changedNetsOnly && diff !== null;
  const changed = changedNetsOnly && diff ? new Set(diff.touchedNets) : undefined;
  return {
    old: o,
    new: n,
    spice: n?.model ? generateSpice(n.model) : null,
    diff,
    diffError,
    diffCounts,
    findings: n?.model ? audit(n.model, DEFAULT_RULES, changed) : [],
    diffMode: state.diffMode,
    changedNetsOnly,
  };
}

