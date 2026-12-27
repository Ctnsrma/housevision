/** Client for project-svc membership checks, shared by the services that call it synchronously (ADR-011, ADR-014). */
import { ProblemError, notFound, unauthorized, forbidden, conflict } from './errors.js';
import { getCorrelationId, CORRELATION_HEADER } from './correlation.js';

export const ROLES = ['owner', 'architect', 'designer', 'technician', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/** project-svc GET /v1/projects/{id}/membership (packages/contracts/openapi/project-svc.yaml#Membership). */
export interface Membership {
  projectId: string; userId: string; role: Role;
  state: 'active' | 'archived' | 'trashed'; status: string; region: string;
  /** The Owner, whose plan sets the project's limits (FR-BIL-03). */
  ownerId?: string;
  /** Read-only while the Owner's plan allows fewer active projects (FR-BIL-18). */
  limited?: boolean;
}

/** The caller's access token is forwarded, so project-svc applies its own visibility rules (404 for non-members). */
export interface MembershipClient {
  get(projectId: string, bearerToken: string): Promise<Membership>;
}

const unavailable = (detail: string) => new ProblemError(503, 'unavailable', 'Service unavailable', detail);

export function createHttpMembershipClient(baseUrl: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): MembershipClient {
  const base = baseUrl.replace(/\/$/, '');
  return {
    async get(projectId, bearerToken) {
      let res: Response;
      try {
        const correlationId = getCorrelationId();
        res = await fetchImpl(`${base}/v1/projects/${encodeURIComponent(projectId)}/membership`, {
          headers: { authorization: `Bearer ${bearerToken}`, ...(correlationId ? { [CORRELATION_HEADER]: correlationId } : {}) },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw unavailable('project service is not available');
      }
      if (res.status === 200) return (await res.json()) as Membership;
      if (res.status === 404) throw notFound('project not found');
      if (res.status === 401) throw unauthorized();
      throw unavailable(`project service answered ${res.status}`);
    },
  };
}

/**
 * Who may do what (ROLES.md Matrix 1a, 2.2). A trashed project is only visible to its Owner and is read-only;
 * archived projects are read-only too (Matrix 3). An approved project must be reopened before inputs change (FR-PRJ-13).
 */
/** FR-BIL-18: the project is over its Owner's plan limit, so it can be viewed but not changed. */
export const limitedProject = () => new ProblemError(409, 'plan-limit', 'Plan limit reached',
  "this project is read-only: the Owner's plan allows fewer active projects. The Owner can upgrade, or archive another project");

export function authorize(m: Membership, opts: { roles?: readonly Role[]; writable?: boolean } = {}) {
  if (opts.roles && !opts.roles.includes(m.role)) throw forbidden('your project role does not allow this');
  if (opts.writable) {
    if (m.state !== 'active') throw conflict(`project is ${m.state}; restore it first`);
    if (m.status === 'approved') throw conflict('project is approved; reopen it before changing its inputs');
    if (m.limited) throw limitedProject();
  }
  return m;
}
