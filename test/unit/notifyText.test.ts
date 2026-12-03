import { describe, expect, it } from 'vitest';
import { notificationText } from '../../src/main/notifyText';

describe('notificationText', () => {
  it('reports the changed component count versus the previous version', () => {
    expect(notificationText(3, 'board.net', 2, 5)).toEqual({
      title: 'SPICE Rewind \u2014 version #3',
      body: 'board.net: 5 changed components vs #2',
    });
  });

  it('says "first snapshot" when there is no earlier version', () => {
    expect(notificationText(1, 'a.net', null, null).body).toBe('a.net: first snapshot');
  });

  it('handles an unavailable count and zero changes', () => {
    expect(notificationText(4, 'a.net', 3, null).body).toContain('unavailable');
    expect(notificationText(4, 'a.net', 3, 0).body).toBe('a.net: 0 changed components vs #3');
  });
});
