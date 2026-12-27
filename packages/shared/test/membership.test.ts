import { describe, it, expect } from 'vitest';
import { authorize, ProblemError, type Membership } from '../src/index.js';

const m = (over: Partial<Membership> = {}): Membership =>
  ({ projectId: 'p', userId: 'u', role: 'designer', state: 'active', status: 'draft', region: 'IN-PB', ...over });
const status = (f: () => unknown) => { try { f(); return 200; } catch (e) { return (e as ProblemError).status; } };

describe('authorize (ROLES Matrix 1a, 3; FR-BIL-18)', () => {
  it('checks the role, then refuses changes to read-only projects', () => {
    expect(status(() => authorize(m(), { roles: ['owner'] }))).toBe(403);
    expect(status(() => authorize(m(), { writable: true }))).toBe(200);
    expect(status(() => authorize(m({ state: 'archived' }), { writable: true }))).toBe(409);
    expect(status(() => authorize(m({ status: 'approved' }), { writable: true }))).toBe(409);
  });
  it('a project over the Owner\'s plan limit can be viewed but not changed', () => {
    expect(status(() => authorize(m({ limited: true })))).toBe(200);
    expect(status(() => authorize(m({ limited: true }), { writable: true }))).toBe(409);
    try { authorize(m({ limited: true }), { writable: true }); } catch (e) { expect((e as ProblemError).code).toBe('plan-limit'); }
  });
});
