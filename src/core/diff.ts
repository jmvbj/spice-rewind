// Connectivity-level diff of two NetlistModels. Pure: no Node/DOM imports.

import { naturalCompare, naturalSort } from './naturalSort';
import { isAutoNet } from './rules';
import type { Component, NetlistModel, Result } from './types';

export type DiffMode = 'designator' | 'topology';

export interface ComponentRef {
  designator: string;
  partType: string;
  footprint: string;
  value?: string;
}

export interface RewireEntry {
  designator: string;
  pinId: string;
  from: string;
  to: string;
  /** `<Designator> pin <PinId>: <from> -> <to>` */
  text: string;
}

export interface ValueChange {
  designator: string;
  field: 'value' | 'footprint';
  from: string;
  to: string;
}

export interface DiffReport {
  added: ComponentRef[];
  removed: ComponentRef[];
  rewired: RewireEntry[];
  changed: ValueChange[];
  /** Display names of nets touched by the report, Natural_Sort ordered. */
  touchedNets: string[];
}

/** Number of reported differences in a DiffReport. */
export function diffSize(r: DiffReport): number {
  return r.added.length + r.removed.length + r.rewired.length + r.changed.length;
}

const NONE = '(none)';
const SEP = '\u0001';

interface Side {
  model: NetlistModel;
  comps: Map<string, Component>;
  /** `${designator}\0${pinId}` -> net name */
  pinNet: Map<string, string>;
  /** net name -> pins as [designator, pinId] */
  netPins: Map<string, Array<[string, string]>>;
  /** designator -> net names (sorted, unique) */
  compNets: Map<string, string[]>;
}

function pinKey(designator: string, pinId: string): string {
  return `${designator}\u0000${pinId}`;
}

function buildSide(model: NetlistModel): Side {
  const comps = new Map<string, Component>();
  for (const c of model.components ?? []) {
    if (!comps.has(c.designator)) comps.set(c.designator, c);
  }
  const pinNet = new Map<string, string>();
  const netPins = new Map<string, Array<[string, string]>>();
  const compNetSets = new Map<string, Set<string>>();
  for (const n of model.nets ?? []) {
    const list = netPins.get(n.name) ?? [];
    netPins.set(n.name, list);
    for (const p of n.pins ?? []) {
      list.push([p.designator, p.pinId]);
      const k = pinKey(p.designator, p.pinId);
      if (!pinNet.has(k)) pinNet.set(k, n.name);
      const s = compNetSets.get(p.designator) ?? new Set<string>();
      s.add(n.name);
      compNetSets.set(p.designator, s);
    }
  }
  const compNets = new Map<string, string[]>();
  for (const [d, s] of compNetSets) compNets.set(d, naturalSort([...s]));
  return { model, comps, pinNet, netPins, compNets };
}

/**
 * Net identity. Named nets: by name. Auto nets: by pin-set, never by name.
 * Designator mode: pins as designator-pinId, limited to designators in `common`
 * (so adding/removing a component does not renumber its neighbours' nets).
 * Topology mode: pins as partType|footprint|value|pinId (rename-invariant).
 */
function netIdentity(side: Side, name: string, mode: DiffMode, common: ReadonlySet<string>): string {
  if (!isAutoNet(name)) return `net:${name.trim()}`;
  const pins = side.netPins.get(name) ?? [];
  const parts: string[] = [];
  for (const [d, pid] of pins) {
    if (mode === 'designator') {
      if (common.has(d)) parts.push(`${d}-${pid}`);
    } else {
      const c = side.comps.get(d);
      parts.push(`${c?.partType ?? '?'}|${c?.footprint ?? '?'}|${c?.value ?? ''}|${pid}`);
    }
  }
  parts.sort();
  return `auto:${parts.join(SEP)}`;
}

function pinIdsOf(side: Side, designator: string): string[] {
  const ids: string[] = [];
  for (const [d, list] of side.netPins) {
    void d;
    for (const [des, pid] of list) if (des === designator && !ids.includes(pid)) ids.push(pid);
  }
  return ids;
}

function ref(c: Component): ComponentRef {
  const r: ComponentRef = { designator: c.designator, partType: c.partType, footprint: c.footprint };
  if (c.value !== undefined) r.value = c.value;
  return r;
}

function emptyReport(): DiffReport {
  return { added: [], removed: [], rewired: [], changed: [], touchedNets: [] };
}

