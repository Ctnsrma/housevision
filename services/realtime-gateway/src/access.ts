import { CORRELATION_HEADER, getCorrelationId, ProblemError, type MembershipClient, type Role } from '@housevision/shared';

export interface DesignAccess { projectId: string; role: Role }
/** Who may watch a design: anyone design-svc shows it to, with their project role (ADR-003: caller's token, no service credentials). */
export interface AccessClient { design(designId: string, token: string): Promise<DesignAccess> }

export function createHttpAccessClient(designUrl: string, membership: MembershipClient, timeoutMs: number, fetchImpl: typeof fetch = fetch): AccessClient {
  const base = designUrl.replace(/\/$/, '');
  return {
    async design(designId, token) {
      let res: Response;
      try {
        const correlationId = getCorrelationId();
        res = await fetchImpl(`${base}/v1/designs/${encodeURIComponent(designId)}`, {
          headers: { authorization: `Bearer ${token}`, ...(correlationId ? { [CORRELATION_HEADER]: correlationId } : {}) },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new ProblemError(503, 'unavailable', 'Service unavailable', 'design service is not available');
      }
      if (res.status === 404 || res.status === 403) throw new ProblemError(404, 'not-found', 'Not found', 'design not found');
      if (res.status === 401) throw new ProblemError(401, 'unauthorized', 'Unauthorized', 'invalid or expired access token');
      if (!res.ok) throw new ProblemError(503, 'unavailable', 'Service unavailable', 'design service is not available');
      const { projectId } = await res.json() as { projectId: string };
      const m = await membership.get(projectId, token);
      return { projectId, role: m.role };
    },
  };
}
