import type { ZodError } from 'zod';

/** RFC 7807 problem details (HLD 4). */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  correlationId?: string;
  errors?: { path: string; message: string }[];
}

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';
const BASE = 'https://housevision.dev/problems/';

export class ProblemError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly title: string,
    detail?: string,
    public readonly errors?: { path: string; message: string }[],
  ) {
    super(detail ?? title);
    this.name = 'ProblemError';
  }
  toProblem(extra: { instance?: string; correlationId?: string } = {}): Problem {
    return {
      type: BASE + this.code, title: this.title, status: this.status,
      ...(this.message !== this.title ? { detail: this.message } : {}),
      ...(this.errors?.length ? { errors: this.errors } : {}),
      ...extra,
    };
  }
}

export const badRequest = (detail?: string) => new ProblemError(400, 'bad-request', 'Bad request', detail);
export const unauthorized = (detail?: string) => new ProblemError(401, 'unauthorized', 'Authentication required', detail);
export const forbidden = (detail?: string) => new ProblemError(403, 'forbidden', 'Not allowed', detail);
export const notFound = (detail?: string) => new ProblemError(404, 'not-found', 'Not found', detail);
export const conflict = (detail?: string) => new ProblemError(409, 'conflict', 'Conflict', detail);
export const tooManyRequests = (detail?: string) => new ProblemError(429, 'rate-limited', 'Too many requests', detail);
export const validationFailed = (errors: { path: string; message: string }[], detail?: string) =>
  new ProblemError(422, 'validation', 'Validation failed', detail, errors);
export const fromZod = (e: ZodError) =>
  validationFailed(e.issues.map(i => ({ path: '/' + i.path.join('/'), message: i.message })));

/** Map any thrown value to a Problem. Unknown errors become a generic 500 that leaks nothing. */
export function toProblem(err: unknown, extra: { instance?: string; correlationId?: string } = {}): Problem {
  if (err instanceof ProblemError) return err.toProblem(extra);
  return { type: BASE + 'internal', title: 'Internal error', status: 500, ...extra };
}
