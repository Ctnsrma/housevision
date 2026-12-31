/** RFC 7807 problem from any service (HLD 4), as a throwable. */
export interface Problem {
  type?: string; title: string; status: number; detail?: string; correlationId?: string;
  errors?: { path: string; message: string }[];
  /** Seconds, from a 429's or 503's Retry-After header. */
  retryAfter?: number;
}

export class ApiError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.detail ?? problem.title);
    this.name = 'ApiError';
  }
  get status() { return this.problem.status; }
  /** Field errors keyed by JSON pointer, e.g. '/rooms/bedrooms'. */
  get fieldErrors(): Record<string, string> {
    return Object.fromEntries((this.problem.errors ?? []).map(e => [e.path, e.message]));
  }
}

export async function toApiError(res: Response): Promise<ApiError> {
  let body: Partial<Problem> = {};
  try { body = (await res.json()) as Partial<Problem>; } catch { /* not JSON */ }
  const retryAfter = Number(res.headers?.get?.('retry-after'));
  return new ApiError({ title: body.title ?? res.statusText ?? 'Request failed', status: res.status, ...body,
    ...(retryAfter > 0 ? { retryAfter } : {}) } as Problem);
}

/** A sentence for the user; the correlation id helps support find the logs. */
export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return 'Cannot reach HouseVision. Check your connection and try again.';
    // A plan's daily allowance (FR-GEN-06) says what it is; the gateway's rate limit does not need explaining.
    if (e.status === 429) return e.problem.detail?.includes('plan') ? e.problem.detail : 'Too many attempts. Please wait a moment and try again.';
    if (e.status >= 500) return `Something went wrong on our side.${e.problem.correlationId ? ` Reference: ${e.problem.correlationId}` : ''}`;
    return e.problem.detail ?? e.problem.title;
  }
  return 'Something went wrong. Please try again.';
}
