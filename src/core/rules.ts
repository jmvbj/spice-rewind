// Rule table and net-classification predicates. Pure: no Node/DOM imports.

export interface RuleTable {
  /** Glob-ish patterns; `*` matches any run of characters. Case-insensitive. */
  powerNetPatterns: string[];
  pullupMinOhms: number;
  pullupMaxOhms: number;
  minDecoupling: number;
}

export const DEFAULT_RULES: RuleTable = {
  powerNetPatterns: ['+3.3V', '+5V', 'VBUS', 'BAT', 'VCC', 'VDD', 'LDO*', 'DVDD'],
  pullupMinOhms: 1_000,
  pullupMaxOhms: 10_000,
  minDecoupling: 1,
};

/** Human-readable, deterministic summary of a Rule_Table for the AI review pack. */
export function formatRulesText(rules: RuleTable = DEFAULT_RULES): string {
  const r = rules ?? DEFAULT_RULES;
  return [
    `Power nets: ${r.powerNetPatterns.length > 0 ? r.powerNetPatterns.join(', ') : '(none)'} (* is a wildcard)`,
    'Ground nets: GND, AGND, PGND, DGND, 0',
    `I2C pull-up range: ${r.pullupMinOhms}..${r.pullupMaxOhms} ohm; every I2C net (SDA/SCL) needs a resistor to a power net`,
    `Minimum decoupling capacitors per power net: ${r.minDecoupling}`,
    'Checks: floating pins, single-ended passives, missing I2C pull-up, decoupling count, power-ground short, resistor dividers, BOM footprint mismatch, unparseable values',
  ].join('\n');
}

const GROUND_NAMES: ReadonlySet<string> = new Set(['GND', 'AGND', 'PGND', 'DGND', '0']);

export function isGroundNet(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return false;
  return GROUND_NAMES.has(name.trim().toUpperCase());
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
  const n = name.trim();
  if (n === '') return false;
  return patterns.some((p) => patternToRegex(p).test(n));
}

/** Auto-generated net names: `$1N<digits>` or `Net-(...`. */
export function isAutoNet(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return false;
  const n = name.trim();
  return /^\$1N\d+$/.test(n) || n.startsWith('Net-(');
}
