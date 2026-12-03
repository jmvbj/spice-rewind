// AI review pack builder. Pure: no Node/DOM imports. Never throws.

import type { DiffReport } from './diff';
import { formatDiffReport } from './diff';
import type { AuditFinding } from './audit';

/** Alias kept for existing importers; the shape is `AuditFinding`. */
export type AiPackFinding = AuditFinding;

export interface AiPackInput {
  /** Hardware review rules text (e.g. a Rule_Table summary). */
  rulesText?: string | null;
  /** Omitted when fewer than two snapshots exist (Requirement 8.5). */
  diff?: DiffReport | null;
  findings?: readonly AiPackFinding[] | null;
  spice?: string | null;
  /** Optional ASCII view; empty placeholder when absent. */
  asciiView?: string | null;
}

export const NO_EARLIER_VERSION_TEXT = 'No earlier version exists; no diff available.';
export const NO_FINDINGS_TEXT = 'No audit findings.';
export const NO_ASCII_VIEW_TEXT = '(no ASCII view selected)';

export const REVIEW_INSTRUCTIONS =
  'You are reviewing a hardware netlist. Using the rules, diff, audit findings and canonical SPICE below, ' +
  'identify connectivity mistakes, missing pull-ups or decoupling, and risky changes. ' +
  'Reply with a prioritized list of issues, each citing designators and nets.';

function section(title: string, body: string): string {
  return `=== ${title} ===\n${body}`;
}

function list(a: unknown): string {
  return Array.isArray(a) && a.length > 0 ? a.map((x) => String(x)).join(', ') : '-';
}

function formatFindings(findings: readonly AiPackFinding[] | null | undefined): string {
  if (!Array.isArray(findings) || findings.length === 0) return NO_FINDINGS_TEXT;
  return findings
    .filter((f) => f != null)
    .map((f) => {
      const sev = String(f.severity);
      return `[${sev}] ${String(f.ruleId)}: ${String(f.message)} (components: ${list(f.designators)}; nets: ${list(f.nets)})`;
    })
    .join('\n');
}

function safeDiff(diff: DiffReport): string {
  try {
    return formatDiffReport(diff);
  } catch (e) {
    return `(diff unavailable: ${e instanceof Error ? e.message : String(e)})`;
  }
}

/** Joins rules, diff, findings, SPICE and ASCII view in that order. Deterministic. */
export function buildAiPack(input: AiPackInput | null | undefined): string {
  const i: AiPackInput = input ?? {};
  const rules = typeof i.rulesText === 'string' ? i.rulesText.trimEnd() : '';
  const spice = typeof i.spice === 'string' ? i.spice.trimEnd() : '';
  const ascii = typeof i.asciiView === 'string' && i.asciiView.trim() !== '' ? i.asciiView.trimEnd() : NO_ASCII_VIEW_TEXT;
  const diffText = i.diff ? safeDiff(i.diff) : NO_EARLIER_VERSION_TEXT;

  return [
    section('REVIEW INSTRUCTIONS', REVIEW_INSTRUCTIONS),
    section('HARDWARE REVIEW RULES', rules === '' ? '(none)' : rules),
    section('DIFF REPORT', diffText),
    section('AUDIT FINDINGS', formatFindings(i.findings)),
    section('CANONICAL SPICE', spice === '' ? '(empty)' : spice),
    section('ASCII VIEW', ascii),
  ].join('\n\n') + '\n';
}
