import { describe, it, expect } from 'vitest';
import { api, ApiError, bootstrapSession, describeError, REFRESH_KEY, useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

describe('session and API client (ADR-008, ADR-016)', () => {
  it('restores a session from the stored refresh token and rotates it', async () => {
    localStorage.setItem(REFRESH_KEY, 'refresh-0');
    const gw = fakeGateway({ 'POST /v1/auth/refresh': ({ body }) => (body.refreshToken === 'refresh-0' ? { body: tokens(1) } : { status: 401 }) });
    await bootstrapSession();
    expect(useSession.getState()).toMatchObject({ status: 'authenticated', accessToken: 'access-1' });
    expect(localStorage.getItem(REFRESH_KEY)).toBe('refresh-1');
    expect(gw.calls).toHaveLength(1);
  });

  it('is anonymous without a stored token, and after a rejected refresh', async () => {
    fakeGateway({});
    await bootstrapSession();
    expect(useSession.getState().status).toBe('anonymous');
    localStorage.setItem(REFRESH_KEY, 'stale');
    fakeGateway({ 'POST /v1/auth/refresh': () => ({ status: 401, body: { title: 'Unauthorized', status: 401 } }) });
    await bootstrapSession();
    expect(useSession.getState().status).toBe('anonymous');
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
  });

  it('refreshes once for concurrent 401s and retries each request once (single-use refresh tokens)', async () => {
    useSession.getState().setTokens(tokens(1));
    let refreshes = 0;
    const gw = fakeGateway({
      'POST /v1/auth/refresh': () => { refreshes++; return { body: tokens(2) }; },
      'GET /v1/projects': ({ headers }) => (headers.authorization === 'Bearer access-2' ? { body: { items: [], nextCursor: null } } : { status: 401, body: { title: 'Unauthorized', status: 401 } }),
    });
    await Promise.all([api('/v1/projects'), api('/v1/projects'), api('/v1/projects')]);
    expect(refreshes).toBe(1);
    expect(gw.calls.filter(c => c.path === '/v1/projects')).toHaveLength(6);
  });

  it('refreshes ahead of expiry instead of sending a token about to lapse', async () => {
    useSession.getState().setTokens({ ...tokens(1), expiresIn: 10 }); // inside the 30 s margin
    const gw = fakeGateway({ 'POST /v1/auth/refresh': () => ({ body: tokens(2) }), 'GET /v1/users/me': () => ({ body: { id: 'u' } }) });
    await api('/v1/users/me');
    expect(gw.calls.map(c => c.path)).toEqual(['/v1/auth/refresh', '/v1/users/me']);
    expect(gw.calls[1].headers.authorization).toBe('Bearer access-2');
  });

  it('turns problem+json into ApiError with field errors, and sends Idempotency-Key', async () => {
    useSession.getState().setTokens(tokens(1));
    const gw = fakeGateway({
      'POST /v1/projects': () => ({ status: 422, body: { title: 'Validation failed', status: 422, detail: 'bad input', errors: [{ path: '/name', message: 'required' }] } }),
      'GET /v1/boom': () => ({ status: 500, body: { title: 'Internal error', status: 500, correlationId: 'corr-1' } }),
    });
    const err = (await api('/v1/projects', { method: 'POST', body: {}, idempotencyKey: 'k1' }).catch(e => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.fieldErrors).toEqual({ '/name': 'required' });
    expect(gw.calls[0].headers['idempotency-key']).toBe('k1');
    expect(describeError(await api('/v1/boom').catch(e => e))).toMatch(/corr-1/);
  });

  it('signs out when the session cannot be renewed', async () => {
    useSession.getState().setTokens(tokens(1));
    fakeGateway({
      'POST /v1/auth/refresh': () => ({ status: 401, body: { title: 'Unauthorized', status: 401 } }),
      'GET /v1/projects': () => ({ status: 401, body: { title: 'Unauthorized', status: 401 } }),
    });
    await expect(api('/v1/projects')).rejects.toMatchObject({ status: 401 });
    expect(useSession.getState().status).toBe('anonymous');
  });
});
