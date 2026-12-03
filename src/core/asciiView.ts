// ASCII connection view: depth-2 text tree around a component or net.
// Pure: no Node/DOM imports. Never throws. Output is printable ASCII only.

import type { Component, NetlistModel, Net, Pin, Result } from './types';
import { naturalCompare } from './naturalSort';
import { isGroundNet, isPowerNet } from './rules';

export type AsciiSelection =
  | { kind: 'component' | 'net'; id: string }
  | string;

const MAX_PINS = 10;
const MAX_ALSO_ON = 4;

function ascii(s: unknown): string {
  return String(s ?? '').replace(/[^\x20-\x7E]/g, '?');
}

function pinRef(p: Pin): string {
  return `${p.designator}.${p.pinId}`;
}

function sortedPins(pins: readonly Pin[]): Pin[] {
  return [...pins].sort((a, b) => naturalCompare(pinRef(a), pinRef(b)));
}

function isBig(net: Net): boolean {
  return (isGroundNet(net.name) || isPowerNet(net.name)) && net.pins.length > MAX_PINS;
}

function describe(c: Component | undefined, p: Pin): string {
  const what = ascii(c?.value || c?.partType || '');
  const pn = ascii(p.partPinName ?? '');
  return [pinRef(p).padEnd(7), what.padEnd(10), pn].join(' ').trimEnd();
}

function otherNets(model: NetlistModel, des: string, exclude: string): string[] {
  const out = new Set<string>();
  for (const n of model.nets) {
    if (n.name !== exclude && n.pins.some((p) => p.designator === des)) out.add(n.name);
  }
  return [...out].sort(naturalCompare);
}

function resolve(
  model: NetlistModel,
  sel: AsciiSelection,
): { kind: 'component' | 'net'; id: string } | null {
  if (typeof sel === 'string') {
    if (model.components.some((c) => c.designator === sel)) return { kind: 'component', id: sel };
    if (model.nets.some((n) => n.name === sel)) return { kind: 'net', id: sel };
    return null;
  }
  return sel;
}

export function buildAsciiView(model: NetlistModel, selection: AsciiSelection): Result<string> {
  try {
    const notFound = (id: unknown): Result<string> => ({
      ok: false,
      error: { code: 'NOT_FOUND', message: `Selection not found: ${ascii(id)}` },
      warnings: [],
    });
    if (!model || !Array.isArray(model.nets) || !Array.isArray(model.components)) {
      return notFound(typeof selection === 'string' ? selection : selection?.id);
    }
    const sel = selection ? resolve(model, selection) : null;
    if (!sel) return notFound(typeof selection === 'string' ? selection : (selection as { id?: string } | null)?.id);

    const comps = new Map<string, Component>();
    for (const c of model.components) comps.set(c.designator, c);
    const lines: string[] = [];

    if (sel.kind === 'net') {
      const net = model.nets.find((n) => n.name === sel.id);
      if (!net) return notFound(sel.id);
      lines.push(`[NET ${ascii(net.name)}]`);
      const pins = sortedPins(net.pins);
      const shown = isBig(net) ? pins.slice(0, MAX_PINS) : pins;
      for (const p of shown) {
        const c = comps.get(p.designator);
        const others = otherNets(model, p.designator, net.name);
        const twoPin = model.nets.reduce(
          (n, x) => n + x.pins.filter((q) => q.designator === p.designator).length,
          0,
        ) === 2;
        if (twoPin && others.length === 1) {
          lines.push(
            ` +-- ${describe(c, p)}  ---[${ascii(p.designator)}]--- ${ascii(others[0])}`,
          );
        } else {
          lines.push(` +-- ${describe(c, p)}`);
          if (others.length > 0) {
            const head = others.slice(0, MAX_ALSO_ON).map(ascii).join(', ');
            const more = others.length > MAX_ALSO_ON ? ` ... (${others.length - MAX_ALSO_ON} more)` : '';
            lines.push(` |    +-- ${ascii(p.designator)} also on: ${head}${more}`);
          }
        }
      }
      if (shown.length < pins.length) {
        lines.push(` +-- ... ${pins.length - shown.length} more pins omitted`);
      }
    } else {
      const comp = comps.get(sel.id);
      const mine = model.nets.filter((n) => n.pins.some((p) => p.designator === sel.id));
      if (!comp && mine.length === 0) return notFound(sel.id);
      const label = ascii(comp?.value || comp?.partType || '');
      lines.push(`[COMP ${ascii(sel.id)}]${label ? '  ' + label : ''}`);
      const sorted = [...mine].sort((a, b) => naturalCompare(a.name, b.name));
      for (const net of sorted) {
        const own = sortedPins(net.pins.filter((p) => p.designator === sel.id));
        const tag = own.map((p) => pinRef(p) + (p.partPinName ? ` ${ascii(p.partPinName)}` : '')).join(', ');
        lines.push(` +-- [NET ${ascii(net.name)}]  ${tag}`);
        const rest = sortedPins(net.pins.filter((p) => p.designator !== sel.id));
        const shown = isBig(net) ? rest.slice(0, MAX_PINS) : rest;
        for (const p of shown) lines.push(` |    +-- ${describe(comps.get(p.designator), p)}`);
        if (shown.length < rest.length) {
          lines.push(` |    +-- ... ${rest.length - shown.length} more pins omitted`);
        }
      }
    }
    return { ok: true, value: lines.join('\n') + '\n', warnings: [] };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'PARSE', message: `ASCII view failed: ${ascii((e as Error)?.message)}` },
      warnings: [],
    };
  }
}
