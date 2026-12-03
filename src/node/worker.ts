// Worker-thread entry: runs the pure core off the main thread (Requirement 16.2).
// `handleJob` is exported separately so it can be tested without spawning a thread.
import { parentPort } from 'node:worker_threads';
import { audit, buildAiPack, buildAsciiView, diffModels, diffSize, generateSpice, parseNetlist } from '../core/index';
import type { AsciiSelection, AuditFinding, DiffMode, DiffReport, EngineError, NetlistModel, Warning } from '../core/index';
import { DEFAULT_RULES, formatRulesText } from '../core/rules';

export interface ProcessJob {
  id: number;
  kind: 'process';
  /** Previous revision text; omitted/null when no earlier snapshot exists. */
  oldText?: string | null;
  oldSourceName?: string;
  /** Already-parsed previous model (e.g. from a snapshot); takes precedence over `oldText`. */
  oldModel?: NetlistModel | null;
  /** New revision text; ignored when `newModel` is given. */
  newText?: string;
  /** Already-parsed new model (e.g. from a snapshot); takes precedence over `newText`. */
  newModel?: NetlistModel;
  sourceName: string;
  diffMode?: DiffMode;
  changedNetsOnly?: boolean;
  /** Optional ASCII view selection fed to the AI pack. */
  asciiSelection?: AsciiSelection | null;
  /** Also build the AI review pack. */
  buildAiPack?: boolean;
}

export type WorkerJob = ProcessJob;

export interface ProcessResultValue {
  spice: string;
  warnings: Warning[];
  diff: DiffReport | null;
  /** Change counts of both diff modes for the same pair (null without a comparable pair). */
  diffCounts: { designator: number; topology: number } | null;
  /** Non-fatal problem with the old text or diff; the new revision is still usable. */
  oldError: EngineError | null;
  findings: AuditFinding[];
  aiPack: string | null;
}

export type WorkerReply =
  | { id: number; ok: true; kind: 'process'; value: ProcessResultValue }
  | { id: number; ok: false; error: { code: string; message: string } };

function errorReply(id: number, code: string, message: string): WorkerReply {
  return { id, ok: false, error: { code, message } };
}

/** Pure job handler. Never throws; failures become error replies. */
export function handleJob(job: WorkerJob): WorkerReply {
  const id = typeof job?.id === 'number' ? job.id : -1;
  try {
    if (!job || job.kind !== 'process') {
      return errorReply(id, 'BAD_JOB', `Unknown job kind: ${String((job as { kind?: unknown })?.kind)}`);
    }
    let model: NetlistModel;
    const warnings: Warning[] = [];
    if (job.newModel) {
      model = job.newModel;
    } else {
      const parsed = parseNetlist(job.newText, job.sourceName);
      if (!parsed.ok) return errorReply(id, parsed.error.code, parsed.error.message);
      model = parsed.value;
      warnings.push(...parsed.warnings);
    }
    const spice = generateSpice(model);

    let diff: DiffReport | null = null;
    let diffCounts: { designator: number; topology: number } | null = null;
    let oldError: EngineError | null = null;
    let oldModel: NetlistModel | null = job.oldModel ?? null;
    if (!oldModel && typeof job.oldText === 'string' && job.oldText.length > 0) {
      const old = parseNetlist(job.oldText, job.oldSourceName ?? job.sourceName);
      if (old.ok) oldModel = old.value;
      else oldError = old.error;
    }
    if (oldModel) {
      const dd = diffModels(oldModel, model, 'designator');
      const dt = diffModels(oldModel, model, 'topology');
      if (dd.ok && dt.ok) diffCounts = { designator: diffSize(dd.value), topology: diffSize(dt.value) };
      const d = (job.diffMode ?? 'designator') === 'designator' ? dd : dt;
      if (d.ok) {
        diff = d.value;
        warnings.push(...d.warnings);
      } else {
        oldError = d.error;
      }
    }

    const changed = job.changedNetsOnly && diff ? new Set(diff.touchedNets) : undefined;
    const findings = audit(model, DEFAULT_RULES, changed);
    const ascii = job.asciiSelection ? buildAsciiView(model, job.asciiSelection) : null;
    const asciiView = ascii && ascii.ok ? ascii.value : null;
    const aiPack = job.buildAiPack
      ? buildAiPack({ rulesText: formatRulesText(DEFAULT_RULES), diff, findings, spice, asciiView })
      : null;
    return { id, ok: true, kind: 'process', value: { spice, warnings, diff, diffCounts, oldError, findings, aiPack } };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[worker] job failed:', e);
    return errorReply(id, 'INTERNAL', message);
  }
}

// Thread wiring: only active when loaded as a worker.
if (parentPort) {
  const port = parentPort;
  port.on('message', (job: WorkerJob) => {
    try {
      port.postMessage(handleJob(job));
    } catch (e) {
      console.error('[worker] postMessage failed:', e);
    }
  });
}
