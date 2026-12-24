import { describe, it, expect } from 'vitest';
import { CATALOG, TYPES, groupedTitle } from '../src/catalog.js';
import { lastDigestTime } from '../src/delivery.js';
import { effective } from '../src/notifier.js';
import { signUnsubscribe, verifyUnsubscribe } from '../src/unsubscribe.js';
import { readConfig } from '../src/config.js';

const SECRET = 'x'.repeat(32);
const user = '6f1c2a4e-3b7d-4c1a-9e2f-0a1b2c3d4e5f';

describe('unsubscribe tokens (FR-NOT-16)', () => {
  it('round-trips and refuses anything changed', () => {
    const t = signUnsubscribe(SECRET, user, 'mention');
    expect(verifyUnsubscribe(SECRET, t)).toEqual({ userId: user, type: 'mention' });
    expect(verifyUnsubscribe('y'.repeat(32), t)).toBeUndefined();
    expect(verifyUnsubscribe(SECRET, t.replace('mention', 'reply'))).toBeUndefined();
    expect(verifyUnsubscribe(SECRET, t.replace(user, user.replace('6', '7')))).toBeUndefined();
    expect(verifyUnsubscribe(SECRET, `${user}.nope.${t.split('.')[2]}`)).toBeUndefined();
    expect(verifyUnsubscribe(SECRET, 'garbage')).toBeUndefined();
  });
});

describe('catalog and preferences (FR-NOT-13, 14)', () => {
  it('has words and defaults for every type', () => {
    for (const t of TYPES) expect(CATALOG[t].label.length).toBeGreaterThan(5);
  });
  it('uses saved choices over the defaults, but never turns a mandatory type off', () => {
    expect(effective('mention', undefined)).toEqual({ inApp: true, email: 'instant' });
    expect(effective('mention', { email: 'off' })).toEqual({ inApp: true, email: 'off' });
    expect(effective('project_deleted', { inApp: false, email: 'off' })).toEqual({ inApp: true, email: 'instant' });
    expect(effective('project_deleted', { email: 'digest' })).toEqual({ inApp: true, email: 'digest' });
  });
  it('combines titles for grouped types (FR-NOT-17)', () => {
    expect(groupedTitle('reply', 1, 'Asha replied')).toBe('Asha replied');
    expect(groupedTitle('reply', 3, 'Asha replied')).toBe('3 new replies in a thread you wrote in');
  });
});

describe('digest time (FR-NOT-18)', () => {
  it('is the latest digest time at or before now, in UTC', () => {
    expect(lastDigestTime(new Date('2026-12-24T03:00:00Z'), '02:30').toISOString()).toBe('2026-12-24T02:30:00.000Z');
    expect(lastDigestTime(new Date('2026-12-24T02:29:00Z'), '02:30').toISOString()).toBe('2026-12-23T02:30:00.000Z');
    expect(lastDigestTime(new Date('2026-12-24T02:30:00Z'), '02:30').toISOString()).toBe('2026-12-24T02:30:00.000Z');
  });
});

describe('config', () => {
  it('needs a Mongo URL and a long unsubscribe secret', () => {
    expect(() => readConfig({ UNSUBSCRIBE_SECRET: SECRET })).toThrow();
    expect(() => readConfig({ MONGO_URL: 'mongodb://x', UNSUBSCRIBE_SECRET: 'short' })).toThrow();
    expect(readConfig({ MONGO_URL: 'mongodb://x', UNSUBSCRIBE_SECRET: SECRET })).toMatchObject({ PORT: 4010, EMAILS_PER_HOUR: 10, DIGEST_AT_UTC: '02:30' });
  });
});