export function diffModels(
  a: NetlistModel | null | undefined,
  b: NetlistModel | null | undefined,
  mode: DiffMode = 'designator',
): Result<DiffReport> {
  if (!a || !b) {
    return { ok: false, error: { code: 'EMPTY', message: 'Netlist is empty' }, warnings: [] };
  }
  const sa = buildSide(a);
  const sb = buildSide(b);

  const common = new Set<string>();
  for (const d of sa.comps.keys()) if (sb.comps.has(d)) common.add(d);

  const identOf = (side: Side, name: string | undefined): string =>
    name === undefined ? '' : netIdentity(side, name, mode, common);

  // Component signature (topology mode).
  const signature = (side: Side, c: Component): string => {
    const pins: string[] = [];
    for (const pid of pinIdsOf(side, c.designator)) {
      pins.push(`${pid}=${identOf(side, side.pinNet.get(pinKey(c.designator, pid)))}`);
    }
    pins.sort();
    return [c.partType, c.footprint, c.value ?? '', ...pins].join(SEP);
  };

  const pairs: Array<[Component, Component]> = [];
  const unA: Component[] = [];
  const unB: Component[] = [];
  const sortedA = [...sa.comps.values()].sort((x, y) => naturalCompare(x.designator, y.designator));
  const sortedB = [...sb.comps.values()].sort((x, y) => naturalCompare(x.designator, y.designator));

  if (mode === 'designator') {
    for (const c of sortedA) {
      const m = sb.comps.get(c.designator);
      if (m) pairs.push([c, m]);
      else unA.push(c);
    }
    for (const c of sortedB) if (!sa.comps.has(c.designator)) unB.push(c);
  } else {
    const groups = new Map<string, Component[]>();
    for (const c of sortedB) {
      const k = signature(sb, c);
      const g = groups.get(k) ?? [];
      g.push(c);
      groups.set(k, g);
    }
    const leftoverA: Component[] = [];
    for (const c of sortedA) {
      const g = groups.get(signature(sa, c));
      const m = g?.shift();
      if (m) pairs.push([c, m]);
      else leftoverA.push(c);
    }
    const leftoverB = sortedB.filter((c) => !pairs.some((p) => p[1] === c));
    // Second pass: leftovers sharing a designator are the same part, modified.
    const bByDes = new Map(leftoverB.map((c) => [c.designator, c] as const));
    const usedB = new Set<Component>();
    for (const c of leftoverA) {
      const m = bByDes.get(c.designator);
      if (m && !usedB.has(m)) {
        pairs.push([c, m]);
        usedB.add(m);
      } else unA.push(c);
    }
    for (const c of leftoverB) if (!usedB.has(c)) unB.push(c);
  }

  const report = emptyReport();
  const touched = new Set<string>();

  for (const c of unB) {
    report.added.push(ref(c));
    for (const n of sb.compNets.get(c.designator) ?? []) touched.add(n);
  }
  for (const c of unA) {
    report.removed.push(ref(c));
    for (const n of sa.compNets.get(c.designator) ?? []) touched.add(n);
  }

  for (const [ca, cb] of pairs) {
    let compChanged = false;
    if ((ca.value ?? '') !== (cb.value ?? '')) {
      report.changed.push({ designator: ca.designator, field: 'value', from: ca.value ?? '', to: cb.value ?? '' });
      compChanged = true;
    }
    if (ca.footprint !== cb.footprint) {
      report.changed.push({ designator: ca.designator, field: 'footprint', from: ca.footprint, to: cb.footprint });
      compChanged = true;
    }
    const ids = new Set([...pinIdsOf(sa, ca.designator), ...pinIdsOf(sb, cb.designator)]);
    for (const pid of ids) {
      const na = sa.pinNet.get(pinKey(ca.designator, pid));
      const nb = sb.pinNet.get(pinKey(cb.designator, pid));
      if (identOf(sa, na) === identOf(sb, nb)) continue;
      const from = na ?? NONE;
      const to = nb ?? NONE;
      report.rewired.push({
        designator: ca.designator,
        pinId: pid,
        from,
        to,
        text: `${ca.designator} pin ${pid}: ${from} -> ${to}`,
      });
      if (na !== undefined) touched.add(na);
      if (nb !== undefined) touched.add(nb);
    }
    if (compChanged) {
      for (const n of sb.compNets.get(cb.designator) ?? []) touched.add(n);
    }
  }

  const byDes = (x: { designator: string }, y: { designator: string }): number =>
    naturalCompare(x.designator, y.designator);
  report.added.sort(byDes);
  report.removed.sort(byDes);
  report.rewired.sort((x, y) => byDes(x, y) || naturalCompare(x.pinId, y.pinId));
  report.changed.sort((x, y) => byDes(x, y) || (x.field < y.field ? -1 : x.field > y.field ? 1 : 0));
  report.touchedNets = naturalSort([...touched]);

  return { ok: true, value: report, warnings: [] };
}

export function isDiffEmpty(r: DiffReport): boolean {
  return r.added.length === 0 && r.removed.length === 0 && r.rewired.length === 0 && r.changed.length === 0;
}

function describe(c: ComponentRef): string {
  return [c.designator, c.partType, c.footprint, c.value ?? ''].filter((s) => s !== '').join(' ');
}

/** Text rendering: `+` added, `-` removed, `~` rewired / changed. */
export function formatDiffReport(r: DiffReport): string {
  if (isDiffEmpty(r)) return 'No differences.';
  const lines: string[] = [];
  for (const c of r.added) lines.push(`+ ${describe(c)}`);
  for (const c of r.removed) lines.push(`- ${describe(c)}`);
  for (const w of r.rewired) lines.push(`~ ${w.text}`);
  for (const c of r.changed) lines.push(`~ ${c.designator} ${c.field}: ${c.from} -> ${c.to}`);
  if (r.touchedNets.length > 0) lines.push(`# nets touched: ${r.touchedNets.join(', ')}`);
  return lines.join('\n');
}
