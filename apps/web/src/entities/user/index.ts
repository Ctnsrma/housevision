import { useQuery } from '@tanstack/react-query';
import { api, useSession } from '../../shared/api';

export type AccountType = 'homeowner' | 'architect' | 'designer' | 'technician';
export interface TwoFactorStatus { enabled: boolean; required: boolean; sessionVerified: boolean; recoveryCodesLeft: number }
export interface User {
  id: string; name: string; email: string; emailVerified: boolean; accountType: AccountType; roles: string[]; createdAt: string;
  twoFactor?: TwoFactorStatus;
}

export function useMe() {
  const status = useSession(s => s.status);
  return useQuery({ queryKey: ['me'], queryFn: () => api<User>('/v1/users/me'), enabled: status === 'authenticated', staleTime: 60_000 });
}
