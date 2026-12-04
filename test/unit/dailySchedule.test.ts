import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DAILY_BACKUP_TIME, isDailyDue, localDayKey } from '../../src/node/dailySchedule';

const at = (h: number, m: number, day = 4) => new Date(2026, 11, day, h, m, 0);

describe('daily backup schedule', () => {
  it('runs at 23:59 local time', () => {
    expect(DAILY_BACKUP_TIME).toEqual({ hour: 23, minute: 59 });
    expect(isDailyDue(at(23, 58), null)).toBe(false);
    expect(isDailyDue(at(23, 59), null)).toBe(true);
    expect(isDailyDue(at(12, 0), null)).toBe(false);
  });

  it('runs only once per local day', () => {
    expect(isDailyDue(at(23, 59), localDayKey(at(23, 59)))).toBe(false);
    expect(isDailyDue(at(23, 59, 5), localDayKey(at(23, 59, 4)))).toBe(true);
    expect(localDayKey(at(1, 2, 4))).toBe('2026-12-04');
  });

  // Property 1: for any sequence of check times, the backup is due at most once per day and never before 23:59.
  it('is due at most once per day, never before 23:59 (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 3 * 24 * 60 - 1 }), { maxLength: 200 }), (raw) => {
        const minutes = [...raw].sort((a, b) => a - b);
        let last: string | null = null;
        const runs = new Map<string, number>();
        for (const m of minutes) {
          const now = new Date(2026, 11, 1, 0, m, 0);
          if (isDailyDue(now, last)) {
            if (now.getHours() * 60 + now.getMinutes() < 23 * 60 + 59) return false;
            last = localDayKey(now);
            runs.set(last, (runs.get(last) ?? 0) + 1);
          }
        }
        return [...runs.values()].every((n) => n === 1);
      }),
    );
  });
});
