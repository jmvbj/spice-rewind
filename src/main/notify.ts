// Electron-side new-version notification. Falls back to an in-window notice when the OS refuses.
import { Notification } from 'electron';
import { diffModels, diffSize } from '../core/index';
import type { SnapshotStore } from '../node/snapshotStore';
import type { SnapshotMeta } from './bridge';
import { notificationText, type NoticeLang, type NotificationText } from './notifyText';

export { notificationText };

/** Computes the notification text for a freshly stored snapshot (main-thread core diff, a few ms). */
export async function buildVersionNotice(
  store: SnapshotStore,
  meta: SnapshotMeta,
  lang: NoticeLang = 'en',
): Promise<NotificationText> {
  const projectName = store.getProject(meta.projectId)?.name;
  // Only versions of the same project are comparable.
  const prev = store
    .listVersions(meta.projectId)
    .filter((v) => v.seq < meta.seq)
    .reduce<SnapshotMeta | null>((m, v) => (m === null || v.seq > m.seq ? v : m), null);
  if (!prev) return notificationText(meta.rev, meta.sourceName, null, null, projectName, lang);
  let changed: number | null = null;
  try {
    const [a, b] = await Promise.all([store.getVersion(prev.seq), store.getVersion(meta.seq)]);
    if (a && b) {
      const d = diffModels(a.model, b.model, 'designator');
      if (d.ok) changed = diffSize(d.value);
    }
  } catch (e) {
    console.error('[notify] diff for notification failed:', e);
  }
  return notificationText(meta.rev, meta.sourceName, prev.rev, changed, projectName, lang);
}

/**
 * Shows a system notification. On any failure (unsupported, show() throws, OS rejects) the error
 * is logged and `onFail` is called once so the caller can display the text in the window.
 */
export function showSystemNotification(text: NotificationText, onClick: () => void, onFail: () => void, icon?: string): void {
  let failed = false;
  const fail = (what: string, err: unknown): void => {
    console.error(`[notify] ${what}:`, err);
    if (!failed) {
      failed = true;
      onFail();
    }
  };
  try {
    if (!Notification.isSupported()) {
      fail('system notifications are not supported', new Error('Notification.isSupported() is false'));
      return;
    }
    const n = new Notification({ title: text.title, body: text.body, ...(icon ? { icon } : {}) });
    n.on('click', onClick);
    n.on('failed', (_e, error) => fail('notification failed', error));
    n.show();
  } catch (e) {
    fail('showing notification failed', e);
  }
}
