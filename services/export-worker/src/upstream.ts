import type { Layout, ValidationResult } from '@housevision/design-engine';
import { ProblemError, notFound, unauthorized, getCorrelationId, CORRELATION_HEADER } from '@housevision/shared';
import type { EstimateData } from './render/index.js';

/** The parts of other services' answers this service reads (packages/contracts/openapi/*.yaml). */
export interface DesignInfo { id: string; projectId: string; reqVersionId: string | null }
export interface VersionInfo {
  id: string; designId: string; number: number; label: string | null; createdAt: string; approvedAt: string | null;
  layout: Layout; validation: ValidationResult;
}
export interface ProjectInfo { id: string; name: string; region: string }
export interface EstimateSummary { id: string; versionId: string | null; createdAt: string }

export interface Upstream {
  design(designId: string, token: string): Promise<DesignInfo>;
  version(designId: string, versionId: string, token: string): Promise<VersionInfo>;
  project(projectId: string, token: string): Promise<ProjectInfo>;
  /** null when there is none (404). */
  requirement(projectId: string, versionId: string, token: string): Promise<Record<string, unknown> | null>;
  site(projectId: string, token: string): Promise<Record<string, unknown> | null>;
  /** The newest estimate saved for this design version, or null. */
  estimate(projectId: string, designId: string, versionId: string, token: string): Promise<EstimateData | null>;
}

const unavailable = (detail: string) => new ProblemError(503, 'unavailable', 'Service unavailable', detail);
type Service = 'project' | 'site' | 'design' | 'estimation';

/** Calls the owning services with the caller's token, so each applies its own membership rules (ADR-003, ADR-033). */
export function createHttpUpstream(urls: Record<Service, string>, timeoutMs: number, fetchImpl: typeof fetch = fetch): Upstream {
  async function get<T>(service: Service, path: string, token: string, missing: string | null): Promise<T | null> {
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
    if (res.status === 404) { if (missing === null) return null; throw notFound(missing); }
    if (res.status === 401) throw unauthorized();
    throw unavailable(`${service} service answered ${res.status}`);
  }
  const must = async <T>(p: Promise<T | null>) => (await p) as T;
  const enc = encodeURIComponent;
  return {
    design: (id, t) => must(get('design', `/v1/designs/${enc(id)}`, t, 'design not found')),
    version: (id, v, t) => must(get('design', `/v1/designs/${enc(id)}/versions/${enc(v)}`, t, 'design version not found')),
    project: (p, t) => must(get('project', `/v1/projects/${enc(p)}`, t, 'project not found')),
    requirement: (p, v, t) => get('site', `/v1/projects/${enc(p)}/requirements/${enc(v)}`, t, null),
    site: (p, t) => get('site', `/v1/projects/${enc(p)}/site`, t, null),
    async estimate(p, d, v, t) {
      const list = await get<{ items: EstimateSummary[] }>('estimation', `/v1/projects/${enc(p)}/estimates?designId=${enc(d)}&limit=50`, t, null);
      const newest = list?.items.find(e => e.versionId === v); // newest first
      return newest ? get<EstimateData>('estimation', `/v1/estimates/${enc(newest.id)}`, t, null) : null;
    },
  };
}
