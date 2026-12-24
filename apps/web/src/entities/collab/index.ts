import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Layout } from '@housevision/design-engine';
import { api } from '../../shared/api';
import { openingLine } from '../design';

/** collab-svc (packages/contracts/openapi/collab-svc.yaml, ADR-027). */
export interface Anchor { floor: number; x: number; y: number; elementId?: string; view?: 'plan' | '3d' }
export interface Comment { id: string; authorId: string; body: string; mentions: string[]; createdAt: string }
export interface Thread {
  id: string; projectId: string; designId: string; anchor: Anchor; status: 'open' | 'resolved';
  createdBy: string; createdAt: string; resolvedBy: string | null; resolvedAt: string | null; lastActivityAt: string; comments: Comment[];
}
export type ReviewStatus = 'open' | 'approved' | 'changes_requested' | 'superseded' | 'cancelled';
export interface Decision { id: string; reviewerId: string; versionId: string; decision: 'approve' | 'request_changes'; comment: string | null; createdAt: string }
export interface Review {
  id: string; projectId: string; designId: string; versionId: string; status: ReviewStatus;
  reviewers: { userId: string; decision: 'pending' | 'approve' | 'request_changes' }[]; decisions: Decision[];
  submittedBy: string; submittedAt: string; closedAt: string | null; closedReason: string | null;
}
export interface ThreadFilter { status?: 'open' | 'resolved'; author?: string; floor?: number }

const query = (o: Record<string, string | number | undefined>) =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

export function useThreads(projectId: string, designId: string, f: ThreadFilter) {
  return useQuery({
    queryKey: ['threads', projectId, designId, f],
    queryFn: () => api<{ items: Thread[] }>(`/v1/projects/${projectId}/threads?${query({ designId, ...f })}`),
  });
}

export function useThreadActions(projectId: string) {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['threads', projectId] });
  return {
    create: useMutation({
      mutationFn: (v: { input: { designId: string; anchor: Anchor; body: string; mentions: string[] }; key: string }) =>
        api<Thread>(`/v1/projects/${projectId}/threads`, { method: 'POST', body: v.input, idempotencyKey: v.key }),
      onSuccess: done,
    }),
    reply: useMutation({
      mutationFn: (v: { threadId: string; body: string; mentions: string[] }) =>
        api<Thread>(`/v1/threads/${v.threadId}/comments`, { method: 'POST', body: { body: v.body, mentions: v.mentions } }),
      onSuccess: done,
    }),
    setStatus: useMutation({
      mutationFn: (v: { threadId: string; to: 'resolve' | 'reopen' }) => api<Thread>(`/v1/threads/${v.threadId}/${v.to}`, { method: 'POST' }),
      onSuccess: done,
    }),
  };
}

/** Newest first. */
export function useReviews(projectId: string, designId: string) {
  return useQuery({
    queryKey: ['reviews', projectId, designId],
    queryFn: () => api<{ items: Review[] }>(`/v1/projects/${projectId}/reviews?designId=${designId}`),
  });
}

export function useReviewActions(projectId: string, designId: string) {
  const qc = useQueryClient();
  const done = () => Promise.all([
    qc.invalidateQueries({ queryKey: ['reviews', projectId] }),
    qc.invalidateQueries({ queryKey: ['versions', designId] }),
    // Project status follows review events, which arrive a moment later (ADR-027).
    qc.invalidateQueries({ queryKey: ['project', projectId] }),
  ]);
  return {
    submit: useMutation({
      mutationFn: (v: { versionId: string; reviewers: string[]; key: string }) =>
        api<Review>(`/v1/projects/${projectId}/reviews`, { method: 'POST', body: { designId, versionId: v.versionId, reviewers: v.reviewers }, idempotencyKey: v.key }),
      onSuccess: done,
    }),
    decide: useMutation({
      mutationFn: (v: { reviewId: string; decision: 'approve' | 'request_changes'; comment?: string }) =>
        api<Review>(`/v1/reviews/${v.reviewId}/decisions`, { method: 'POST', body: v.comment ? { decision: v.decision, comment: v.comment } : { decision: v.decision } }),
      onSettled: done,
    }),
    cancel: useMutation({
      mutationFn: (reviewId: string) => api<Review>(`/v1/reviews/${reviewId}/cancel`, { method: 'POST' }),
      onSuccess: done,
    }),
  };
}

/**
 * Where a comment sits now (FR-COL-27): on its element if the element is still on that floor, wherever it has moved;
 * otherwise at the stored point, marked removed.
 */
export function anchorPoint(layout: Layout, a: Anchor): { x: number; y: number; removed: boolean } {
  const f = layout.floors.find(x => x.level === a.floor);
  if (!a.elementId || !f) return { x: a.x, y: a.y, removed: !!a.elementId };
  const at = elementCentre(f, a.elementId);
  return at ? { ...at, removed: false } : { x: a.x, y: a.y, removed: true };
}

export function elementCentre(f: Layout['floors'][number], id: string): { x: number; y: number } | undefined {
  const r = f.rooms.find(x => x.id === id);
  if (r) return { x: r.x + r.w / 2, y: r.y + r.d / 2 };
  const o = f.openings.find(x => x.id === id);
  const host = o && f.rooms.find(x => x.id === o.room);
  if (o && host) { const [x1, y1, x2, y2] = openingLine(o, host); return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 }; }
  const p = f.items?.find(x => x.id === id) ?? f.notes?.find(x => x.id === id);
  return p && { x: p.x, y: p.y };
}
