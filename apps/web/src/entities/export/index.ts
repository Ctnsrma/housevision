import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Layout } from '@housevision/design-engine';
import { api } from '../../shared/api';
import type { Role } from '../project';

/** export-worker (packages/contracts/openapi/export-worker.yaml, ADR-033). */
export type ExportFormat = 'pdf_plan' | 'svg_plan' | 'pdf_report' | 'xlsx' | 'dxf' | 'gltf' | 'json';
export interface ExportJob {
  id: string; projectId: string; designId: string; versionId: string; versionNumber: number; format: ExportFormat;
  options: { scale?: number; paper?: string }; status: 'queued' | 'ready' | 'failed' | 'deleted'; error: string | null;
  fileName: string | null; sizeBytes: number | null; watermarked: boolean; createdAt: string; readyAt: string | null;
  deleteAt: string | null; downloadUrl: string | null; linkExpiresAt: string | null;
}

export const FORMAT_LABEL: Record<ExportFormat, string> = {
  pdf_plan: 'Floor plans (PDF, to scale)', svg_plan: 'Floor plans (SVG)', pdf_report: 'Project report (PDF)',
  xlsx: 'Cost estimate (Excel)', dxf: 'Plans for CAD (DXF)', gltf: '3D model (glTF)', json: 'Complete design data (JSON)',
};
/** ROLES.md 4.3 (FR-EXP-25); the server checks again. */
export function formatsFor(role: Role): ExportFormat[] {
  if (role === 'viewer') return [];
  const all: ExportFormat[] = ['pdf_plan', 'svg_plan', 'pdf_report', 'xlsx', 'dxf', 'gltf'];
  return role === 'owner' ? [...all, 'json'] : all;
}

/** Poll while something is being made; exports take seconds (FR-EXP-20). */
const pollWhileQueued = (jobs: ExportJob[] | undefined) => (jobs?.some(j => j.status === 'queued') ? 1500 : false);

export const useExports = (projectId: string) => useQuery({
  queryKey: ['exports', projectId],
  queryFn: () => api<{ items: ExportJob[] }>(`/v1/exports?projectId=${projectId}`),
  refetchInterval: q => pollWhileQueued(q.state.data?.items),
});
export const useExport = (id: string | null) => useQuery({
  queryKey: ['export', id], enabled: !!id,
  queryFn: () => api<ExportJob>(`/v1/exports/${id}`),
  refetchInterval: q => pollWhileQueued(q.state.data ? [q.state.data] : undefined),
});
export function useRequestExport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { designId: string; versionId: string; format: ExportFormat; scale?: number; paper?: 'A4' | 'A3' }) =>
      api<ExportJob>('/v1/exports', { method: 'POST', body }),
    onSuccess: job => { void qc.invalidateQueries({ queryKey: ['exports', job.projectId] }); },
  });
}

// ---- share links (project-svc, FR-EXP-01..10) and the guest view (design-svc)
export interface Shows { model3d: boolean; plans2d: boolean; estimate: boolean; siteAnalysis: boolean }
export interface ShareLink {
  id: string; versionMode: 'latest_approved' | 'fixed'; versionId: string | null; shows: Shows;
  expiresAt: string | null; createdAt: string; viewCount: number;
  /** Only in the answer to creating it: the link cannot be shown again (FR-EXP-02). */
  token?: string;
}
export interface SharedDesign {
  projectName: string; region: string; shows: Shows; versionMode: 'latest_approved' | 'fixed';
  version: { number: number; label: string | null; approvedAt: string | null; createdAt: string } | null;
  layout: Layout | null;
}

export const shareUrl = (token: string) => `${window.location.origin}/s/${token}`;

export const useShareLinks = (projectId: string, enabled = true) => useQuery({
  queryKey: ['share-links', projectId], enabled,
  queryFn: () => api<{ items: ShareLink[] }>(`/v1/projects/${projectId}/share-links`),
});
export function useCreateShareLink(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { versionMode: 'latest_approved'; shows: Shows; expiresAt?: string | null }) =>
      api<ShareLink>(`/v1/projects/${projectId}/share-links`, { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['share-links', projectId] }),
  });
}
export function useRevokeShareLink(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/v1/share-links/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['share-links', projectId] }),
  });
}
export const useSharedDesign = (token: string) => useQuery({
  queryKey: ['shared', token], retry: false,
  queryFn: () => api<SharedDesign>(`/v1/shared/${encodeURIComponent(token)}/design`, { auth: false }),
});
