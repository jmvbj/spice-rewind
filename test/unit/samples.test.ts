import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseProtel } from '../../src/core/parseProtel';

function load(name: string) {
  const text = readFileSync(resolve(__dirname, '../../samples', name), 'utf-8');
  return parseProtel(text, name);
}

describe('sample netlists (Requirements 1.8, 17.1)', () => {
  it('versionA.net parses with 72 components, 43 nets and contains R13', () => {
    const r = load('versionA.net');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.components.length).toBe(72);
    expect(r.value.nets.length).toBe(43);
    expect(r.value.components.some((c) => c.designator === 'R13')).toBe(true);
  });

  it('versionB.net parses with 71 components and no R13', () => {
    const r = load('versionB.net');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.components.length).toBe(71);
    expect(r.value.components.some((c) => c.designator === 'R13')).toBe(false);
  });
});
