import { describe, expect, it } from 'vitest';
import { STRINGS } from '../../src/renderer/i18n/strings';
import { ZH } from '../../src/renderer/i18n/zh';
import { kicadErrorText } from '../../src/renderer/state/kicadText';
import { INITIAL_TIMELINE, timelineReducer as r } from '../../src/renderer/state/timeline';
import type { JlcErrorCode } from '../../src/node/jlcCli';

// Every code the adapter can return must have a text, otherwise the user would see a raw English message.
const CODES: JlcErrorCode[] = ['NOT_FOUND', 'NOT_EXECUTABLE', 'TOO_OLD', 'TIMEOUT', 'EDITOR_RUNNING', 'OPEN_FAILED', 'NO_SCHEMATIC', 'EXPORT_FAILED', 'EMPTY_OUTPUT'];

describe('JLC EDA error texts', () => {
  it('every error code has a text in English and in Chinese, with the same placeholder', () => {
    const en = STRINGS.jlc.errors as Record<string, string>;
    const zh = ZH.jlc.errors as Record<string, string>;
    for (const code of CODES) {
      expect(en[code], code).toBeTruthy();
      expect(zh[code], code).toBeTruthy();
      expect(zh[code]!.includes('{detail}'), code).toBe(en[code]!.includes('{detail}'));
    }
    expect(Object.keys(en).sort()).toEqual([...CODES].sort());
  });

  it('fills in the detail and falls back to the English message for unknown codes', () => {
    const zh = ZH.jlc.errors as Record<string, string>;
    expect(kicadErrorText(zh, { code: 'TOO_OLD', message: 'm', detail: '4.0.9' })).toContain('4.0.9');
    expect(kicadErrorText(zh, { code: 'NEW_CODE', message: 'plain message' })).toBe('plain message');
    expect(kicadErrorText(zh, { code: 'EDITOR_RUNNING', message: 'm' })).not.toContain('{detail}');
  });

  it('has every state and source label', () => {
    for (const S of [STRINGS, ZH]) {
      expect(Object.keys(S.jlc.states).sort()).toEqual(['closed', 'error', 'exporting', 'open']);
      expect(Object.keys(S.jlc.how).sort()).toEqual(['folder', 'path', 'registry', 'setting']);
    }
  });
});

describe('timeline notices for JLC EDA errors', () => {
  it('marks the code with a "jlc:" prefix so the UI picks the JLC texts', () => {
    const s = r(INITIAL_TIMELINE, { type: 'jlcError', project: 'guaji', code: 'EDITOR_RUNNING', message: 'running' });
    expect(s.notices[0]).toMatchObject({ kind: 'error', fileName: 'guaji', code: 'jlc:EDITOR_RUNNING', message: 'running' });
    const s2 = r(s, { type: 'jlcError', project: 'guaji', code: 'OPEN_FAILED', message: 'failed', detail: 'bad file' });
    expect(s2.notices[0]).toMatchObject({ code: 'jlc:OPEN_FAILED', detail: 'bad file' });
  });
});