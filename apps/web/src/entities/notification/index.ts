import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api';

/** notification-svc (packages/contracts/openapi/notification-svc.yaml, ADR-029). */
export type NotificationType =
  | 'mention' | 'reply' | 'review_requested' | 'review_outcome' | 'designs_ready' | 'generation_failed' | 'project_archived' | 'project_deleted'
  | 'access_paused' | 'billing' | 'export_ready';
export interface Notification {
  id: string; type: NotificationType; projectId: string | null; title: string; body: string; link: string;
  count: number; read: boolean; createdAt: string; updatedAt: string;
}
export type EmailMode = 'instant' | 'digest' | 'off';
export interface TypePrefs { type: NotificationType; label: string; mandatory: boolean; inApp: boolean; email: EmailMode }
interface Page { items: Notification[]; nextCursor: string | null; unread: number }

export const UNREAD_KEY = ['notifications', 'unread'] as const;

/** FR-NOT-10. Kept current by the realtime push; the poll is the fallback when the socket is down. */
export function useUnreadCount(enabled = true) {
  return useQuery({
    queryKey: UNREAD_KEY,
    queryFn: () => api<{ unread: number }>('/v1/notifications/unread-count'),
    select: d => d.unread,
    enabled,
    refetchInterval: 60_000,
  });
}

export function useNotifications(unreadOnly = false) {
  return useInfiniteQuery({
    queryKey: ['notifications', 'list', unreadOnly],
    queryFn: ({ pageParam }) => api<Page>(`/v1/notifications?limit=20${unreadOnly ? '&unread=true' : ''}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '' as string,
    getNextPageParam: last => last.nextCursor ?? undefined,
  });
}

export function useNotificationActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  return {
    read: useMutation({ mutationFn: (id: string) => api<Notification>(`/v1/notifications/${id}/read`, { method: 'POST' }), onSuccess: done }),
    readAll: useMutation({ mutationFn: () => api<{ unread: number }>('/v1/notifications/read-all', { method: 'POST' }), onSuccess: done }),
  };
}

export function usePreferences() {
  return useQuery({ queryKey: ['notifications', 'preferences'], queryFn: () => api<{ types: TypePrefs[] }>('/v1/notifications/preferences') });
}

export function useSavePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (types: Partial<Record<NotificationType, { inApp?: boolean; email?: EmailMode }>>) =>
      api<{ types: TypePrefs[] }>('/v1/notifications/preferences', { method: 'PUT', body: { types } }),
    onSuccess: data => qc.setQueryData(['notifications', 'preferences'], data),
  });
}

/** FR-NOT-16: the link in an email; no sign-in needed. */
export const unsubscribe = (token: string) =>
  api<{ type: NotificationType; label: string; email: EmailMode }>(`/v1/notifications/unsubscribe?token=${encodeURIComponent(token)}`, { method: 'POST', auth: false });
