// Rule table and net-classification predicates. Pure: no Node/DOM imports.

export interface RuleTable {
  /** Glob-ish patterns; `*` matches any run of characters. Case-insensitive. */
  powerNetPatterns: string[];
  minDecoupling: number;
}

export const DEFAULT_RULES: RuleTable = {
  powerNetPatterns: ['+3.3V', '+5V', 'VBUS', 'BAT', 'VCC', 'VDD', 'LDO*', 'DVDD'],
  minDecoupling: 1,
};

/** Human-readable, deterministic summary of a Rule_Table for the AI review pack. */
export function formatRulesText(rules: RuleTable = DEFAULT_RULES): string {
  const r = rules ?? DEFAULT_RULES;
  return [
    `Power nets: ${r.powerNetPatterns.length > 0 ? r.powerNetPatterns.join(', ') : '(none)'} (* is a wildcard)`,
    'Ground nets: GND, AGND, PGND, DGND, 0',
    `Minimum decoupling capacitors per power net: ${r.minDecoupling}`,
    'The audit reads only what the canonical SPICE text contains: designators, values, footprints and net connectivity.',
    'Checks: floating pins, single-ended passives, decoupling count, power-ground short, resistor dividers, BOM footprint mismatch, unparseable values',
  ].join('\n');
}

const GROUND_NAMES: ReadonlySet<string> = new Set(['GND', 'AGND', 'PGND', 'DGND', '0']);

/**
 * KiCad prefixes nets of a sheet with the sheet path ("/VBUS" on the root sheet, "/power/VBUS" on a sub-sheet).
 * Rules look at the part after the last "/" so that such nets are recognized as power or ground.
 * Other names (including Auto_Nets such as "Net-(U1-A/B)") are returned unchanged.
 */
export function netBaseName(name: string): string {
  const n = name.trim();
  return n.startsWith('/') ? n.slice(n.lastIndexOf('/') + 1) : n;
}

export function isGroundNet(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return false;
  return GROUND_NAMES.has(netBaseName(name).toUpperCase());
}

function escapeRegex(s: string): string {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function patternToRegex(pattern: string): RegExp {
  const body = pattern.split('*').map(escapeRegex).join('.*');
  return new RegExp(`^${body}$`, 'i');
}

export function isPowerNet(
  name: string | null | undefined,
  patterns: readonly string[] = DEFAULT_RULES.powerNetPatterns,
): boolean {
  if (typeof name !== 'string') return false;
  const n = netBaseName(name);
  if (n === '') return false;
  return patterns.some((p) => patternToRegex(p).test(n));
}

/** Auto-generated net names: `$1N<digits>`, `Net-(...` and KiCad's `unconnected-(...` for a pin that goes nowhere. */
export function isAutoNet(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return false;
  const n = name.trim();
  return /^\$1N\d+$/.test(n) || n.startsWith('Net-(') || n.startsWith('unconnected-(');
}
