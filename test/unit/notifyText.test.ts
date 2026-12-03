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

  it('speaks Chinese when asked to', () => {
    expect(notificationText(3, 'board.net', 2, 5, 'RP2354A', 'zh')).toEqual({
      title: 'SPICE Rewind \u2014 RP2354A \u00b7 \u7b2c 3 \u7248',
      body: 'board.net\uff1a\u4e0e\u7b2c 2 \u7248\u76f8\u6bd4\u6709 5 \u5904\u5143\u4ef6\u6539\u52a8',
    });
    expect(notificationText(1, 'a.net', null, null, undefined, 'zh').body).toBe('a.net\uff1a\u9996\u4e2a\u5feb\u7167');
    expect(notificationText(4, 'a.net', 3, null, undefined, 'zh').body).toContain('\u65e0\u6cd5');
    expect(notificationText(4, 'a.net', 3, 0, undefined, 'zh').body).toContain('0 \u5904');
  });

  it('defaults to English', () => {
    expect(notificationText(2, 'a.net', 1, 1).body).toBe(notificationText(2, 'a.net', 1, 1, undefined, 'en').body);
  });
});
