import { ApiError, toApiError } from './errors';
import { accessToken, refreshSession, useSession } from './session';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Send the access token (default). Public auth endpoints pass false. */
  auth?: boolean;
  /** Creates and payments need one (HLD 4); keep the same key when retrying the same action. */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

/**
 * JSON over the gateway. On 401 the token is refreshed once and the request retried once; if the session is gone the
 * user is signed out. Errors are ApiError with the RFC 7807 problem.
 */
export async function api<T>(path: string, o: RequestOptions = {}): Promise<T> {
  const send = async (token: string | null) => {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    if (o.idempotencyKey) headers['idempotency-key'] = o.idempotencyKey;
    try {
      return await fetch(path, { method: o.method ?? 'GET', headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: o.signal });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new ApiError({ title: 'Network error', status: 0 });
    }
  };
  const auth = o.auth ?? true;
  let res = await send(auth ? await accessToken() : null);
  if (res.status === 401 && auth) {
    const fresh = await refreshSession();
    if (!fresh) throw await toApiError(res);
    res = await send(fresh);
    if (res.status === 401) useSession.getState().clear();
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204 || res.headers.get('content-length') === '0') return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const newIdempotencyKey = () => crypto.randomUUID();
