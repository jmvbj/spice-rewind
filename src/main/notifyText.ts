// Pure notification text (no Electron import, so it is unit-testable).

export interface NotificationText {
  title: string;
  body: string;
}

/**
 * Builds the new-version notification text.
 * `prevSeq === null` means there is no earlier snapshot ("first snapshot").
 * `changed === null` means the count could not be computed.
 */
export function notificationText(
  seq: number,
  sourceName: string,
  prevSeq: number | null,
  changed: number | null,
  projectName?: string,
): NotificationText {
  const title = projectName ? `SPICE Rewind \u2014 ${projectName} \u00b7 version #${seq}` : `SPICE Rewind \u2014 version #${seq}`;
  if (prevSeq === null) return { title, body: `${sourceName}: first snapshot` };
  if (changed === null) return { title, body: `${sourceName}: changes vs #${prevSeq} unavailable` };
  return { title, body: `${sourceName}: ${changed} changed components vs #${prevSeq}` };
}
