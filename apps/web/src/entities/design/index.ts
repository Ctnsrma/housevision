import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Command, EvaluationContext, Layout, ValidationResult } from '@housevision/design-engine';
import { api } from '../../shared/api';
import type { Page } from '../project';

export { FILL, FloorPlan, itemNames, labelSize, openingLine, roomLabel } from './FloorPlan';
export { ItemShape, NoteShape, type Highlight } from './symbols';

export interface Scores { budget: number; space: number; light: number; vastu?: number; composite: number }
export interface DesignSummary {
  id: string; projectId: string; designRequestId: string | null; reqVersionId: string; rank: number | null;
  focus: string | null; bestMatch: boolean; scores: Scores | null; totalArea: number; valid: boolean;
  outdated: boolean; selected: boolean; createdAt: string;
}
export interface Violation { code: string; severity: 'hard' | 'soft'; message: string; refs: string[] }
export interface Design extends DesignSummary {
  head: { revision: number; layout: Layout; validation: { valid: boolean; violations: Violation[] }; updatedAt: string };
  /** What the design is judged by; the editor evaluates with the same engine and inputs. */
  context: EvaluationContext;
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

export const getDesign = (designId: string) => api<Design>(`/v1/designs/${designId}`);
export function useDesign(designId: string) {
  return useQuery({ queryKey: ['design', designId], queryFn: () => getDesign(designId) });
}

/** The one edit path (ADR-012): a command against the revision it was made on. */
export const sendCommand = (designId: string, baseRevision: number, command: Command, clientId?: string) =>
  api<{ revision: number; inverse: Command; validation: ValidationResult; scores: Scores; totalArea: number; versionSaved?: { id: string; number: number }; rebased?: boolean }>(
    `/v1/designs/${designId}/commands`, { method: 'POST', body: clientId ? { baseRevision, command, clientId } : { baseRevision, command } });

/** The newest saved version, or undefined; `revision` is the working-layout revision it was taken at. */
export const latestVersion = async (designId: string) =>
  (await api<Page<{ id: string; number: number; revision?: number }>>(`/v1/designs/${designId}/versions?limit=1`)).items[0];

export interface VersionSummary {
  id: string; designId: string; number: number; label: string | null; valid: boolean; hardViolations: number;
  source: 'generated' | 'saved'; revision: number; createdBy: string | null; createdAt: string;
  /** Set once every reviewer approved this version (FR-COL-30). */
  approvedAt?: string | null;
}
export interface Version extends VersionSummary { layout: Layout; validation: ValidationResult }
/** Newest first (FR-EDT-44). */
export function useVersions(designId: string) {
  return useQuery({ queryKey: ['versions', designId], queryFn: () => api<Page<VersionSummary>>(`/v1/designs/${designId}/versions?limit=100`) });
}
/** A version never changes, so it is fetched once. */
export function useVersion(designId: string, versionId: string | null) {
  return useQuery({
    queryKey: ['version', designId, versionId], enabled: !!versionId, staleTime: Infinity,
    queryFn: () => api<Version>(`/v1/designs/${designId}/versions/${versionId}`),
  });
}
export const saveVersion = (designId: string, label: string, key: string) =>
  api<{ id: string; number: number; label: string | null }>(`/v1/designs/${designId}/versions`, { method: 'POST', body: label ? { label } : {}, idempotencyKey: key });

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
