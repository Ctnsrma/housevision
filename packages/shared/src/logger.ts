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
  if (value instanceof Error) {
    // Stay an instance of the same class: pino's error serializer, which runs after this, names the type from it.
    const copy = Object.create(Object.getPrototypeOf(value)) as Error;
    Object.defineProperties(copy, {
      message: { value: maskString(value.message), enumerable: false, writable: true, configurable: true },
      stack: { value: value.stack === undefined ? undefined : maskString(value.stack), enumerable: false, writable: true, configurable: true },
    });
    if (value.cause !== undefined) copy.cause = sanitize(value.cause, depth + 1);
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
