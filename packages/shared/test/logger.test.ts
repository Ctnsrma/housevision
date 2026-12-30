import { describe, it, expect } from 'vitest';
import { Writable } from 'node:stream';
import { createLogger, sanitize, maskString, withCorrelation, getCorrelationId } from '../src';

function capture() {
  const lines: any[] = [];
  const destination = new Writable({ write(chunk, _e, cb) { lines.push(JSON.parse(chunk.toString())); cb(); } });
  return { lines, destination };
}

describe('logger', () => {
  it('writes JSON with service, level, time and correlationId', () => {
    const { lines, destination } = capture();
    const log = createLogger({ service: 'test-svc', destination });
    withCorrelation('corr-1', () => log.info({ projectId: 'p1' }, 'hello'));
    expect(lines[0]).toMatchObject({ service: 'test-svc', level: 'info', msg: 'hello', projectId: 'p1', correlationId: 'corr-1' });
    expect(lines[0].time).toMatch(/Z$/);
  });
  it('never logs passwords or tokens and masks emails/phones (NFR-PRIV-05)', () => {
    const { lines, destination } = capture();
    const log = createLogger({ service: 's', destination });
    log.info({ body: { email: 'chetan@example.com', password: 'hunter2', phone: '+91 98765 43210' }, headers: { authorization: 'Bearer abc' }, refreshToken: 'r' }, 'login by chetan@example.com');
    const s = JSON.stringify(lines[0]);
    for (const leak of ['hunter2', 'Bearer abc', '"r"', 'chetan@example.com', '98765 43210']) expect(s).not.toContain(leak);
    expect(lines[0].body.email).toBe('c***@example.com');
    expect(lines[0].body.phone).toBe('***3210');
    expect(lines[0].msg).toBe('login by c***@example.com');
  });
  it('logs errors with their type, masked message and own fields', () => {
    const { lines, destination } = capture();
    const log = createLogger({ service: 's', destination });
    class ProblemError extends Error { constructor(m: string, public status: number, public apiKey: string) { super(m); } }
    log.warn({ err: new ProblemError('no account for ann@example.com', 404, 'k-1') }, 'failed');
    expect(lines[0].err).toMatchObject({ type: 'ProblemError', message: 'no account for a***@example.com', status: 404, apiKey: '[REDACTED]' });
    expect(lines[0].err.stack).toContain('no account for a***@example.com');
    expect(lines[0].err).not.toHaveProperty('name'); // only when it says more than the type
  });
  it('logs a DOMException, such as a fetch timeout, without throwing (ADR-035)', () => {
    // Its name, message and code are enumerable getters that throw on anything but a real instance.
    const { lines, destination } = capture();
    const log = createLogger({ service: 's', destination });
    expect(() => log.warn({ err: new DOMException('The operation was aborted due to timeout', 'TimeoutError') }, 'timed out')).not.toThrow();
    expect(lines[0].err).toMatchObject({ type: 'DOMException', name: 'TimeoutError', message: 'The operation was aborted due to timeout' });
  });
});

describe('sanitize/mask', () => {
  it('keeps ordinary values, uuids, ISO dates and paise amounts', () => {
    const v = { id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301', at: '2026-12-20T10:00:00Z', amountPaise: 2500000000, n: 3 };
    expect(sanitize(v)).toEqual(v);
  });
  it('masks numbers that look like phones only', () => {
    expect(maskString('call 9876543210 now')).toBe('call ***3210 now');
    expect(maskString('order 12345')).toBe('order 12345');
  });
});

describe('correlation', () => {
  it('generates an id when none given and scopes it to the async context', async () => {
    await withCorrelation(undefined, async () => {
      const id = getCorrelationId();
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      await new Promise(r => setTimeout(r, 1));
      expect(getCorrelationId()).toBe(id);
    });
    expect(getCorrelationId()).toBeUndefined();
  });
});
