import type { Layout } from '@housevision/design-engine';
import type { Foundation, SeismicZone } from '@housevision/estimation';
import { ProblemError, notFound, unauthorized, getCorrelationId, CORRELATION_HEADER } from '@housevision/shared';

/** The parts of other services' answers this service reads (packages/contracts/openapi/design-svc.yaml, site-svc.yaml). */
export interface DesignHead { id: string; projectId: string; reqVersionId: string; head: { revision: number; layout: Layout } }
export interface DesignVersion { id: string; designId: string; number: number; revision?: number; layout: Layout }
export interface RequirementVersion {
  id: string; projectId: string;
  document: { floors: number; constructionType: string; budgetPaise: number; budgetIncludesInteriors: boolean };
}
interface Sourced<T> { value: T; assumed: boolean }
export interface FoundationSuggestion {
  foundation: Foundation; seismicZone: SeismicZone; disclaimer: string;
  inputs: { soil: { soilType: Sourced<string>; sbcKnPerM2: Sourced<number>; groundwaterDepthM: Sourced<number> } };
}

export interface Upstream {
  design(designId: string, token: string): Promise<DesignHead>;
  version(designId: string, versionId: string, token: string): Promise<DesignVersion>;
  requirement(projectId: string, versionId: string, token: string): Promise<RequirementVersion>;
  foundation(projectId: string, floors: number, constructionType: string, token: string): Promise<FoundationSuggestion>;
}

const unavailable = (detail: string) => new ProblemError(503, 'unavailable', 'Service unavailable', detail);

/** Calls design-svc and site-svc with the caller's token, so each applies its own membership rules (ADR-003: no service credentials). */
export function createHttpUpstream(urls: { design: string; site: string }, timeoutMs: number, fetchImpl: typeof fetch = fetch): Upstream {
  async function get<T>(service: 'design' | 'site', path: string, token: string, missing: string): Promise<T> {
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
    if (res.status === 422) {
      const p = (await res.json().catch(() => ({}))) as { detail?: string };
      throw new ProblemError(409, 'conflict', 'Conflict', p.detail ?? `${service} service cannot answer yet`);
    }
    throw unavailable(`${service} service answered ${res.status}`);
  }
  const enc = encodeURIComponent;
  return {
    design: (id, token) => get('design', `/v1/designs/${enc(id)}`, token, 'design not found'),
    version: (id, v, token) => get('design', `/v1/designs/${enc(id)}/versions/${enc(v)}`, token, 'design version not found'),
    requirement: (p, v, token) => get('site', `/v1/projects/${enc(p)}/requirements/${enc(v)}`, token, 'requirement version not found'),
    foundation: (p, floors, ct, token) =>
      get('site', `/v1/projects/${enc(p)}/site/foundation-suggestion?floors=${floors}&constructionType=${enc(ct)}`, token, 'project not found'),
  };
}
