import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Layout } from '@housevision/design-engine';
import { api } from '../../shared/api';
import type { Page } from '../project';

export { FloorPlan } from './FloorPlan';

export interface Scores { budget: number; space: number; light: number; vastu?: number; composite: number }
export interface DesignSummary {
  id: string; projectId: string; designRequestId: string | null; reqVersionId: string; rank: number | null;
  focus: string | null; bestMatch: boolean; scores: Scores | null; totalArea: number; valid: boolean;
  outdated: boolean; selected: boolean; createdAt: string;
}
export interface Violation { code: string; severity: 'hard' | 'soft'; message: string; refs: string[] }
export interface Design extends DesignSummary {
  head: { revision: number; layout: Layout; validation: { valid: boolean; violations: Violation[] }; updatedAt: string };
  metrics: { totalArea: number; daylight: { summer: number; winter: number }; circulation: { score: number }; compactness: { score: number } };
}
export interface Explanation { message: string; reasons: { code: string; count: number; explanation: string }[] }
export interface DesignRequest {
  id: string; projectId: string; reqVersionId: string; seed: number; status: 'queued' | 'completed' | 'failed' | 'cancelled';
  assumptions: string[]; explanation: Explanation | null; failureReason: string | null; createdAt: string; finishedAt: string | null;
  progress: { generation: number; generations: number; percent: number; feasible: number } | null;
  designs: DesignSummary[];
}

export const FOCUS_LABEL: Record<string, string> = {
  'best-match': 'Best match', 'budget-focused': 'Budget-focused', 'space-focused': 'Space-focused',
  'light-focused': 'Light-focused', 'vastu-focused': 'Vastu-focused', alternative: 'Alternative',
};

/** The latest run, polled every 1.5 s while it is queued (FR-GEN-03; NFR-PERF-07 progress every ≤ 2 s). */
export function useLatestRun(projectId: string) {
  return useQuery({
    queryKey: ['runs', projectId],
    queryFn: async () => (await api<Page<DesignRequest>>(`/v1/projects/${projectId}/design-requests?limit=1`)).items[0] ?? null,
    refetchInterval: q => (q.state.data?.status === 'queued' ? 1500 : false),
  });
}

export function useProjectDesigns(projectId: string) {
  return useQuery({
    queryKey: ['designs', projectId],
    queryFn: () => api<{ items: DesignSummary[]; selectedDesignId: string | null }>(`/v1/projects/${projectId}/designs`),
  });
}

export function useDesign(designId: string) {
  return useQuery({ queryKey: ['design', designId], queryFn: () => api<Design>(`/v1/designs/${designId}`) });
}

export function useGenerate(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => api<DesignRequest>(`/v1/projects/${projectId}/design-requests`, { method: 'POST', body: {}, idempotencyKey: key }),
    onSuccess: run => qc.setQueryData(['runs', projectId], run),
  });
}

export function useCancelRun(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<DesignRequest>(`/v1/design-requests/${id}/cancel`, { method: 'POST' }),
    onSuccess: run => qc.setQueryData(['runs', projectId], run),
  });
}

export function useSelectDesign(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (designId: string) => api(`/v1/projects/${projectId}/selected-design`, { method: 'PUT', body: { designId } }),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['designs', projectId] }),
      qc.invalidateQueries({ queryKey: ['runs', projectId] }),
      qc.invalidateQueries({ queryKey: ['project', projectId] }),
    ]),
  });
}
