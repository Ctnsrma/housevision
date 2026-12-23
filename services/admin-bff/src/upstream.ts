import { getCorrelationId, CORRELATION_HEADER } from '@housevision/shared';

export interface RuleSetSummary { version: string; region: string; revision: number; placeholder: boolean; source: string; createdAt: string; createdBy: string | null }
export interface CatalogSummary { version: string; region: string; priceDate: string; placeholder: boolean; source: string; createdAt: string; createdBy?: string | null }

/** What the overview reads from the owning services (packages/contracts/openapi/site-svc.yaml, estimation-svc.yaml). */
export interface Upstream {
  ruleSets(token: string): Promise<RuleSetSummary[]>;
  catalogs(token: string): Promise<CatalogSummary[]>;
}

export class UpstreamError extends Error {}

/** Calls site-svc and estimation-svc with the admin's own token, so each applies its own rules (ADR-003). */
export function createHttpUpstream(urls: { site: string; estimation: string }, timeoutMs: number, fetchImpl: typeof fetch = fetch): Upstream {
  async function items<T>(base: string, path: string, token: string): Promise<T[]> {
    const correlationId = getCorrelationId();
    let res: Response;
    try {
      res = await fetchImpl(base.replace(/\/$/, '') + path, {
        headers: { authorization: `Bearer ${token}`, ...(correlationId ? { [CORRELATION_HEADER]: correlationId } : {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new UpstreamError(`${path}: ${(err as Error).message}`);
    }
    if (res.status !== 200) throw new UpstreamError(`${path}: ${res.status}`);
    return ((await res.json()) as { items: T[] }).items;
  }
  return {
    ruleSets: token => items<RuleSetSummary>(urls.site, '/v1/rule-sets', token),
    catalogs: token => items<CatalogSummary>(urls.estimation, '/v1/price-catalogs', token),
  };
}

/** The newest revision per region, most general region first. */
export function latestPerRegion<T extends { region: string; version: string; createdAt: string }>(items: T[]): (T & { revisions: number })[] {
  const by = new Map<string, T[]>();
  for (const i of items) by.set(i.region, [...(by.get(i.region) ?? []), i]);
  return [...by.entries()]
    .sort(([a], [b]) => a.split('-').length - b.split('-').length || a.localeCompare(b))
    .map(([, list]) => {
      const newest = list.reduce((x, y) => (Number(y.version.split('@')[1]) > Number(x.version.split('@')[1]) ? y : x));
      return { ...newest, revisions: list.length };
    });
}
