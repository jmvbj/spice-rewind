// Canonical SPICE reader: inverse of generateSpice. Pure: no Node/DOM imports. Never throws.
//
// Lossy aspects (inherent to the Canonical_SPICE text):
//  - Pin ids are not stored; pins get ordinal ids "1".."n" in line order.
//  - Original net names collapse: `AUTO_<hash>` nets stay as plain named nets
//    (not Auto_Net), ground becomes "GND", NC pins become nets named "" (unconnected).
//  - partType and value both receive the printed value field; `_` means empty.
//  - Component properties are empty.
//  - Net count: the header's `nets:` line is restored by padding with pin-less
//    placeholder nets named `__PAD_<n>` so that reparse is string-idempotent.

import type { Component, Net, NetlistModel, Pin, Result, Warning } from './types';

function fail(code: 'EMPTY' | 'UNKNOWN_FORMAT' | 'PARSE', message: string, line?: number): Result<NetlistModel> {
  return { ok: false, error: line === undefined ? { code, message } : { code, message, line }, warnings: [] };
}

function unToken(s: string): string {
  return s === '_' ? '' : s;
}

export function parseSpice(text: string | null | undefined): Result<NetlistModel> {
  try {
    if (typeof text !== 'string' || text.trim() === '') {
      return fail('EMPTY', 'Canonical SPICE input is empty');
    }
    const warnings: Warning[] = [];
    const rawLines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);

    let sourceName = '';
    let format: 'protel' | 'kicad' | undefined;
    let declaredNets: number | undefined;
    let sawHeader = false;

    const comps: Component[] = [];
    const nodePins = new Map<string, Pin[]>(); // node name -> pins
    const ncPins: Pin[] = [];
    const namedSingles: Array<{ name: string; pin: Pin }> = [];

    for (let i = 0; i < rawLines.length; i++) {
      const lineNo = i + 1;
      const line = (rawLines[i] ?? '').trim();
      if (line === '') continue;
      if (line.startsWith('*')) {
        sawHeader = true;
        const body = line.slice(1).trim();
        const m = /^(source|format|components|nets):\s*(.*)$/.exec(body);
        if (m) {
          const v = (m[2] ?? '').trim();
          if (m[1] === 'source') sourceName = v;
          else if (m[1] === 'format') {
            if (v === 'protel' || v === 'kicad') format = v;
          } else if (m[1] === 'nets' && /^\d+$/.test(v)) declaredNets = Number(v);
        }
        continue;
      }
      if (!sawHeader) {
        return fail('UNKNOWN_FORMAT', 'Canonical SPICE must start with a "*" header line', lineNo);
      }
      const f = line.split(/\s+/);
      if (f.length < 3) {
        warnings.push({ code: 'BAD_LINE', message: `Line ${lineNo}: expected "<Des> <nodes...> <value> <footprint>", skipped` });
        continue;
      }
      const designator = f[0] ?? '';
      const footprint = unToken(f[f.length - 1] ?? '_');
      const valueTok = unToken(f[f.length - 2] ?? '_');
      const nodes = f.slice(1, -2);
      comps.push({
        designator,
        partType: valueTok,
        footprint,
        ...(valueTok !== '' ? { value: valueTok } : {}),
        properties: {},
      });
      nodes.forEach((node, idx) => {
        const pin: Pin = { designator, pinId: String(idx + 1) };
        if (node === `NC_${designator}_${pin.pinId}`) {
          ncPins.push(pin);
        } else if (node.startsWith('NC_')) {
          namedSingles.push({ name: node, pin });
        } else {
          const list = nodePins.get(node) ?? [];
          list.push(pin);
          nodePins.set(node, list);
        }
      });
    }

    if (!sawHeader) return fail('UNKNOWN_FORMAT', 'No "*" header found');
    if (format === undefined) {
      warnings.push({ code: 'NO_FORMAT', message: 'Header has no valid "format:" line; assuming protel' });
      format = 'protel';
    }

    const nets: Net[] = [];
    for (const [node, pins] of nodePins) {
      nets.push({ name: node === '0' ? 'GND' : node, pins });
    }
    for (const s of namedSingles) nets.push({ name: s.name, pins: [s.pin] });
    if (ncPins.length > 0) nets.push({ name: '', pins: ncPins });

    if (declaredNets !== undefined) {
      if (nets.length > declaredNets) {
        warnings.push({
          code: 'NET_COUNT_MISMATCH',
          message: `Header declares ${declaredNets} nets but ${nets.length} were read`,
        });
      }
      for (let n = 0; nets.length < declaredNets; n++) nets.push({ name: `__PAD_${n}`, pins: [] });
    }

    return { ok: true, value: { sourceName, format, components: comps, nets }, warnings };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return fail('PARSE', `Unexpected Canonical SPICE parse failure: ${message}`);
  }
}
