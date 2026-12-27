import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PriceCatalog } from '@housevision/estimation';
import { api } from '../../shared/api';
import type { Page } from '../project';

/**
 * Admin console data (ADR-023). Changes go to the owning services: rules to site-svc, prices to estimation-svc,
 * accounts to identity-svc. admin-bff serves the audit log and the overview.
 */
export type Area = 'content' | 'users' | 'billing';
export const PLATFORM_ROLES = ['support', 'content_admin', 'finance', 'super_admin'] as const;
export const ROLE_LABEL: Record<string, string> = {
  user: 'User', support: 'Support', content_admin: 'Content Admin', finance: 'Finance', super_admin: 'Super Admin',
};

/** Mirrors admin-bff's areasFor (ROLES Matrix 4). The services decide; this only chooses what to show. */
export function adminAccess(roles: string[] = []) {
  const has = (...r: string[]) => r.some(x => roles.includes(x));
  return {
    any: has(...PLATFORM_ROLES),
    content: has('content_admin', 'super_admin'),
    users: has('support', 'super_admin'),
    roles: has('super_admin'),
    audit: has('support', 'content_admin', 'finance', 'super_admin'),
    billing: has('support', 'finance', 'super_admin'),
  };
}

export interface RuleSetSummary { version: string; region: string; revision: number; placeholder: boolean; source: string; createdAt: string; createdBy: string | null }
export interface CatalogSummary { version: string; region: string; priceDate: string; placeholder: boolean; source: string; createdAt: string; createdBy: string | null }
export type SoilType = 'sandy' | 'clayey' | 'silty' | 'gravelly' | 'rocky' | 'expansive' | 'unknown';
export interface RuleValues {
  setbacks: { front: number; rear: number; left: number; right: number };
  maxFar: number;
  minRoomArea: Record<string, number>;
  circulationFactor: number;
  parkingSlotArea: number;
  minCostPerSqftPaise: Record<string, number>;
  interiorsFactor: number;
  seismicZone: 'II' | 'III' | 'IV' | 'V';
  soilDefaults: { soilType: SoilType; sbcKnPerM2ByType: Record<SoilType, number>; groundwaterDepthM: number };
}
export interface RuleSet extends RuleValues { version: string; region: string; placeholder: boolean; source: string }
export interface RuleSetInput extends RuleValues { region: string; source: string; placeholder: boolean; reason?: string }
export type CatalogInput = Omit<PriceCatalog, 'version'> & { reason?: string };

export interface AuditEntry {
  id: string; at: string; producer: string; action: string; area: Area;
  actor: { id: string; name: string | null; email: string | null };
  target: { type: string; id: string; label: string | null };
  summary: string; reason: string | null;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null;
}
type Section<T> = { items: T[] } | { unavailable: true };
export interface Overview {
  roles: string[]; areas: Area[];
  ruleSets?: Section<RuleSetSummary & { revisions: number }>;
  catalogs?: Section<CatalogSummary & { revisions: number }>;
  recent?: Section<AuditEntry>;
}
export interface AdminUser {
  id: string; name: string; email: string; accountType: string; roles: string[]; emailVerified: boolean;
  status: 'active' | 'deactivated' | 'locked'; twoFactor: boolean; createdAt: string; lastActiveAt: string | null;
}

export const useOverview = () => useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api<Overview>('/v1/admin/overview') });

export function useAudit(area?: Area) {
  return useInfiniteQuery({
    queryKey: ['admin', 'audit', area ?? 'all'],
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ limit: '20' });
      if (area) q.set('area', area);
      if (pageParam) q.set('cursor', pageParam);
      return api<Page<AuditEntry>>(`/v1/admin/audit?${q}`);
    },
    initialPageParam: '',
    getNextPageParam: last => last.nextCursor ?? undefined,
  });
}

export const useRuleSets = () => useQuery({ queryKey: ['admin', 'rule-sets'], queryFn: async () => (await api<{ items: RuleSetSummary[] }>('/v1/rule-sets')).items });
export const useRuleSet = (version: string) =>
  useQuery({ queryKey: ['rule-set', version], queryFn: () => api<RuleSet>(`/v1/rule-sets/${version}`), enabled: version !== '', staleTime: Infinity });
export const useCatalogs = () => useQuery({ queryKey: ['admin', 'catalogs'], queryFn: async () => (await api<{ items: CatalogSummary[] }>('/v1/price-catalogs')).items });
export const useCatalog = (version: string) =>
  useQuery({ queryKey: ['catalog', version], queryFn: () => api<PriceCatalog>(`/v1/price-catalogs/${version}`), enabled: version !== '', staleTime: Infinity });

/** After any admin change: the lists, the overview and the log all moved. */
export function useAdminRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['admin'] });
}

export const publishRuleSet = (input: RuleSetInput) => api<RuleSet>('/v1/rule-sets', { method: 'POST', body: input });
export const publishCatalog = (input: CatalogInput) => api<PriceCatalog>('/v1/price-catalogs', { method: 'POST', body: input });
export const searchUsers = async (q: string) => (await api<{ items: AdminUser[] }>(`/v1/admin/users?q=${encodeURIComponent(q)}`)).items;
export const setActive = (id: string, active: boolean, reason?: string) =>
  api<void>(`/v1/admin/users/${id}/${active ? 'reactivate' : 'deactivate'}`, { method: 'POST', body: reason ? { reason } : {} });
export const setRoles = (id: string, roles: string[], reason?: string) =>
  api<AdminUser>(`/v1/admin/users/${id}/roles`, { method: 'PUT', body: { roles, ...(reason ? { reason } : {}) } });
