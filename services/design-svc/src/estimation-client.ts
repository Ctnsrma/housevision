import { getCorrelationId, CORRELATION_HEADER, type Logger } from '@housevision/shared';

/**
 * estimation-svc CostModel (packages/contracts/openapi/estimation-svc.yaml). design-svc does not price anything; it
 * passes the model through to the generation job, so only the parts it reads are typed.
 */
export interface CostModel {
  catalog: { version: string; placeholder?: boolean } & Record<string, unknown>;
  userPrices: Record<string, number>;
  inputs: Record<string, unknown>;
  budget: { budgetPaise: number; includesInteriors: boolean } | null;
  reqVersionId: string;
  contingencyPct: number;
}

export interface EstimationClient {
  /** FR-EST-28. null when estimation-svc cannot give one: generation then scores budget by wall length. */
  costModel(projectId: string, reqVersionId: string, floors: number, token: string): Promise<CostModel | null>;
}

/**
 * Calls estimation-svc with the caller's token. A missing cost model must not stop a generation (CLAUDE.md: side
 * effects never fail a user action), so every failure is logged and answered with null.
 */
export function createHttpEstimationClient(baseUrl: string, timeoutMs: number, logger: Logger, fetchImpl: typeof fetch = fetch): EstimationClient {
  const base = baseUrl.replace(/\/$/, '');
  return {
    async costModel(projectId, reqVersionId, floors, token) {
      const q = new URLSearchParams({ reqVersionId, floors: String(Math.min(4, Math.max(1, floors))) });
      try {
        const correlationId = getCorrelationId();
        const res = await fetchImpl(`${base}/v1/projects/${encodeURIComponent(projectId)}/cost-model?${q}`, {
          headers: { authorization: `Bearer ${token}`, ...(correlationId ? { [CORRELATION_HEADER]: correlationId } : {}) },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.status !== 200) { logger.warn({ status: res.status, projectId }, 'no cost model; budget is scored by wall length'); return null; }
        const m = (await res.json()) as CostModel;
        if (typeof m?.catalog?.version !== 'string' || typeof m.contingencyPct !== 'number') { logger.warn({ projectId }, 'cost model is malformed; ignored'); return null; }
        return m;
      } catch (err) {
        logger.warn({ err, projectId }, 'estimation service not available; budget is scored by wall length');
        return null;
      }
    },
  };
}
