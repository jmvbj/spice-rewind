import { describe, it, expect } from 'vitest';
import { detectFormat } from '../../src/core/detect';

describe('detectFormat', () => {
  it('returns EMPTY for null, undefined and empty input', () => {
    for (const v of [null, undefined, '', '\uFEFF']) {
      const r = detectFormat(v);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('EMPTY');
        expect(r.error.message).toBe('Netlist is empty');
      }
    }
  });

  it('detects Protel on first non-blank line, with BOM and CRLF', () => {
    const r = detectFormat('\uFEFF\r\n\r\nPROTEL NETLIST 2.0\r\n[\r\n]\r\n');
    expect(r).toEqual({ ok: true, value: 'protel', warnings: [] });
  });

  it('does not detect Protel when header is not on the first non-blank line', () => {
    const r = detectFormat('hello\nPROTEL NETLIST 2.0\n');
    expect(r.ok).toBe(false);
  });

  it('detects KiCad by (export with (components', () => {
    const r = detectFormat('(export (version D)\n  (components\n  )\n)');
    expect(r).toEqual({ ok: true, value: 'kicad', warnings: [] });
  });

  it('returns UNKNOWN_FORMAT listing supported formats', () => {
    const r = detectFormat('(export (version D))');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('UNKNOWN_FORMAT');
      expect(r.error.message).toContain('PROTEL NETLIST 2.0');
      expect(r.error.message).toContain('KiCad');
    }
  });
});
