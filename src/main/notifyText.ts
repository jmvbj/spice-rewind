// Pure notification text (no Electron import, so it is unit-testable).

export interface NotificationText {
  title: string;
  body: string;
}

export type NoticeLang = 'en' | 'zh';

/**
 * Builds the new-version notification text.
 * `prevSeq === null` means there is no earlier snapshot ("first snapshot").
 * `changed === null` means the count could not be computed.
 * `seq` and `prevSeq` are revision numbers inside the project.
 */
export function notificationText(
  seq: number,
  sourceName: string,
  prevSeq: number | null,
  changed: number | null,
  projectName?: string,
  lang: NoticeLang = 'en',
): NotificationText {
  if (lang === 'zh') {
    const title = projectName ? `SPICE Rewind \u2014 ${projectName} \u00b7 \u7b2c ${seq} \u7248` : `SPICE Rewind \u2014 \u7b2c ${seq} \u7248`;
    if (prevSeq === null) return { title, body: `${sourceName}\uff1a\u9996\u4e2a\u5feb\u7167` };
    if (changed === null) return { title, body: `${sourceName}\uff1a\u65e0\u6cd5\u8ba1\u7b97\u4e0e\u7b2c ${prevSeq} \u7248\u7684\u5dee\u5f02` };
    return { title, body: `${sourceName}\uff1a\u4e0e\u7b2c ${prevSeq} \u7248\u76f8\u6bd4\u6709 ${changed} \u5904\u5143\u4ef6\u6539\u52a8` };
  }
  const title = projectName ? `SPICE Rewind \u2014 ${projectName} \u00b7 version #${seq}` : `SPICE Rewind \u2014 version #${seq}`;
  if (prevSeq === null) return { title, body: `${sourceName}: first snapshot` };
  if (changed === null) return { title, body: `${sourceName}: changes vs #${prevSeq} unavailable` };
  return { title, body: `${sourceName}: ${changed} changed components vs #${prevSeq}` };
}