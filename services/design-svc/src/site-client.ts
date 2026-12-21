import type { RequirementRules, Side, UnitRequirement } from '@housevision/design-engine';
import { ProblemError, notFound, unauthorized, conflict, getCorrelationId, CORRELATION_HEADER } from '@housevision/shared';

/** site-svc RequirementVersion (packages/contracts/openapi/site-svc.yaml), the parts design-svc reads. */
export interface RequirementVersion {
  id: string; projectId: string; version: number; complete: boolean; valid: boolean;
  document: UnitRequirement & { priorities: ('budget' | 'space' | 'light' | 'vastu')[]; vastu: boolean };
  check: { ruleSetVersion: string; rulesArePlaceholder: boolean };
}
export interface SiteProfile { northDeg: number; roadSides: Side[] }
export type RuleSetData = RequirementRules & { version: string; placeholder: boolean };

export interface SiteClient {
  /** A given version, or the latest complete one; 409 when there is none (FR-GEN-01). */
  requirement(projectId: string, versionId: string | undefined, token: string): Promise<RequirementVersion>;
  /** null when no site profile was entered. */
  site(projectId: string, token: string): Promise<SiteProfile | null>;
  ruleSet(version: string, token: string): Promise<RuleSetData>;
}

const unavailable = (detail: string) => new ProblemError(503, 'unavailable', 'Service unavailable', detail);

/** Calls site-svc with the caller's token, so site-svc applies its own membership rules. Rule sets are cached by version (HLD 3). */
export function createHttpSiteClient(baseUrl: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): SiteClient {
  const base = baseUrl.replace(/\/$/, '');
  const rules = new Map<string, RuleSetData>();
  async function get(path: string, token: string): Promise<Response> {
    try {
      const correlationId = getCorrelationId();
      return await fetchImpl(base + path, {
        headers: { authorization: `Bearer ${token}`, ...(correlationId ? { [CORRELATION_HEADER]: correlationId } : {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw unavailable('site service is not available');
    }
  }
  const fail = (res: Response): never => {
    if (res.status === 401) throw unauthorized();
    throw unavailable(`site service answered ${res.status}`);
  };
  const enc = encodeURIComponent;
  return {
    async requirement(projectId, versionId, token) {
      const res = await get(`/v1/projects/${enc(projectId)}/requirements/${versionId ? enc(versionId) : 'latest?complete=true'}`, token);
      if (res.status === 200) return (await res.json()) as RequirementVersion;
      if (res.status === 404) throw versionId ? notFound('requirement version not found') : conflict('complete the requirements before generating designs');
      return fail(res);
    },
    async site(projectId, token) {
      const res = await get(`/v1/projects/${enc(projectId)}/site`, token);
      if (res.status === 200) { const s = (await res.json()) as SiteProfile; return { northDeg: s.northDeg, roadSides: s.roadSides }; }
      if (res.status === 404) return null;
      return fail(res);
    },
    async ruleSet(version, token) {
      const hit = rules.get(version);
      if (hit) return hit;
      const res = await get(`/v1/rule-sets/${enc(version)}`, token);
      if (res.status === 200) { const r = (await res.json()) as RuleSetData; rules.set(version, r); return r; }
      if (res.status === 404) throw notFound('rule set not found');
      return fail(res);
    },
  };
}
