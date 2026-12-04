// When the daily JLC EDA backup is due. Pure time logic (no timers), so it can be tested with any clock.

export interface DailyTime {
  hour: number;
  minute: number;
}

/** The daily backup runs at 23:59 local time. */
export const DAILY_BACKUP_TIME: DailyTime = { hour: 23, minute: 59 };

/** The local calendar day of a moment, for example "2026-12-04". */
export function localDayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * True when the backup should run now: the local time is at or after `time` and it has not run on this local day.
 * `lastRunDay` is the `localDayKey` of the last run, or null.
 */
export function isDailyDue(now: Date, lastRunDay: string | null, time: DailyTime = DAILY_BACKUP_TIME): boolean {
  if (lastRunDay === localDayKey(now)) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  return minutes >= time.hour * 60 + time.minute;
}