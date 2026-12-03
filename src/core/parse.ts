// Parse entry point: detects the format then dispatches. Pure: no Node/DOM/Electron imports.
import { detectFormat } from './detect';
import { parseKicad } from './parseKicad';
import { parseProtel } from './parseProtel';
import type { NetlistModel, Result } from './types';

/** Single entry point for all channels. Never throws. */
export function parseNetlist(
  input: string | null | undefined,
  sourceName: string,
): Result<NetlistModel> {
  try {
    const detected = detectFormat(input);
    if (!detected.ok) {
      return { ok: false, error: detected.error, warnings: detected.warnings };
    }
    const text = input as string;
    const name = typeof sourceName === 'string' ? sourceName : '';
    const parsed = detected.value === 'protel' ? parseProtel(text, name) : parseKicad(text, name);
    if (detected.warnings.length === 0) return parsed;
    return { ...parsed, warnings: [...detected.warnings, ...parsed.warnings] } as Result<NetlistModel>;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      error: { code: 'PARSE', message: `Unexpected parse failure: ${message}` },
      warnings: [],
    };
  }
}
