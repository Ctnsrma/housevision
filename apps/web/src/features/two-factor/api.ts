import { api, useSession, type TokenPair } from '../../shared/api';

/** identity-svc two-factor endpoints (ADR-024). */
export const startSetup = (password: string) =>
  api<{ secret: string; otpauthUrl: string }>('/v1/users/me/two-factor/setup', { method: 'POST', body: { password } });

/** Confirms with the first code. This session now counts as two-factor, so its new tokens replace the old ones at once. */
export async function enable(code: string): Promise<string[]> {
  const r = await api<{ recoveryCodes: string[]; tokens: TokenPair }>('/v1/users/me/two-factor/enable', { method: 'POST', body: { code } });
  useSession.getState().setTokens(r.tokens);
  return r.recoveryCodes;
}

export const newRecoveryCodes = async (code: string) =>
  (await api<{ recoveryCodes: string[] }>('/v1/users/me/two-factor/recovery-codes', { method: 'POST', body: { code } })).recoveryCodes;

export const disable = (password: string, code: string) => api<void>('/v1/users/me/two-factor/disable', { method: 'POST', body: { password, code } });

export const resetForUser = (userId: string, reason?: string) =>
  api<void>(`/v1/admin/users/${userId}/two-factor/reset`, { method: 'POST', body: reason ? { reason } : {} });
