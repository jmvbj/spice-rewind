import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProtel } from '../../src/core/parseProtel';
import { buildAsciiView } from '../../src/core/asciiView';
import type { NetlistModel } from '../../src/core/types';

function load(name: string): NetlistModel {
  const r = parseProtel(readFileSync(join(__dirname, '../../samples', name), 'utf-8'), name);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

describe('buildAsciiView (Requirements 19.1-19.6)', () => {
  const a = load('versionA.net');

  it('net IO1 tree contains R13 and U4', () => {
    const r = buildAsciiView(a, { kind: 'net', id: 'IO1' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.startsWith('[NET IO1]')).toBe(true);
    expect(r.value).toContain('R13');
    expect(r.value).toContain('U4');
  });

  it('component U2 view truncates big power/ground nets', () => {
    const r = buildAsciiView(a, { kind: 'component', id: 'U2' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatch(/\d+ more pins omitted/);
  });

  it('missing selection returns NOT_FOUND naming it', () => {
    for (const sel of [{ kind: 'net' as const, id: 'NOPE_NET' }, 'ZZ99']) {
      const r = buildAsciiView(a, sel);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('NOT_FOUND');
        expect(r.error.message).toMatch(/NOPE_NET|ZZ99/);
      }
    }
  });

  it('output is printable ASCII only', () => {
    for (const sel of [
      { kind: 'net' as const, id: 'IO1' },
      { kind: 'component' as const, id: 'U2' },
      { kind: 'net' as const, id: 'GND' },
    ]) {
      const r = buildAsciiView(a, sel);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value).toMatch(/^[\x20-\x7E\n]*$/);
    }
  });
});
