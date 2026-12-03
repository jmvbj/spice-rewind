import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { audit, parseNetlist } from '../../src/core/index';
import type { AuditFinding, NetlistModel } from '../../src/core/index';
import { DEFAULT_RULES } from '../../src/core/rules';
import { findingText } from '../../src/renderer/state/findingText';
import { STRINGS } from '../../src/renderer/i18n/strings';
import { ZH } from '../../src/renderer/i18n/zh';

function sample(name: string): NetlistModel {
  const r = parseNetlist(readFileSync(join(__dirname, '..', '..', 'samples', name), 'utf8'), name);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string);
}

describe('audit finding localization', () => {
  const findings = audit(sample('versionB.net'), DEFAULT_RULES);

  it('every finding carries a message key and arguments', () => {
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      expect(f.key, f.message).toBeTruthy();
      expect(f.args, f.message).toBeDefined();
    }
  });

  it('English and Chinese have a template for every key, with the same placeholders, all supplied by args', () => {
    const en = STRINGS.findings as Record<string, string>;
    const zh = ZH.findings as Record<string, string>;
    for (const f of findings) {
      const key = f.key as string;
      expect(en[key], key).toBeDefined();
      expect(zh[key], key).toBeDefined();
      expect(placeholders(zh[key] as string).sort()).toEqual(placeholders(en[key] as string).sort());
      for (const name of placeholders(zh[key] as string)) expect(f.args, `${key}.${name}`).toHaveProperty(name);
    }
  });

  it('the English template reproduces the core message exactly', () => {
    const en = STRINGS.findings as Record<string, string>;
    for (const f of findings) expect(findingText(f, en), f.key).toBe(f.message);
  });

  it('renders the missing I2C pull-up in Chinese', () => {
    const f = findings.find((x) => x.ruleId === 'missing-i2c-pullup') as AuditFinding;
    expect(f).toBeDefined();
    const text = findingText(f, ZH.findings as Record<string, string>);
    expect(text).toContain('IO1');
    expect(text).toContain('上拉');
    expect(text).not.toMatch(/pull-up/);
  });

  it('falls back to the English message for unknown keys or missing args', () => {
    const base: AuditFinding = { ruleId: 'x', severity: 'info', message: 'plain', designators: [], nets: [] };
    expect(findingText(base, {})).toBe('plain');
    expect(findingText({ ...base, key: 'nope', args: {} }, {})).toBe('plain');
    expect(findingText({ ...base, key: 'k', args: { a: 1 } }, { k: 'a={a} b={b}' })).toBe('a=1 b={b}');
  });
});