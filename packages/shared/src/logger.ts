import { pino, type Logger, type DestinationStream } from 'pino';
import { getCorrelationId } from './correlation.js';

export type { Logger };

// NFR-PRIV-05: never log passwords or tokens; mask emails and phone numbers.
const SECRET_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|otp|signature/i;
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const PHONE = /(?<![\w-])\+?\d[\d -]{8,}\d(?![\w-])/g;

export function maskString(s: string): string {
  return s.replace(EMAIL, '$1***@$2').replace(PHONE, m => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 10 ? '***' + digits.slice(-4) : m;
  });
}

/** Deep copy with secret keys removed and personal data masked. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[DEPTH]';
  if (typeof value === 'string') return maskString(value);
  if (Array.isArray(value)) return value.map(v => sanitize(v, depth + 1));
  if (value instanceof Error || (typeof DOMException !== 'undefined' && value instanceof DOMException)) {
    // A plain Error, never an object built on the original's prototype: DOMException (a fetch timeout) has getters that
    // throw on anything but a real instance, and pino's serializer reads every enumerable property (ADR-035). The
    // original's constructor goes along as an own property, because the serializer names the type from it.
    const e = value as Error;
    const copy = new Error(maskString(e.message));
    const hidden = (v: unknown) => ({ value: v, enumerable: false, writable: true, configurable: true });
    Object.defineProperties(copy, {
      // Shown when it says more than the type, as a DOMException's does (TimeoutError, AbortError).
      name: { ...hidden(e.name), enumerable: e.name !== e.constructor?.name && e.name !== 'Error' },
      constructor: hidden(e.constructor),
      stack: hidden(e.stack === undefined ? undefined : maskString(e.stack)),
    });
    for (const [k, v] of Object.entries(e)) (copy as unknown as Record<string, unknown>)[k] = SECRET_KEY.test(k) ? '[REDACTED]' : sanitize(v, depth + 1);
    if (e.cause !== undefined) copy.cause = sanitize(e.cause, depth + 1);
    return copy;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[REDACTED]' : sanitize(v, depth + 1);
    return out;
  }
  return value;
}

/** Structured JSON logger; every line carries service and the current correlationId. */
export function createLogger(opts: { service: string; level?: string; destination?: DestinationStream }): Logger {
  return pino({
    level: opts.level ?? process.env.LOG_LEVEL ?? 'info',
    base: { service: opts.service },
    timestamp: pino.stdTimeFunctions.isoTime,
    messageKey: 'msg',
    formatters: {
      level: label => ({ level: label }),
      log: obj => sanitize(obj) as Record<string, unknown>,
    },
    mixin: () => { const c = getCorrelationId(); return c ? { correlationId: c } : {}; },
    hooks: {
      logMethod(args, method) {
        method.apply(this, args.map(a => (typeof a === 'string' ? maskString(a) : a)) as Parameters<typeof method>);
      },
    },
  }, opts.destination);
}
