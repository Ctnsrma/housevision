import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { validateEvent, createEvent, EVENT_TYPES } from '../src';

// The catalog in docs/hld/04-events-and-apis.md. Adding an event there means adding a schema here.
const HLD4 = [
  'user.registered', 'user.updated', 'user.deletion.requested', 'project.created',
  'member.added', 'member.removed', 'member.role_changed', 'project.archived', 'project.deleted', 'project.restored',
  'requirement.version_saved', 'generation.requested', 'generation.completed', 'generation.failed', 'generation.progress', 'generation.cancelled',
  'design.options_ready', 'design.generation_failed', 'design.version_saved', 'design.version_approved', 'review.requested', 'review.closed',
  'comment.added', 'estimate.ready', 'subscription.changed', 'plan.updated', 'subscription.renewal_upcoming', 'payment.failed',
  'export.requested', 'export.ready', 'share_link.revoked', 'admin.action',
];
const u = () => randomUUID();
const env = (type: string, data: unknown, extra: object = {}) => ({
  id: u(), type, version: 1, occurredAt: '2026-12-20T10:00:00.000Z', producer: 'test', correlationId: 'c-1', data, ...extra,
});

describe('event catalog', () => {
  it('has a v1 schema for every HLD 4 event, and nothing else', () => {
    expect([...EVENT_TYPES].sort()).toEqual([...HLD4].sort());
  });
});

describe('validateEvent', () => {
  it('accepts a valid event', () => {
    expect(validateEvent(env('project.created', { projectId: u(), ownerId: u(), region: 'IN-PB' }))).toEqual({ ok: true });
  });
  it('accepts money as integer paise with a price date', () => {
    const r = validateEvent(env('estimate.ready', { versionId: u(), lowPaise: 100, likelyPaise: 150, highPaise: 200, priceDate: '2026-12-01' }));
    expect(r.ok).toBe(true);
  });
  it('rejects fractional money', () => {
    const r = validateEvent(env('estimate.ready', { versionId: u(), lowPaise: 1.5, likelyPaise: 2, highPaise: 3, priceDate: '2026-12-01' }));
    expect(r.ok).toBe(false);
  });
  it('rejects non-UTC timestamps', () => {
    const r = validateEvent(env('project.archived', { projectId: u() }, { occurredAt: '2026-12-20T10:00:00+05:30' }));
    expect(r.ok).toBe(false);
  });
  it('rejects non-uuid ids', () => {
    expect(validateEvent(env('project.archived', { projectId: 'p1' })).ok).toBe(false);
    expect(validateEvent({ ...env('project.archived', { projectId: u() }), id: 'x' }).ok).toBe(false);
  });
  it('rejects unknown fields in data and envelope', () => {
    expect(validateEvent(env('project.archived', { projectId: u(), extra: 1 })).ok).toBe(false);
    expect(validateEvent(env('project.archived', { projectId: u() }, { extra: 1 })).ok).toBe(false);
  });
  it('rejects unknown roles', () => {
    expect(validateEvent(env('member.added', { projectId: u(), userId: u(), role: 'admin' })).ok).toBe(false);
  });
  it('rejects unknown type or version', () => {
    const r = validateEvent(env('nope.thing', {}));
    expect(r).toEqual({ ok: false, errors: ['unknown event nope.thing v1'] });
    expect(validateEvent({ ...env('project.archived', { projectId: u() }), version: 2 }).ok).toBe(false);
  });
  it('reports missing required fields', () => {
    const r = validateEvent(env('generation.failed', { designRequestId: u() }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/reason/);
  });
});

describe('createEvent', () => {
  it('fills id and UTC time and validates', () => {
    const e = createEvent({ type: 'user.registered', producer: 'identity-svc', correlationId: 'c', data: { userId: u(), email: 'a@b.co' } });
    expect(e.version).toBe(1);
    expect(e.occurredAt.endsWith('Z')).toBe(true);
    expect(validateEvent(e)).toEqual({ ok: true });
  });
  it('throws on an invalid payload', () => {
    expect(() => createEvent({ type: 'user.registered', producer: 'x', correlationId: 'c', data: { userId: u(), email: 'bad' } })).toThrow(/invalid event/);
  });
});

describe('admin.action', () => {
  const data = { action: 'user.deactivated', target: { type: 'user', id: u(), label: 'a@example.test' }, summary: 'Deactivated a@example.test', before: { active: true }, after: { active: false } };
  it('records who did what, with the value before and after (FR-ADM-03)', () => {
    expect(validateEvent(env('admin.action', data, { actor: { userId: u() } }))).toEqual({ ok: true });
    expect(validateEvent(env('admin.action', { ...data, before: null }))).toEqual({ ok: true });
  });
  it('refuses an action that is not in the list', () => {
    expect(validateEvent(env('admin.action', { ...data, action: 'project.browsed' })).ok).toBe(false);
  });
});
