import { describe, expect, it } from 'vitest';
import { STRINGS } from '../../src/renderer/i18n/strings';
import { ZH } from '../../src/renderer/i18n/zh';
import { kicadErrorText } from '../../src/renderer/state/kicadText';
import { INITIAL_TIMELINE, timelineReducer as r } from '../../src/renderer/state/timeline';

const CODES = ['NOT_FOUND', 'NOT_EXECUTABLE', 'TOO_OLD', 'TIMEOUT', 'EXPORT_FAILED', 'EMPTY_OUTPUT', 'NO_SCHEMATIC'];

describe('KiCad error texts', () => {
  it('every error code has a text in English and in Chinese, with the same placeholder', () => {
    const en = STRINGS.kicad.errors as Record<string, string>;
    const zh = ZH.kicad.errors as Record<string, string>;
    for (const code of CODES) {
      expect(en[code], code).toBeTruthy();
      expect(zh[code], code).toBeTruthy();
      expect(zh[code]!.includes('{detail}'), code).toBe(en[code]!.includes('{detail}'));
    }
  });

  it('fills in the detail and falls back to the English message for unknown codes', () => {
    const zh = ZH.kicad.errors as Record<string, string>;
    expect(kicadErrorText(zh, { code: 'TOO_OLD', message: 'm', detail: '6.0.11' })).toContain('6.0.11');
    expect(kicadErrorText(zh, { code: 'NEW_CODE', message: 'plain message' })).toBe('plain message');
    expect(kicadErrorText(zh, { code: 'NO_SCHEMATIC', message: 'm' })).not.toContain('{detail}');
  });
});

describe('timeline notices for KiCad errors', () => {
  it('keeps the error code and detail so the UI can translate them', () => {
    const s = r(INITIAL_TIMELINE, { type: 'kicadError', project: 'esp', code: 'NOT_FOUND', message: 'not found' });
    expect(s.notices[0]).toMatchObject({ kind: 'error', fileName: 'esp', code: 'NOT_FOUND', message: 'not found' });
    const s2 = r(s, { type: 'kicadError', project: 'esp', code: 'EXPORT_FAILED', message: 'failed', detail: 'bad file' });
    expect(s2.notices[0]).toMatchObject({ code: 'EXPORT_FAILED', detail: 'bad file' });
    expect(s2.notices).toHaveLength(2);
  });
});