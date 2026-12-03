// Audit engine. Pure: no Node/DOM imports.
// The audit reads ONLY what the canonical SPICE text contains (designators, values, footprints, net names and
// connectivity). `audit` therefore always works on the SPICE view of a model, so a netlist file and its SPICE text
// give identical findings; pin names, original pin numbers and other netlist-only details never reach a rule.
//
// Task 6.1: connectivity and value rules. Task 6.2 appends power/bus rules to
// RULES; task 6.3 replaces `finalize` with changed-nets filtering and sorting.

import { generateSpice, spiceNodeName } from './generateSpice';
import { naturalCompare } from './naturalSort';
import { parseSpice } from './parseSpice';
import type { Component, NetlistModel } from './types';
import { isGroundNet, isPowerNet } from './rules';
import type { RuleTable } from './rules';

export type Severity = 'error' | 'warn' | 'info';

export interface AuditFinding {
  ruleId: string;
  severity: Severity;
  /** English text, used by the CLI, MCP, reports and the AI pack. */
  message: string;
  designators: string[];
  nets: string[];
  /** Stable message id so a UI can render the finding in another language from `args`. */
  key?: string;
  args?: Record<string, string | number>;
}

// ---------------------------------------------------------------------------
// Value parsing
// ---------------------------------------------------------------------------

const MULTIPLIERS: Readonly<Record<string, number>> = {
  k: 1e3,
  K: 1e3,
  M: 1e6,
  m: 1e-3,
  R: 1,
  r: 1,
  u: 1e-6,
  U: 1e-6,
  'µ': 1e-6,
  'μ': 1e-6,
  n: 1e-9,
  N: 1e-9,
  p: 1e-12,
  P: 1e-12,
};

// "4k7" / "2R2" / "1M5": suffix letter acts as decimal point.
const INFIX_RE = /^(\d+)([kKMRr])(\d+)$/;
// "4.7k", "10R", "0.1UF", "100 ohm", "1Ω"
const VALUE_RE = /^(\d+(?:\.\d+)?|\.\d+)\s*([kKMmRrUuNnPpµμ])?\s*(?:ohms?|OHMS?|Ω|[FfHh])?$/;

/**
 * Parse a number with optional k/M/R/u/n/p suffix (and optional unit).
 * Returns the value in base units, or null when it does not parse.
 */
export function parseValue(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (s === '') return null;
  const infix = INFIX_RE.exec(s);
  if (infix) {
    const mult = MULTIPLIERS[infix[2] as string];
    const n = Number(`${infix[1]}.${infix[3]}`);
    return mult === undefined || !Number.isFinite(n) ? null : n * mult;
  }
  const m = VALUE_RE.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const mult = m[2] === undefined ? 1 : MULTIPLIERS[m[2]];
  return mult === undefined ? null : n * mult;
}

/** Resistor value in ohms, or null when unparseable. */
export function parseResistance(raw: string | null | undefined): number | null {
  return parseValue(raw);
}

// ---------------------------------------------------------------------------
// Context shared by all rules
// ---------------------------------------------------------------------------

export interface AuditContext {
  model: NetlistModel;
  rules: RuleTable;
  /** Components sorted by Natural_Sort of designator. */
  components: Component[];
  /** Nets sorted by Natural_Sort of name, each with de-duplicated pin keys. */
  nets: { name: string; pins: { designator: string; pinId: string; partPinName?: string }[] }[];
  /** designator -> distinct pin ids that appear on any net. */
  pinIdsByComponent: Map<string, Set<string>>;
  /** Resistor designator -> ohms, or null when the value is unparseable. */
  resistorOhms: Map<string, number | null>;
}

export type AuditRule = (ctx: AuditContext) => AuditFinding[];

export function isResistor(c: Component): boolean {
  return /^R\d/i.test(c.designator);
}

export function isTwoPinPassive(c: Component): boolean {
  return /^[RCL]\d/i.test(c.designator);
}

