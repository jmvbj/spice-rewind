// Pure workbench state: no DOM, no Node. Reusable by the Electron renderer
// (feed it snapshot texts instead of dropped files).
import {
  audit,
  buildAsciiView,
  type AsciiSelection,
  diffModels,
  diffSize,
  generateSpice,
  identifyProject,
  matchProjects,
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
import { DEFAULT_RULES, formatRulesText, isAutoNet, isGroundNet, isPowerNet } from "../../core/rules";

export type { DiffMode };
export { diffSize };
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
  /** Explicit ASCII view selection; null = automatic default (see defaultAsciiSelection). */
  asciiSelection: AsciiSelection | null;
}

export type WorkbenchAction =
  | { type: "setDiffMode"; mode: DiffMode }
  | { type: "setChangedNetsOnly"; value: boolean }
  | { type: "selectAscii"; selection: AsciiSelection | null }
  | { type: "setFile"; slot: SlotId; file: SlotFile }
  | { type: "clear"; slot: SlotId }
  /** Files dropped on the timeline pane, in drop order. */
  | { type: "dropFiles"; files: SlotFile[] };

export const INITIAL_WORKBENCH: WorkbenchState = {
  old: null,
  new: null,
  diffMode: "designator",
  changedNetsOnly: false,
  asciiSelection: null,
};

export function workbenchReducer(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  switch (action.type) {
    case "setDiffMode":
      return { ...state, diffMode: action.mode };
    case "setChangedNetsOnly":
      return { ...state, changedNetsOnly: action.value };
    case "selectAscii":
      return { ...state, asciiSelection: action.selection };
    case "setFile":
      return { ...state, [action.slot]: action.file, asciiSelection: null };
    case "clear":
      return { ...state, [action.slot]: null, asciiSelection: null };
    case "dropFiles": {
      const f = action.files;
      if (f.length === 0) return state;
      if (f.length >= 2) return { ...state, old: f[0] as SlotFile, new: f[1] as SlotFile, asciiSelection: null };
      // Single file: fill the new slot if free, else the old slot, else replace new.
      const file = f[0] as SlotFile;
      if (state.new === null) return { ...state, new: file, asciiSelection: null };
      if (state.old === null) return { ...state, old: file };
      return { ...state, new: file, asciiSelection: null };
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
  /** Effective ASCII selection (explicit or default); null = none. */
  asciiSelection: AsciiSelection | null;
  /** Rendered ASCII tree for the effective selection, or null. */
  asciiView: string | null;
  /** NOT_FOUND (or other) error of the ASCII view, shown inline. */
  asciiError: EngineError | null;
  /** Designators and net names of the new version, for the selection datalist. */
  asciiOptions: string[];
  /** Set when old and new belong to different projects; no diff is computed then. */
  projectMismatch: { oldName: string; newName: string } | null;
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
    asciiView: view.asciiView,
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
    asciiView: view.asciiView,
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
  let projectMismatch: WorkbenchView["projectMismatch"] = null;
  if (o?.model && n?.model) {
    const oi = identifyProject(o.model);
    const ni = identifyProject(n.model);
    if (!matchProjects(oi, ni).same) projectMismatch = { oldName: oi.primaryName, newName: ni.primaryName };
  }
  if (o?.model && n?.model && !projectMismatch) {
    const dd = diffModels(o.model, n.model, "designator");
    const dt = diffModels(o.model, n.model, "topology");
    const d = state.diffMode === "designator" ? dd : dt;
    if (d.ok) diff = d.value;
    else diffError = d.error;
    if (dd.ok && dt.ok) diffCounts = { designator: diffSize(dd.value), topology: diffSize(dt.value) };
  }
  const changedNetsOnly = state.changedNetsOnly && diff !== null;
  const changed = changedNetsOnly && diff ? new Set(diff.touchedNets) : undefined;
  const findings = n?.model ? audit(n.model, DEFAULT_RULES, changed) : [];
  return {
    old: o,
    new: n,
    spice: n?.model ? generateSpice(n.model) : null,
    diff,
    diffError,
    diffCounts,
    findings,
    diffMode: state.diffMode,
    changedNetsOnly,
    ...computeAscii(n?.model ?? null, state.asciiSelection, diff, findings),
    projectMismatch,
  };
}


/** Default ASCII selection: first signal (non-rail) touched net of the diff, else the first error finding's net, else none. */
export function defaultAsciiSelection(
  diff: DiffReport | null,
  findings: readonly AuditFinding[],
): AsciiSelection | null {
  // Skip rails and auto-generated nets: a signal net is the more useful starting point.
  const nets = diff?.touchedNets ?? [];
  const touched =
    nets.find((n) => !isGroundNet(n) && !isPowerNet(n) && !isAutoNet(n)) ?? nets[0];
  if (touched) return { kind: "net", id: touched };
  const err = findings.find((f) => f.severity === "error" && f.nets.length > 0);
  return err ? { kind: "net", id: err.nets[0] as string } : null;
}

export type AsciiPart = Pick<
  WorkbenchView,
  "asciiSelection" | "asciiView" | "asciiError" | "asciiOptions"
>;

/** Pure: resolves the effective selection and renders it against the new model. Never throws. */
export function computeAscii(
  model: NetlistModel | null,
  explicit: AsciiSelection | null,
  diff: DiffReport | null,
  findings: readonly AuditFinding[],
): AsciiPart {
  if (!model) return { asciiSelection: null, asciiView: null, asciiError: null, asciiOptions: [] };
  const options = [...model.components.map((c) => c.designator), ...model.nets.map((n) => n.name)];
  const sel = explicit ?? defaultAsciiSelection(diff, findings);
  const id = typeof sel === "string" ? sel : sel?.id;
  if (!sel || !id || id.trim() === "") {
    return { asciiSelection: sel, asciiView: null, asciiError: null, asciiOptions: options };
  }
  const r = buildAsciiView(model, sel);
  return {
    asciiSelection: sel,
    asciiView: r.ok ? r.value : null,
    asciiError: r.ok ? null : r.error,
    asciiOptions: options,
  };
}
