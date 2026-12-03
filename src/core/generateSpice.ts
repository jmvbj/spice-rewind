// Canonical SPICE generator. Pure: no Node/DOM imports. Never throws.

import { naturalCompare } from './naturalSort';
import { isAutoNet, isGroundNet } from './rules';
import type { NetlistModel } from './types';

/** Replace every whitespace run with `_` so a field is a single token. */
function token(s: string | undefined | null): string {
  const t = (s ?? '').trim().replace(/\s+/g, '_');
  return t === '' ? '_' : t;
}

function pinKey(designator: string, pinId: string): string {
  return `${designator}\u0000${pinId}`;
}

/** 32-bit FNV-1a over a string, as 8 hex digits. */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface PinRef {
  designator: string;
  pinId: string;
}

/** Deterministic name for an auto net, derived from its sorted pin set. */
function autoNetName(pins: PinRef[]): string {
  const keys = pins.map((p) => pinKey(p.designator, p.pinId)).sort(cmp);
  return `AUTO_${fnv1a(keys.join('\u0001'))}`;
}

/**
 * The SPICE node name of a net: '0' for ground, '' for an unconnected net (printed as NC_<des>_<pin>),
 * `AUTO_<hash>` for an auto-named net with two or more pins, else the whitespace-free net name.
 * `pins` are the distinct pins of the net.
 */
export function spiceNodeName(name: string, pins: readonly PinRef[]): string {
  if (name === '') return '';
  if (isGroundNet(name)) return '0';
  if (isAutoNet(name)) return pins.length < 2 ? '' : autoNetName([...pins]);
  return token(name);
}

export function generateSpice(model: NetlistModel): string {
  const components = model?.components ?? [];
  const nets = model?.nets ?? [];

  // Merge nets sharing a name (trimmed) so listing order/splitting is irrelevant.
  const merged = new Map<string, PinRef[]>();
  for (const net of nets) {
    const name = (net?.name ?? '').trim();
    const list = merged.get(name) ?? [];
    for (const p of net?.pins ?? []) {
      list.push({ designator: p.designator, pinId: p.pinId });
    }
    merged.set(name, list);
  }

  // Resolve each net to its canonical node name.
  // pinNode: pin -> candidate node names (a pin normally has exactly one).
  const pinNode = new Map<string, string>();
  for (const [name, pins] of merged) {
    const unique = new Map<string, PinRef>();
    for (const p of pins) unique.set(pinKey(p.designator, p.pinId), p);
    const uniquePins = [...unique.values()];

    const node = spiceNodeName(name, uniquePins);

    for (const [key] of unique) {
      const prev = pinNode.get(key);
      // A pin on several nets: pick deterministically (smallest node, '' loses).
      if (prev === undefined || (node !== '' && (prev === '' || cmp(node, prev) < 0))) {
        pinNode.set(key, node);
      }
    }
  }

  // Collect pins per component.
  const byComp = new Map<string, Map<string, string>>();
  for (const [name, pins] of merged) {
    void name;
    for (const p of pins) {
      const m = byComp.get(p.designator) ?? new Map<string, string>();
      m.set(p.pinId, pinNode.get(pinKey(p.designator, p.pinId)) ?? '');
      byComp.set(p.designator, m);
    }
  }

  const lines = components.map((c) => {
    const pinMap = byComp.get(c.designator);
    const pinIds = pinMap ? [...pinMap.keys()].sort(naturalCompare) : [];
    const fields: string[] = [token(c.designator)];
    for (const id of pinIds) {
      const node = pinMap?.get(id) ?? '';
      fields.push(node === '' ? `NC_${token(c.designator)}_${token(id)}` : node);
    }
    const value = c.value && c.value.trim() !== '' ? c.value : c.partType;
    fields.push(token(value));
    fields.push(token(c.footprint));
    return { designator: c.designator, text: fields.join(' ') };
  });

  lines.sort((a, b) => naturalCompare(a.designator, b.designator) || cmp(a.text, b.text));

  const oneLine = (s: string | undefined): string => (s ?? '').replace(/[\r\n]+/g, ' ');
  const header = [
    `* source: ${oneLine(model?.sourceName)}`,
    `* format: ${oneLine(model?.format)}`,
    `* components: ${components.length}`,
    `* nets: ${nets.length}`,
  ];

  return [...header, ...lines.map((l) => l.text)].join('\n') + '\n';
}