function buildContext(model: NetlistModel, rules: RuleTable): AuditContext {
  const components = [...(model.components ?? [])].sort((a, b) =>
    naturalCompare(a.designator, b.designator),
  );
  const nets = [...(model.nets ?? [])]
    .sort((a, b) => naturalCompare(a.name, b.name))
    .map((n) => {
      const seen = new Set<string>();
      const pins: { designator: string; pinId: string; partPinName?: string }[] = [];
      for (const p of n.pins ?? []) {
        const key = `${p.designator}\u0000${p.pinId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pins.push(
          p.partPinName === undefined
            ? { designator: p.designator, pinId: p.pinId }
            : { designator: p.designator, pinId: p.pinId, partPinName: p.partPinName },
        );
      }
      return { name: n.name, pins };
    });
  // SPICE marks an unconnected pin as the node NC_<designator>_<pin>. The reader recognizes that only when the
  // pin number equals the pin's position in the line, so other NC nodes arrive as one-pin nets named NC_...;
  // gather all of them in the unconnected net (named '').
  const unconnectedPins: { designator: string; pinId: string }[] = [];
  for (let i = nets.length - 1; i >= 0; i--) {
    const n = nets[i];
    if (n && (n.name === '' || (n.pins.length === 1 && n.name.startsWith('NC_')))) {
      unconnectedPins.push(...n.pins);
      nets.splice(i, 1);
    }
  }
  if (unconnectedPins.length > 0) {
    nets.push({ name: '', pins: unconnectedPins });
    nets.sort((a, b) => naturalCompare(a.name, b.name));
  }
  const pinIdsByComponent = new Map<string, Set<string>>();
  for (const n of nets) {
    for (const p of n.pins) {
      let set = pinIdsByComponent.get(p.designator);
      if (!set) {
        set = new Set<string>();
        pinIdsByComponent.set(p.designator, set);
      }
      set.add(p.pinId);
    }
  }
  const resistorOhms = new Map<string, number | null>();
  for (const c of components) {
    // SPICE fields are single tokens: "4.7 k" is printed as "4.7_k".
    if (isResistor(c)) resistorOhms.set(c.designator, parseResistance(c.value?.replace(/_/g, ' ')));
  }
  return { model, rules, components, nets, pinIdsByComponent, resistorOhms };
}

// ---------------------------------------------------------------------------
// Rules (6.1)
// ---------------------------------------------------------------------------

/**
 * 7.1: pin connected to nothing (an NC pin in the SPICE text), or alone on a named net, or a component with no
 * pins on any net.
 */
const floatingPins: AuditRule = (ctx) => {
  const out: AuditFinding[] = [];
  for (const n of ctx.nets) {
    if (n.name === '') {
      // Unconnected pins; one finding per component, without original pin numbers.
      const counts = new Map<string, number>();
      for (const p of n.pins) counts.set(p.designator, (counts.get(p.designator) ?? 0) + 1);
      for (const [designator, count] of counts) {
        out.push({
          ruleId: 'floating-pin',
          severity: 'warn',
          message: `${designator} has ${count} unconnected pin(s)`,
          designators: [designator],
          nets: [],
          key: 'unconnectedPins',
          args: { designator, count },
        });
      }
      continue;
    }
    if (n.pins.length !== 1) continue;
    const p = n.pins[0];
    if (!p) continue;
    out.push({
      ruleId: 'floating-pin',
      severity: 'warn',
      message: `${p.designator} has a pin on net ${n.name} that connects to nothing else`,
      designators: [p.designator],
      nets: [n.name],
      key: 'floatingNet',
      args: { designator: p.designator, net: n.name },
    });
  }
  for (const c of ctx.components) {
    if (ctx.pinIdsByComponent.has(c.designator)) continue;
    out.push({
      ruleId: 'floating-pin',
      severity: 'warn',
      message: `${c.designator} has no pins connected to any net`,
      designators: [c.designator],
      nets: [],
      key: 'floatingComponent',
      args: { designator: c.designator },
    });
  }
  return out;
};

/** 7.2: two-pin R/C/L with a pin connected to nothing or alone on a named net. */
const singleEndedPassives: AuditRule = (ctx) => {
  const out: AuditFinding[] = [];
  const lonelyByComp = new Map<string, string[]>();
  const unconnected = new Set<string>();
  for (const n of ctx.nets) {
    if (n.name === '') {
      for (const p of n.pins) unconnected.add(p.designator);
      continue;
    }
    if (n.pins.length !== 1) continue;
    const p = n.pins[0];
    if (!p) continue;
    const list = lonelyByComp.get(p.designator) ?? [];
    list.push(n.name);
    lonelyByComp.set(p.designator, list);
  }
  for (const c of ctx.components) {
    if (!isTwoPinPassive(c)) continue;
    const lonely = lonelyByComp.get(c.designator) ?? [];
    if (lonely.length === 0 && !unconnected.has(c.designator)) continue;
    out.push({
      ruleId: 'single-ended-passive',
      severity: 'warn',
      message: `${c.designator} is single-ended: one pin connects to nothing else`,
      designators: [c.designator],
      nets: lonely,
      key: 'singleEnded',
      args: { designator: c.designator },
    });
  }
  return out;
};
/** 7.9: resistor value is not a number with optional suffix. */
const unparseableValues: AuditRule = (ctx) => {
  const out: AuditFinding[] = [];
  for (const c of ctx.components) {
    if (!isResistor(c)) continue;
    if (ctx.resistorOhms.get(c.designator) !== null) continue;
    const shown = c.value === undefined || c.value === '' ? '(none)' : `"${c.value}"`;
    out.push({
      ruleId: 'unparseable-value',
      severity: 'info',
      message: `${c.designator} resistor value ${shown} cannot be parsed; value-dependent rules skipped`,
      designators: [c.designator],
      nets: [],
      key: 'unparseableValue',
      args: { designator: c.designator, value: shown },
    });
  }
  return out;
};

/** 7.8: same value (within the same designator class) on different footprints. */
const bomMismatch: AuditRule = (ctx) => {
  const groups = new Map<string, Component[]>();
  for (const c of ctx.components) {
    const v = c.value?.trim();
    if (!v) continue;
    const cls = /^[A-Za-z]+/.exec(c.designator)?.[0]?.toUpperCase() ?? '';
    const key = `${cls}\u0000${v.toLowerCase()}`;
    const list = groups.get(key) ?? [];
    list.push(c);
    groups.set(key, list);
  }
  const out: AuditFinding[] = [];
  for (const list of groups.values()) {
    const footprints = new Set(list.map((c) => c.footprint));
    if (footprints.size < 2) continue;
    const shownValue = list[0]?.value?.trim() ?? '';
    const detail = list.map((c) => `${c.designator}=${c.footprint}`).join(', ');
    out.push({
      ruleId: 'bom-mismatch',
      severity: 'info',
      message: `Value ${shownValue} uses different footprints: ${detail}`,
      designators: list.map((c) => c.designator),
      nets: [],
      key: 'bomMismatch',
      args: { value: shownValue, detail },
    });
  }
  return out;
};

// ---------------------------------------------------------------------------
// Rules (6.2): power and bus
// ---------------------------------------------------------------------------

function isCapacitor(c: Component): boolean {
  return /^C\d/i.test(c.designator);
}

/** designator -> pinId -> first net containing that pin (nets are sorted). */
function pinNetMap(ctx: AuditContext): Map<string, Map<string, string>> {
  const map = new Map<string, Map<string, string>>();
  for (const n of ctx.nets) {
    for (const p of n.pins) {
      let m = map.get(p.designator);
      if (!m) {
        m = new Map<string, string>();
        map.set(p.designator, m);
      }
      if (!m.has(p.pinId)) m.set(p.pinId, n.name);
    }
  }
  return map;
}

/** For a two-pin component, the net on its pin other than `pinId`; null if not exactly two pins. */
function otherNet(pinNets: Map<string, Map<string, string>>, designator: string, pinId: string): string | null {
  const m = pinNets.get(designator);
  if (!m || m.size !== 2) return null;
  for (const [id, net] of m) if (id !== pinId) return net;
  return null;
}

/** Capacitors with one pin on `power` and the other on a Ground_Net, sorted. */
function decouplingCaps(ctx: AuditContext, pinNets: Map<string, Map<string, string>>, power: string): string[] {
  const caps = new Set<string>();
  const net = ctx.nets.find((n) => n.name === power);
  if (!net) return [];
  for (const p of net.pins) {
    const c = ctx.components.find((x) => x.designator === p.designator);
    if (!c || !isCapacitor(c)) continue;
    const other = otherNet(pinNets, p.designator, p.pinId);
    if (other !== null && isGroundNet(other)) caps.add(p.designator);
  }
  return [...caps].sort(naturalCompare);
}

/** 7.4: info count of decoupling capacitors per Power_Net. */
const decouplingCount: AuditRule = (ctx) => {
  const out: AuditFinding[] = [];
  const pinNets = pinNetMap(ctx);
  for (const n of ctx.nets) {
    if (!isPowerNet(n.name, ctx.rules.powerNetPatterns) || isGroundNet(n.name)) continue;
    const caps = decouplingCaps(ctx, pinNets, n.name);
    out.push({
      ruleId: 'decoupling-count',
      severity: 'info',
      message: `Power net ${n.name} has ${caps.length} decoupling capacitor(s)${caps.length ? `: ${caps.join(', ')}` : ''}`,
      designators: caps,
      nets: [n.name],
      key: caps.length ? 'decouplingCountList' : 'decouplingCount',
      args: { net: n.name, count: caps.length, caps: caps.join(', ') },
    });
  }
  return out;
};

/** 7.5: warn when the count is below the Rule_Table minimum. */
const decouplingMinimum: AuditRule = (ctx) => {
  const out: AuditFinding[] = [];
  const pinNets = pinNetMap(ctx);
  for (const n of ctx.nets) {
    if (!isPowerNet(n.name, ctx.rules.powerNetPatterns) || isGroundNet(n.name)) continue;
    const caps = decouplingCaps(ctx, pinNets, n.name);
    if (caps.length >= ctx.rules.minDecoupling) continue;
    out.push({
      ruleId: 'decoupling-minimum',
      severity: 'warn',
      message: `Power net ${n.name} has ${caps.length} decoupling capacitor(s), below the minimum ${ctx.rules.minDecoupling}`,
      designators: caps,
      nets: [n.name],
      key: 'decouplingMin',
      args: { net: n.name, count: caps.length, min: ctx.rules.minDecoupling },
    });
  }
  return out;
};

/** 7.6: Power_Net tied to Ground_Net directly or through a 0 ohm resistor. */
const powerGroundShort: AuditRule = (ctx) => {
  const out: AuditFinding[] = [];
  // Direct: one net classified as both power and ground by the Rule_Table.
  for (const n of ctx.nets) {
    if (isPowerNet(n.name, ctx.rules.powerNetPatterns) && isGroundNet(n.name)) {
      out.push({
        ruleId: 'power-ground-short',
        severity: 'error',
        message: `Net ${n.name} is both a power net and a ground net: direct power-ground short`,
        designators: [],
        nets: [n.name],
        key: 'shortDirect',
        args: { net: n.name },
      });
    }
  }
  // Through a 0 ohm resistor.
  const pinNets = pinNetMap(ctx);
  for (const c of ctx.components) {
    if (!isResistor(c) || ctx.resistorOhms.get(c.designator) !== 0) continue;
    const m = pinNets.get(c.designator);
    if (!m || m.size !== 2) continue;
    const [a, b] = [...m.values()] as [string, string];
    const pa = isPowerNet(a, ctx.rules.powerNetPatterns);
    const pb = isPowerNet(b, ctx.rules.powerNetPatterns);
    if ((pa && isGroundNet(b)) || (pb && isGroundNet(a))) {
      const [pw, gd] = pa && isGroundNet(b) ? [a, b] : [b, a];
      out.push({
        ruleId: 'power-ground-short',
        severity: 'error',
        message: `${c.designator} (0 ohm) connects power net ${pw} to ground net ${gd}`,
        designators: [c.designator],
        nets: [pw, gd].sort(naturalCompare),
        key: 'shortZeroOhm',
        args: { designator: c.designator, power: pw, ground: gd },
      });
    }
  }
  return out;
};

/** Nominal voltage from a net name such as +3.3V, +5V, 3V3, 5V0; null when none. */
export function nominalVoltage(name: string): number | null {
  const infix = /(\d+)V(\d+)/i.exec(name);
  if (infix) {
    const v = Number(`${infix[1]}.${infix[2]}`);
    return Number.isFinite(v) ? v : null;
  }
  const plain = /(\d+(?:\.\d+)?)V/i.exec(name);
  if (plain) {
    const v = Number(plain[1]);
    return Number.isFinite(v) ? v : null;
  }
  return null;
}

function formatVolts(v: number): string {
  return String(Math.round(v * 1000) / 1000);
}

/** 7.7: two series resistors between Power_Net and Ground_Net. */
const resistorDivider: AuditRule = (ctx) => {
  const out: AuditFinding[] = [];
  const pinNets = pinNetMap(ctx);
  for (const n of ctx.nets) {
    if (isPowerNet(n.name, ctx.rules.powerNetPatterns) || isGroundNet(n.name)) continue;
    const resPins = n.pins.filter((p) => /^R\d/i.test(p.designator));
    if (resPins.length !== 2) continue;
    const [p1, p2] = resPins as [(typeof resPins)[number], (typeof resPins)[number]];
    if (p1.designator === p2.designator) continue;
    const o1 = otherNet(pinNets, p1.designator, p1.pinId);
    const o2 = otherNet(pinNets, p2.designator, p2.pinId);
    if (o1 === null || o2 === null) continue;
    let top: { d: string; net: string } | null = null;
    let bottom: { d: string; net: string } | null = null;
    if (isPowerNet(o1, ctx.rules.powerNetPatterns) && isGroundNet(o2)) {
      top = { d: p1.designator, net: o1 };
      bottom = { d: p2.designator, net: o2 };
    } else if (isPowerNet(o2, ctx.rules.powerNetPatterns) && isGroundNet(o1)) {
      top = { d: p2.designator, net: o2 };
      bottom = { d: p1.designator, net: o1 };
    }
    if (!top || !bottom) continue;
    const rTop = ctx.resistorOhms.get(top.d);
    const rBot = ctx.resistorOhms.get(bottom.d);
    if (typeof rTop !== 'number' || typeof rBot !== 'number' || rTop + rBot <= 0) continue;
    const vnom = nominalVoltage(top.net);
    if (vnom === null) continue;
    const vout = (vnom * rBot) / (rTop + rBot);
    out.push({
      ruleId: 'resistor-divider',
      severity: 'info',
      message: `Divider ${top.d}/${bottom.d} from ${top.net} (${formatVolts(vnom)}V nominal) to ${bottom.net}: Vout on ${n.name} = ${formatVolts(vout)}V`,
      designators: [top.d, bottom.d].sort(naturalCompare),
      nets: [n.name, top.net, bottom.net].sort(naturalCompare),
      key: 'divider',
      args: { top: top.d, bottom: bottom.d, topNet: top.net, bottomNet: bottom.net, net: n.name, volts: formatVolts(vnom), vout: formatVolts(vout) },
    });
  }
  return out;
};

const RULES: AuditRule[] = [
  floatingPins,
  singleEndedPassives,
  unparseableValues,
  bomMismatch,
  decouplingCount,
  decouplingMinimum,
  powerGroundShort,
  resistorDivider,
];

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warn: 1, info: 2 };

function cmpList(a: readonly string[], b: readonly string[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const c = naturalCompare(a[i] as string, b[i] as string);
    if (c !== 0) return c;
  }
  return a.length - b.length;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Severity (error, warn, info), rule id, then designators, nets, message. */
export function compareFindings(a: AuditFinding, b: AuditFinding): number {
  return (
    (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3) ||
    cmpStr(a.ruleId, b.ruleId) ||
    cmpList(a.designators, b.designators) ||
    cmpList(a.nets, b.nets) ||
    cmpStr(a.message, b.message)
  );
}

/** Keep findings touching `changedNets` (when supplied), then sort deterministically. */
function finalize(findings: AuditFinding[], changedNets?: Set<string>): AuditFinding[] {
  const kept = changedNets ? findings.filter((f) => f.nets.some((n) => changedNets.has(n))) : [...findings];
  return kept.sort(compareFindings);
}

/** One line per finding: `[severity] ruleId: message (components: ...; nets: ...)`. */
export function formatAuditFindings(findings: readonly AuditFinding[] | null | undefined): string {
  if (!Array.isArray(findings) || findings.length === 0) return 'No audit findings.';
  const list = (a: readonly string[]) => (a.length > 0 ? a.join(', ') : '-');
  return findings
    .map((f) => `[${f.severity}] ${f.ruleId}: ${f.message} (components: ${list(f.designators)}; nets: ${list(f.nets)})`)
    .join('\n');
}

/** The model as the canonical SPICE text describes it (null when it cannot be produced). */
function spiceView(model: NetlistModel): NetlistModel | null {
  const parsed = parseSpice(generateSpice(model));
  return parsed.ok ? parsed.value : null;
}

/**
 * `changedNets` holds net names of the original netlist; findings use SPICE net names (ground is GND, auto-named
 * nets are AUTO_<hash>). Adds the SPICE name of every changed net so the filter still matches.
 */
function withSpiceNames(model: NetlistModel, changedNets: Set<string>): Set<string> {
  const out = new Set(changedNets);
  const merged = new Map<string, Map<string, { designator: string; pinId: string }>>();
  for (const net of model.nets ?? []) {
    const name = (net?.name ?? '').trim();
    const pins = merged.get(name) ?? new Map<string, { designator: string; pinId: string }>();
    for (const p of net?.pins ?? []) pins.set(`${p.designator}\u0000${p.pinId}`, { designator: p.designator, pinId: p.pinId });
    merged.set(name, pins);
  }
  for (const [name, pins] of merged) {
    if (!changedNets.has(name)) continue;
    const node = spiceNodeName(name, [...pins.values()]);
    if (node !== '') out.add(node === '0' ? 'GND' : node);
  }
  return out;
}

export function audit(
  model: NetlistModel,
  rules: RuleTable,
  changedNets?: Set<string>,
): AuditFinding[] {
  if (!model) return [];
  const view = spiceView(model);
  if (!view) return [];
  const ctx = buildContext(view, rules);
  const findings: AuditFinding[] = [];
  for (const rule of RULES) findings.push(...rule(ctx));
  return finalize(findings, changedNets ? withSpiceNames(model, changedNets) : undefined);
}
