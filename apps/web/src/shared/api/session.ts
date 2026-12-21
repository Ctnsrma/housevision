import { create } from 'zustand';
import { ApiError, toApiError } from './errors';

/**
 * Session (ADR-008, ADR-016). The access token lives only in memory. The refresh token is kept in localStorage so a
 * reload stays signed in. Refresh tokens rotate on every use and a reused one ends the session, so refreshes are
 * single-flight within a tab and serialised across tabs with the Web Locks API.
 */
export const REFRESH_KEY = 'hv.refreshToken';
const LOCK = 'hv-refresh';
const EARLY_MS = 30_000; // refresh this long before the access token expires

export interface TokenPair { accessToken: string; expiresIn: number; refreshToken: string; refreshExpiresAt: string }
type Status = 'unknown' | 'authenticated' | 'anonymous';

interface SessionState {
  status: Status;
  accessToken: string | null;
  expiresAt: number;
  setTokens(t: TokenPair): void;
  clear(): void;
}

export const useSession = create<SessionState>(set => ({
  status: 'unknown',
  accessToken: null,
  expiresAt: 0,
  setTokens: t => {
    localStorage.setItem(REFRESH_KEY, t.refreshToken);
    set({ status: 'authenticated', accessToken: t.accessToken, expiresAt: Date.now() + t.expiresIn * 1000 });
  },
  clear: () => {
    localStorage.removeItem(REFRESH_KEY);
    set({ status: 'anonymous', accessToken: null, expiresAt: 0 });
  },
}));

let inFlight: Promise<string | null> | null = null;

async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks ? locks.request(LOCK, fn) : fn();
}

/** New access token, or null when the session is over. Never throws for an expired session. */
export function refreshSession(): Promise<string | null> {
  inFlight ??= withLock(async () => {
    // Read inside the lock: another tab may have rotated the token while this one waited.
    const token = localStorage.getItem(REFRESH_KEY);
    if (!token) { useSession.getState().clear(); return null; }
    let res: Response;
    try {
      res = await fetch('/v1/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: token }) });
    } catch {
      throw new ApiError({ title: 'Network error', status: 0 });
    }
    if (res.status === 401 || res.status === 400) { useSession.getState().clear(); return null; }
    if (!res.ok) throw await toApiError(res);
    const pair = (await res.json()) as TokenPair;
    useSession.getState().setTokens(pair);
    return pair.accessToken;
  }).finally(() => { inFlight = null; });
  return inFlight;
}

/** A usable access token, refreshing first when it is about to expire. */
export async function accessToken(): Promise<string | null> {
  const s = useSession.getState();
  if (s.accessToken && s.expiresAt - Date.now() > EARLY_MS) return s.accessToken;
  if (s.status === 'anonymous') return null;
  return refreshSession();
}

/** Restore the session on load; signing out in another tab signs out here too. */
export async function bootstrapSession() {
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', e => {
      if (e.key === REFRESH_KEY && e.newValue === null) useSession.getState().clear();
    });
  }
  if (!localStorage.getItem(REFRESH_KEY)) { useSession.getState().clear(); return; }
  try { await refreshSession(); } catch { useSession.setState({ status: 'anonymous' }); }
}
