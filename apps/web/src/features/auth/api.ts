import { api, useSession, type TokenPair } from '../../shared/api';
import type { AccountType } from '../../entities/user';

export interface TwoFactorChallenge { twoFactorRequired: true; challenge: string; expiresIn: number }

/** Signs in, or returns the challenge when the account has two-factor on (ADR-024). */
export async function login(email: string, password: string): Promise<TwoFactorChallenge | undefined> {
  const r = await api<TokenPair | TwoFactorChallenge>('/v1/auth/login', { method: 'POST', body: { email, password }, auth: false });
  if ('twoFactorRequired' in r) return r;
  useSession.getState().setTokens(r);
  return undefined;
}

export async function completeTwoFactor(challenge: string, code: string) {
  const pair = await api<TokenPair>('/v1/auth/login/two-factor', { method: 'POST', body: { challenge, code }, auth: false });
  useSession.getState().setTokens(pair);
}

export const register = (v: { name: string; email: string; password: string; accountType: AccountType; acceptTerms: true }) =>
  api<{ message: string }>('/v1/auth/register', { method: 'POST', body: v, auth: false });

export const verifyEmail = (token: string) => api('/v1/auth/verify-email', { method: 'POST', body: { token }, auth: false });
export const requestReset = (email: string) => api('/v1/auth/password-reset', { method: 'POST', body: { email }, auth: false });
export const confirmReset = (token: string, password: string) =>
  api('/v1/auth/password-reset/confirm', { method: 'POST', body: { token, password }, auth: false });

/** Ends the session on the server too; the local session ends even when the server cannot be reached. */
export async function logout() {
  try { await api('/v1/auth/logout', { method: 'POST' }); } catch { /* already gone */ }
  useSession.getState().clear();
}
