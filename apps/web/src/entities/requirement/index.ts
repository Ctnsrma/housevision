import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api';
import type { RequirementDocument } from './model';

export * from './model';

export interface RequirementIssue { code: string; severity: 'hard' | 'soft'; message: string; fields: string[]; suggestions: string[] }
export interface RequirementCheck {
  valid: boolean; issues: RequirementIssue[]; ruleSetVersion: string; rulesArePlaceholder: boolean;
  figures: { plotArea: number; buildableArea: number; builtUpPerFloor: number; far: number; maxFar: number; minCostPaise: number; unit: 'ft' | 'm' };
}
export interface RequirementVersion {
  id: string; projectId: string; version: number; complete: boolean; valid: boolean; createdBy: string; createdAt: string;
  document: RequirementDocument; check: RequirementCheck;
}

/** Latest saved version, or null when nothing was saved yet. */
export function useLatestRequirement(projectId: string) {
  return useQuery({
    queryKey: ['requirement', projectId],
    queryFn: async () => {
      try { return await api<RequirementVersion>(`/v1/projects/${projectId}/requirements/latest`); }
      catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; }
    },
  });
}

export function useSaveRequirement(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { document: RequirementDocument; complete: boolean; key: string }) =>
      api<RequirementVersion>(`/v1/projects/${projectId}/requirements`, { method: 'POST', body: { document: v.document, complete: v.complete }, idempotencyKey: v.key }),
    onSuccess: saved => {
      qc.setQueryData(['requirement', projectId], saved);
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
  });
}

export type Side = 'front' | 'rear' | 'left' | 'right';
export interface SiteProfile { northDeg: number; roadSides: Side[]; soilType?: string; advisory?: string }

export function useSite(projectId: string) {
  return useQuery({
    queryKey: ['site', projectId],
    queryFn: async () => {
      try { return await api<SiteProfile>(`/v1/projects/${projectId}/site`); }
      catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; }
    },
  });
}

export function useSaveSite(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { northDeg: number; roadSides: Side[] }) => api<SiteProfile>(`/v1/projects/${projectId}/site`, { method: 'PUT', body: v }),
    onSuccess: s => qc.setQueryData(['site', projectId], s),
  });
}
