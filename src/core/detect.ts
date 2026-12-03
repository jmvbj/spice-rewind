import type { Result } from './types';

export type NetlistFormat = 'protel' | 'kicad';

export const SUPPORTED_FORMATS_TEXT =
  'PROTEL NETLIST 2.0 (JLC EDA / Protel) or KiCad (.net S-expression with "(export" and "(components")';

/**
 * Detects the netlist format from content only (never the file extension).
 * Never throws.
 */
export function detectFormat(input: string | null | undefined): Result<NetlistFormat> {
  if (input === null || input === undefined || typeof input !== 'string') {
    return { ok: false, error: { code: 'EMPTY', message: 'Netlist is empty' }, warnings: [] };
  }
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (text.length === 0) {
    return { ok: false, error: { code: 'EMPTY', message: 'Netlist is empty' }, warnings: [] };
  }

  const firstLine = text.split(/\r\n|\r|\n/).find((l) => l.trim().length > 0);
  if (firstLine !== undefined && firstLine.trim().startsWith('PROTEL NETLIST 2.0')) {
    return { ok: true, value: 'protel', warnings: [] };
  }

  if (/\(\s*export\b/.test(text) && /\(\s*components\b/.test(text)) {
    return { ok: true, value: 'kicad', warnings: [] };
  }

  return {
    ok: false,
    error: {
      code: 'UNKNOWN_FORMAT',
      message: `Unknown netlist format. Supported formats: ${SUPPORTED_FORMATS_TEXT}`,
    },
    warnings: [],
  };
}
