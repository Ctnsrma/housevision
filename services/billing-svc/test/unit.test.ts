import { describe, it, expect } from 'vitest';
import { addPeriod, gstSplit, unusedValue } from '../src/core.js';
import { parseWebhook, sign, verifySignature } from '../src/provider.js';

describe('billing arithmetic', () => {
  it('adds calendar months and years in UTC, keeping the last day of short months', () => {
    expect(addPeriod(new Date('2027-01-31T10:00:00Z'), 'monthly').toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(addPeriod(new Date('2027-03-15T00:00:00Z'), 'monthly').toISOString()).toBe('2027-04-15T00:00:00.000Z');
    expect(addPeriod(new Date('2027-12-31T00:00:00Z'), 'monthly').toISOString()).toBe('2028-01-31T00:00:00.000Z');
    expect(addPeriod(new Date('2028-02-29T00:00:00Z'), 'annual').toISOString()).toBe('2029-02-28T00:00:00.000Z');
  });

  it('splits a GST-inclusive price into taxable value and GST, to the paisa', () => {
    expect(gstSplit(49_900, 1800)).toEqual({ taxablePaise: 42_288, gstPaise: 7_612 });
    expect(gstSplit(118_00, 1800)).toEqual({ taxablePaise: 100_00, gstPaise: 18_00 });
    expect(gstSplit(1000, 0)).toEqual({ taxablePaise: 1000, gstPaise: 0 });
    for (const t of [100, 101, 999, 149_900, 1_499_000]) { const s = gstSplit(t, 1800); expect(s.taxablePaise + s.gstPaise).toBe(t); }
  });

  it('values the unused part of a period by time left', () => {
    const start = new Date('2027-01-01T00:00:00Z'), end = new Date('2027-01-31T00:00:00Z');
    expect(unusedValue(3000, start, end, new Date('2027-01-16T00:00:00Z'))).toBe(1500);
    expect(unusedValue(3000, start, end, start)).toBe(3000);
    expect(unusedValue(3000, start, end, end)).toBe(0);
  });
});

describe('webhook signatures', () => {
  const secret = 'a-test-secret-of-length';
  it('accepts the hex HMAC of the exact body and nothing else', () => {
    const raw = '{"event":"payment.captured"}';
    expect(verifySignature(secret, raw, sign(secret, raw))).toBe(true);
    expect(verifySignature(secret, raw + ' ', sign(secret, raw))).toBe(false);
    expect(verifySignature('another-secret-0000', raw, sign(secret, raw))).toBe(false);
    expect(verifySignature(secret, raw, undefined)).toBe(false);
    expect(verifySignature(secret, raw, 'zz')).toBe(false);
  });

  it('reads Razorpay payment events and ignores the rest', () => {
    const body = { event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 49_900, currency: 'INR', method: 'upi' } } } };
    expect(parseWebhook(body, 'evt_1')).toEqual({ eventId: 'evt_1', type: 'payment.captured', providerOrderId: 'order_1', providerPaymentId: 'pay_1', amountPaise: 49_900, method: 'upi' });
    expect(parseWebhook(body, undefined)).toBeNull();
    expect(parseWebhook({ ...body, event: 'refund.processed' }, 'evt_2')).toBeNull();
    expect(parseWebhook({ event: 'payment.captured', payload: { payment: { entity: { ...body.payload.payment.entity, currency: 'USD' } } } }, 'evt_3')).toBeNull();
  });
});
