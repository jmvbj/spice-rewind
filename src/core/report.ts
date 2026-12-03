// Review_Report builder (Markdown). Pure: no Node/DOM imports, never throws, deterministic
// (the timestamp is a parameter, never read from a clock).

import type { AuditFinding, Severity } from './audit';
import type { DiffMode, DiffReport } from './diff';
import { formatDiffReport } from './diff';
import { NO_ASCII_VIEW_TEXT, NO_EARLIER_VERSION_TEXT, NO_FINDINGS_TEXT } from './aiPack';

export interface ReviewReportInput {
  /** Caller-supplied timestamp text (e.g. ISO 8601). Printed verbatim. */
  timestamp?: string | null;
  /** Label of the earlier snapshot (e.g. `#3 board.net`); null when none exists. */
  oldLabel?: string | null;
  newLabel?: string | null;
  diffMode?: DiffMode | null;
  changedNetsOnly?: boolean | null;
  diff?: DiffReport | null;
  findings?: readonly AuditFinding[] | null;
  spice?: string | null;
  asciiView?: string | null;
}

const SEVERITIES: readonly Severity[] = ['error', 'warn', 'info'];

/** A fence longer than any backtick run in the body, so the body cannot close it early. */
function fence(body: string): string {
  let longest = 0;
  for (const m of body.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const f = '`'.repeat(Math.max(3, longest + 1));
  return `${f}text\n${body}\n${f}`;
}

function list(a: readonly string[] | null | undefined): string {
  return Array.isArray(a) && a.length > 0 ? a.join(', ') : '-';
}

function diffText(diff: DiffReport): string {
  try {
    return formatDiffReport(diff);
  } catch (e) {
    return `(diff unavailable: ${e instanceof Error ? e.message : String(e)})`;
  }
}

function findingsSection(findings: readonly AuditFinding[] | null | undefined): string {
  const all = Array.isArray(findings) ? findings.filter((f) => f != null) : [];
  if (all.length === 0) return NO_FINDINGS_TEXT;
  const parts: string[] = [];
  for (const sev of SEVERITIES) {
    const group = all.filter((f) => f.severity === sev);
    if (group.length === 0) continue;
    const lines = group.map(
      (f) => `- \`${String(f.ruleId)}\`: ${String(f.message)} (components: ${list(f.designators)}; nets: ${list(f.nets)})`,
    );
    parts.push(`### ${sev.toUpperCase()} (${group.length})\n\n${lines.join('\n')}`);
  }
  return parts.join('\n\n');
}

/** Builds the Markdown Review_Report. Order of findings within a severity follows the input order. */
export function buildReviewReport(input: ReviewReportInput | null | undefined): string {
  const i: ReviewReportInput = input ?? {};
  const spice = typeof i.spice === 'string' ? i.spice.trimEnd() : '';
  const ascii = typeof i.asciiView === 'string' && i.asciiView.trim() !== '' ? i.asciiView.trimEnd() : NO_ASCII_VIEW_TEXT;
  const compared = i.oldLabel ? `${i.oldLabel} → ${i.newLabel ?? '(none)'}` : `${i.newLabel ?? '(none)'} (no earlier version)`;
  const meta = [
    `- Generated: ${i.timestamp && i.timestamp !== '' ? i.timestamp : '(unknown)'}`,
    `- Versions compared: ${compared}`,
    `- Diff mode: ${i.diffMode ?? 'designator'}`,
    ...(i.changedNetsOnly ? ['- Audit scope: changed nets only'] : []),
  ].join('\n');

  return (
    [
      '# SPICE Rewind Review Report',
      meta,
      `## Diff Report\n\n${i.diff ? fence(diffText(i.diff)) : NO_EARLIER_VERSION_TEXT}`,
      `## Audit Findings\n\n${findingsSection(i.findings)}`,
      `## Canonical SPICE\n\n${fence(spice === '' ? '(empty)' : spice)}`,
      `## ASCII View\n\n${fence(ascii)}`,
    ].join('\n\n') + '\n'
  );
}
