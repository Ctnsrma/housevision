import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Budget, EstimateInputs, EstimateResult, PriceCatalog, Range, Suggestions } from '@housevision/estimation';
import { api } from '../../shared/api';
import type { Page } from '../project';

/** estimation-svc (packages/contracts/openapi/estimation-svc.yaml). The cost itself is computed by @housevision/estimation. */
export interface EstimateContext {
  catalog: PriceCatalog; userPrices: Record<string, number>; inputs: EstimateInputs; budget: Budget | null;
  reqVersionId: string; suggestions: Suggestions; asOf: string;
}
export interface EstimateSummary {
  id: string; projectId: string; designId: string; versionId: string; catalogVersion: string; priceDate: string;
  total: Range; contingencyPct: number; stale: boolean; createdBy: string; createdAt: string;
}
export interface Estimate extends EstimateSummary { inputs: EstimateInputs; result: EstimateResult }
export interface UserPrice { itemId: string; pricePaise: number; note: string | null; setBy: string; setAt: string }

export const STAGE_LABEL: Record<string, string> = {
  foundation: 'Foundation', structure: 'Structure', masonry: 'Masonry', plastering: 'Plastering', flooring: 'Flooring',
  finishing: 'Painting and roof', doors_windows: 'Doors and windows', electrical_plumbing: 'Electrical and plumbing',
};

export function useEstimateContext(projectId: string, designId: string) {
  return useQuery({
    queryKey: ['estimate-context', projectId, designId],
    queryFn: () => api<EstimateContext>(`/v1/projects/${projectId}/estimates/context?designId=${designId}`),
    enabled: projectId !== '' && designId !== '',
    staleTime: 5 * 60_000, retry: false,
  });
}

export function useEstimates(projectId: string, designId: string) {
  return useQuery({
    queryKey: ['estimates', projectId, designId],
    queryFn: () => api<Page<EstimateSummary>>(`/v1/projects/${projectId}/estimates?designId=${designId}&limit=5`),
    enabled: projectId !== '',
  });
}

/** Every saved estimate of the project, newest first, to compare with (FR-EST-26). */
export function useProjectEstimates(projectId: string) {
  return useQuery({
    queryKey: ['estimates', projectId, 'all'],
    queryFn: () => api<Page<EstimateSummary>>(`/v1/projects/${projectId}/estimates?limit=50`),
    enabled: projectId !== '',
  });
}

export const useEstimate = (id: string) => useQuery({ queryKey: ['estimate', id], queryFn: () => api<Estimate>(`/v1/estimates/${id}`), enabled: id !== '' });

export const createEstimate = (projectId: string, body: { designId: string; versionId: string; contingencyPct: number }, key: string) =>
  api<Estimate>(`/v1/projects/${projectId}/estimates`, { method: 'POST', body, idempotencyKey: key });

/** FR-EST-10. Saving or removing a price changes the next estimate, so the context is reloaded. */
export function useSetPrice(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, pricePaise }: { itemId: string; pricePaise: number | null }) => pricePaise === null
      ? api(`/v1/projects/${projectId}/prices/${itemId}`, { method: 'DELETE' })
      : api<UserPrice>(`/v1/projects/${projectId}/prices/${itemId}`, { method: 'PUT', body: { pricePaise } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['estimate-context', projectId] }),
  });
}
