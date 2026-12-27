import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api';

export type Role = 'owner' | 'architect' | 'designer' | 'technician' | 'viewer';
export type ProjectStatus = 'draft' | 'requirements_complete' | 'designs_generated' | 'design_selected' | 'in_review' | 'approved';
export interface ProjectSummary {
  id: string; name: string; region: string; status: ProjectStatus; state: 'active' | 'archived' | 'trashed';
  myRole: Role; previewUrl: string | null; createdAt: string; updatedAt: string;
}
export interface Project extends ProjectSummary {
  ownerId: string; description: string | null;
  /** Read-only while the Owner's plan allows fewer active projects (FR-BIL-18). */
  limited?: boolean;
}
export interface Page<T> { items: T[]; nextCursor: string | null }

export const STATUS_LABEL: Record<ProjectStatus, string> = {
  draft: 'Draft', requirements_complete: 'Requirements complete', designs_generated: 'Designs ready',
  design_selected: 'Design selected', in_review: 'In review', approved: 'Approved',
};

/** ROLES.md Matrix 1b, mirrored for showing controls; the services enforce it. */
export const can = {
  editRequirements: (r: Role) => r === 'owner' || r === 'architect',
  editSite: (r: Role) => r === 'owner' || r === 'architect' || r === 'technician',
  generate: (r: Role) => r === 'owner' || r === 'architect',
  select: (r: Role) => r === 'owner',
};

export function useProjects(q: string) {
  return useQuery({
    queryKey: ['projects', q],
    queryFn: () => api<Page<ProjectSummary>>(`/v1/projects?limit=50${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  });
}

export function useProject(id: string) {
  return useQuery({ queryKey: ['project', id], queryFn: () => api<Project>(`/v1/projects/${id}`), enabled: id !== '' });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { input: { name: string; region: string; description?: string | null }; key: string }) =>
      api<Project>('/v1/projects', { method: 'POST', body: v.input, idempotencyKey: v.key }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects'] }),
  });
}

export interface Member { userId: string; displayName: string | null; role: Role; joinedAt: string; paused?: boolean }
/** Everyone on the project, to name comment authors and pick reviewers and mentions. */
export function useMembers(projectId: string) {
  return useQuery({
    queryKey: ['members', projectId], enabled: projectId !== '', staleTime: 60_000,
    queryFn: async () => (await api<{ items: Member[] }>(`/v1/projects/${projectId}/members`)).items,
  });
}
