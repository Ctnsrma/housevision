import { ProblemError, notFound, unauthorized, getCorrelationId, CORRELATION_HEADER, type Role } from '@housevision/shared';

/** The parts of other services' answers this service reads (packages/contracts/openapi/design-svc.yaml, project-svc.yaml). */
export interface DesignHead { id: string; projectId: string; head: { revision: number } }
export interface DesignVersion { id: string; designId: string; number: number; revision: number; valid: boolean; hardViolations: number }
export interface Member { userId: string; role: Role }

export interface Upstream {
  design(designId: string, token: string): Promise<DesignHead>;
  version(designId: string, versionId: string, token: string): Promise<DesignVersion>;
  /** The project's members, to check reviewers and mentions. */
  members(projectId: string, token: string): Promise<Member[]>;
}

const unavailable = (detail: string) => new ProblemError(503, 'unavailable', 'Service unavailable', detail);

/**
 * Calls design-svc and project-svc with the caller's token, so each applies its own membership rules (ADR-003: no
 * service credentials). Approval depends on these answers, so every failure fails closed (HLD 6).
 */
export function createHttpUpstream(urls: { design: string; project: string }, timeoutMs: number, fetchImpl: typeof fetch = fetch): Upstream {
  async function get<T>(service: 'design' | 'project', path: string, token: string, missing: string): Promise<T> {
    let res: Response;
    try {
      const correlationId = getCorrelationId();
      res = await fetchImpl(urls[service].replace(/\/$/, '') + path, {
        headers: { authorization: `Bearer ${token}`, ...(correlationId ? { [CORRELATION_HEADER]: correlationId } : {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw unavailable(`${service} service is not available`);
    }
    if (res.status === 200) return (await res.json()) as T;
    if (res.status === 404) throw notFound(missing);
    if (res.status === 401) throw unauthorized();
    throw unavailable(`${service} service answered ${res.status}`);
  }
  const enc = encodeURIComponent;
  return {
    async design(id, token) {
      const d = await get<DesignHead>('design', `/v1/designs/${enc(id)}`, token, 'design not found');
      return { id: d.id, projectId: d.projectId, head: { revision: d.head.revision } };
    },
    async version(id, v, token) {
      const x = await get<DesignVersion>('design', `/v1/designs/${enc(id)}/versions/${enc(v)}`, token, 'design version not found');
      return { id: x.id, designId: x.designId, number: x.number, revision: x.revision, valid: x.valid, hardViolations: x.hardViolations };
    },
    async members(projectId, token) {
      const { items } = await get<{ items: Member[] }>('project', `/v1/projects/${enc(projectId)}/members`, token, 'project not found');
      return items.map(m => ({ userId: m.userId, role: m.role }));
    },
  };
}
